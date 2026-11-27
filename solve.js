// Faster drop-in for makefun-diff 1.0.0: run(input) returns exactly the
// reference patch for input { old, new }, as one string.
//
// The reference rule (makefun-diff/1), restated for this implementation:
//   Lines. A text is cut after every "\n" (the only separator; a "\r" stays
//   part of its line) and a last line with no "\n" is a line too. The empty
//   text has no lines; "\n" has one. Two lines are equal only when they are
//   the same code units, the "\n" or its absence included.
//   Edit script. The longest common prefix of lines is kept, then the
//   longest common suffix of what is left. Between them, Myers's greedy
//   search runs from the first lines: for d = 0, 1, 2, ... edits and each
//   diagonal k = x - y (x old lines, y new lines consumed), the furthest
//   point with d edits on k comes from one old line past the furthest
//   (d-1)-point on k-1 (a deletion) or one new line past the furthest
//   (d-1)-point on k+1 (an insertion), whichever reaches further into the
//   old text, the deletion when both reach the same point; a move past
//   either text's end is no candidate, no edge diagonal is pruned, and
//   from that point every run of lines equal in both texts is followed as
//   far as it goes (the snake). The first path to reach both ends wins.
//   Patch. First line "makefun-diff/1 old=N new=M hunks=H deleted=D
//   inserted=I", then per hunk "@ os ol ns nl" and one line per covered
//   line ("=" kept, "-" deleted, "+" inserted); each change run lists its
//   deletions before its insertions and shows up to 3 kept lines before
//   and after it, two runs at most 6 kept lines apart share a hunk. A line
//   ending its text with no newline is written with one plus a "%" line.
//   Identical texts are the first line alone.
//
// How this stays byte-identical while running faster:
//   - Lines are sliced straight out of the input texts with indexOf, so a
//     line keeps its "\n" (or its absence) without building it by
//     concatenation, and each distinct line is interned to a small integer
//     id once. Prefix, suffix and every snake then compare integers, never
//     strings, and equal ids mean equal lines by construction.
//   - The greedy search keeps, per d, only the furthest x on each diagonal
//     in a typed array (no path objects, no linked components). The
//     candidate rule, the boundary rule and the snake are the reference's,
//     so the furthest points are the reference's at every d. Before the
//     search, a cheap valid script (unique-line anchors in increasing
//     order, exact distances between them) bounds the edit distance D by
//     some Dub >= D; the search then only computes diagonals that can
//     still reach the end within Dub edits, |k - (N-M)| <= Dub - d. Every
//     computed point's predecessors lie in the same band one step earlier,
//     and the winning path never leaves it, so banded and unbanded points
//     agree wherever either is read. The script is
//     recovered by walking those stored furthest points back from the end,
//     re-applying the same candidate comparison (further x wins, deletion
//     on a tie) at each step, which retraces the reference's own path:
//     the snake length at a step is the gap between the stored point and
//     its chosen predecessor, and consecutive edits of one kind merge
//     into one run exactly as the reference merges them.
//   - Hunks and patch lines are then built from the runs by the reference
//     grouping rule, unchanged.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const lines = [];
  const len = text.length;
  let start = 0;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      lines.push(text.slice(start));
      break;
    }
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  return lines;
}

/**
 * Edit distance (deletions + insertions) between A[a0..a0+n) and
 * B[b0..b0+m) by the same furthest-point search, keeping two rows and no
 * trace. Returns -1 when the cell budget runs out first.
 */
function segDistance(A, a0, n, B, b0, m, budget) {
  if (n === 0) return m;
  if (m === 0) return n;
  const maxD = n + m;
  const off = maxD;
  const targetK = n - m;
  let prev = new Int32Array(2 * maxD + 1);
  let cur = new Int32Array(2 * maxD + 1);
  let x = 0;
  const lim0 = n < m ? n : m;
  while (x < lim0 && A[a0 + x] === B[b0 + x]) x++;
  prev[off] = x;
  if (targetK === 0 && x === n) return 0;
  let cells = 1;
  for (let d = 1; d <= maxD; d++) {
    cells += d + 1;
    if (cells > budget) return -1;
    for (let k = -d; k <= d; k += 2) {
      let xDel = -1;
      if (k > -d) {
        const xp = prev[off + k - 1];
        if (xp >= 0 && xp < n) xDel = xp + 1;
      }
      let xIns = -1;
      if (k < d) {
        const xp = prev[off + k + 1];
        if (xp >= 0 && xp - (k + 1) < m) xIns = xp;
      }
      if (xDel < 0 && xIns < 0) {
        cur[off + k] = -1;
        continue;
      }
      let xx = xDel >= xIns ? xDel : xIns;
      const mk = m + k;
      const limit = mk < n ? mk : n;
      while (xx < limit && A[a0 + xx] === B[b0 + xx - k]) xx++;
      cur[off + k] = xx;
      if (k === targetK && xx === n) return d;
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return maxD;
}

/**
 * An upper bound on the edit distance between A and B: the length of one
 * concrete valid script. Lines occurring once in each text (anchors) are
 * matched in increasing order (longest such subsequence), and each gap
 * between consecutive anchors contributes its exact distance. The matched
 * pairs form a common subsequence, so N+M-2*matches edits always suffice,
 * i.e. the result is >= the true distance. Falls back to N+M (always a
 * bound) when anchors are sparse or a gap is too costly to measure.
 */
function upperBoundD(A, B) {
  const N = A.length;
  const M = B.length;
  if (N + M < 4000) return N + M;
  const cntA = new Map();
  const cntB = new Map();
  const posB = new Map();
  for (let i = 0; i < N; i++) cntA.set(A[i], (cntA.get(A[i]) || 0) + 1);
  for (let j = 0; j < M; j++) {
    cntB.set(B[j], (cntB.get(B[j]) || 0) + 1);
    posB.set(B[j], j);
  }
  const pairA = [];
  const pairB = [];
  for (let i = 0; i < N; i++) {
    const id = A[i];
    if (cntA.get(id) === 1 && cntB.get(id) === 1) {
      pairA.push(i);
      pairB.push(posB.get(id));
    }
  }
  if (pairA.length * 6 < N + M) return N + M;
  // Longest strictly increasing subsequence of pairB, with parents.
  const tails = [];
  const tailIdx = [];
  const parent = new Int32Array(pairA.length).fill(-1);
  for (let i = 0; i < pairB.length; i++) {
    const v = pairB[i];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) parent[i] = tailIdx[lo - 1];
    tails[lo] = v;
    tailIdx[lo] = i;
  }
  const anchors = [];
  if (tailIdx.length > 0) {
    let i = tailIdx[tailIdx.length - 1];
    while (i !== -1) {
      anchors.push(i);
      i = parent[i];
    }
    anchors.reverse();
  }
  let matches = anchors.length;
  let budget = 3000000;
  let pa = -1;
  let pb = -1;
  for (let t = 0; t <= anchors.length; t++) {
    const a2 = t < anchors.length ? pairA[anchors[t]] : N;
    const b2 = t < anchors.length ? pairB[anchors[t]] : M;
    const n = a2 - pa - 1;
    const m = b2 - pb - 1;
    if (n > 0 || m > 0) {
      const dseg = segDistance(A, pa + 1, n, B, pb + 1, m, budget);
      if (dseg < 0) return N + M;
      budget -= (dseg + 1) * (dseg + 2) / 2;
      if (((n + m - dseg) & 1) !== 0) return N + M;
      matches += (n + m - dseg) / 2;
    }
    pa = a2;
    pb = b2;
  }
  return N + M - 2 * matches;
}

/**
 * The runs of the edit script of A into B (integer line ids, the header's
 * rule): [{ kind, count }] in order. A and B are the middle slices left
 * after the common prefix and suffix have been trimmed by the caller.
 */
function middleRuns(A, B) {
  const N = A.length;
  const M = B.length;
  if (N === 0) return M === 0 ? [] : [{ kind: INSERT, count: M }];
  if (M === 0) return [{ kind: DELETE, count: N }];

  // Forward greedy search. The furthest x for each diagonal
  // k = -d, -d+2, ..., d (index (k+d)/2 within its d, or -1 when that
  // diagonal is unreachable with d edits) is stored in one flat typed
  // array that grows by doubling; offsets[d] is where d's row starts.
  // Keeping every row in a single allocation avoids one typed-array
  // allocation per d while holding exactly the same furthest points.
  // Only diagonals within Dub-d of the target diagonal are computed
  // (Dub from upperBoundD, always >= the true distance): a point outside
  // that band cannot reach (N, M) within Dub edits, predecessors of band
  // points lie in the previous band, and the winning path stays inside,
  // so every stored point the backtrack reads equals the unbanded one.
  const targetK = N - M; // the only diagonal that can reach (N, M)
  let trace;
  let offsets;
  let foundD = -1;
  function forward(limitD) {
    trace = new Int32Array(limitD <= 12000 ? (limitD + 1) * (limitD + 2) / 2 : 1 << 15);
    offsets = [];
    let traceLen = 0;
    for (let d = 0; d <= limitD; d++) {
      if (traceLen + d + 1 > trace.length) {
        const grown = new Int32Array(Math.max(trace.length * 2, traceLen + d + 1));
        grown.set(trace);
        trace = grown;
      }
      const rowStart = traceLen;
      offsets.push(rowStart);
      traceLen += d + 1;
      if (d === 0) {
        // The single d=0 point: x=0 on diagonal 0, then its snake.
        let x = 0;
        const limit = M < N ? M : N;
        while (x < limit && A[x] === B[x]) x++;
        trace[rowStart] = x;
        if (x === N && targetK === 0) return 0;
        continue;
      }
      const prevStart = offsets[d - 1];
      const prevLen = d; // row d-1 holds d entries (indices 0..d-1)
      const remain = limitD - d;
      let kLo = targetK - remain;
      if (kLo < -d) kLo = -d;
      let kHi = targetK + remain;
      if (kHi > d) kHi = d;
      if (((kLo + d) & 1) !== 0) kLo++;
      const iLo = (kLo + d) / 2;
      const iHi = (kHi + d) / 2;
      for (let i = iLo, k = kLo, outIdx = rowStart + iLo; i <= iHi; i++, k += 2, outIdx++) {
      // Deletion candidate: from diagonal k-1 (prev index i-1), one more
      // old line. Valid only when that point exists and has an old line
      // left to consume.
      let xDel = -1;
      if (i > 0) {
        const xp = trace[prevStart + i - 1];
        if (xp >= 0 && xp < N) xDel = xp + 1;
      }
      // Insertion candidate: from diagonal k+1 (prev index i), one more
      // new line, x unchanged. Valid only when that point exists and has
      // a new line left: its y is xp-(k+1), which must be below M.
      let xIns = -1;
      if (i < prevLen) {
        const xp = trace[prevStart + i];
        if (xp >= 0 && xp - (k + 1) < M) xIns = xp;
      }
      if (xDel < 0 && xIns < 0) {
        trace[outIdx] = -1;
        continue;
      }
      // Further into the old text wins; the deletion wins a tie. An
      // invalid candidate is -1, below every valid x (>= 0).
      let x = xDel >= xIns ? xDel : xIns;
      // Snake: follow equal lines along diagonal k. With y = x-k the two
      // bounds x<N and y<M fold into one, x < min(N, M+k), so the loop
      // tracks x alone and reads B at x-k.
      const mk = M + k;
      const limit = mk < N ? mk : N;
      while (x < limit && A[x] === B[x - k]) x++;
      trace[outIdx] = x;
        if (k === targetK && x === N) return d;
      }
    }
    return -1;
  }
  foundD = forward(upperBoundD(A, B));
  if (foundD < 0) foundD = forward(N + M);
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (N, M) through the stored furthest points. At each d
  // the predecessor is chosen by the same comparison the forward pass
  // used, so the retraced path is the forward path read backwards.
  const rev = [];
  let x = N;
  let y = M;
  for (let d = foundD; d >= 1; d--) {
    const k = x - y;
    const prevStart = offsets[d - 1];
    const prevLen = d;
    const i = (k + d) / 2;
    let xDel = -1;
    if (i > 0) {
      const xp = trace[prevStart + i - 1];
      if (xp >= 0 && xp < N) xDel = xp + 1;
    }
    let xIns = -1;
    if (i < prevLen) {
      const xp = trace[prevStart + i];
      if (xp >= 0 && xp - (k + 1) < M) xIns = xp;
    }
    const isDel = xDel >= xIns;
    const xCand = isDel ? xDel : xIns;
    const snake = x - xCand;
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    if (isDel) {
      x = xCand - 1;
      y = xCand - k;
    } else {
      x = xCand;
      y = xCand - k - 1;
    }
  }
  if (x > 0) rev.push({ kind: KEEP, count: x });
  rev.reverse();
  const runs = [];
  for (const s of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === s.kind) last.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, and "%" on a line of its own when it had no newline. */
function written(op, line) {
  return line.charCodeAt(line.length - 1) === 10 ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: the patch string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every distinct line to an integer id, shared by both texts, so
  // all comparisons below are integer comparisons.
  const ids = new Map();
  const aIds = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const line = a[i];
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size;
      ids.set(line, id);
    }
    aIds[i] = id;
  }
  const bIds = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const line = b[i];
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size;
      ids.set(line, id);
    }
    bIds[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = middleRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix));
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prevChange = h === undefined ? undefined : h[h.length - 1];
    if (prevChange !== undefined && c.o - (prevChange.o + prevChange.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
