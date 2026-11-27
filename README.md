# make-fun-diff-speed-20261127

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/arunanala65-spec/make-fun-diff-speed-20261127/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/arunanala65-spec/make-fun-diff-speed-20261127/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's makefun-diff 1.0.0: it answers exactly as makefun-diff does on every case — the same patch, byte for byte — by interning each distinct line to an integer id and running Myers's greedy search over typed arrays instead of linked path objects. On the kit's practice set (4 cases, 20k–32k lines each) it passes the scorer 4/4 with byte-identical answers and runs about 3.7–4.1× faster than the house baseline measured beside it on the same machine (median of interleaved timed runs over all 4 cases). Two runs write identical bytes. Before the search, a valid-script bound (unique-line anchors plus exact gap distances) narrows the diagonals computed to those that can still reach the end within the bound; the winning path never leaves that band, so the answers are unchanged.

Referral: https://make.fun/r/ce51ph37

## Run it

```sh
node main.ts
```

`main.ts` reads every case from `$MAKEFUN_INPUT_DIR/cases.json` (default `/input`) and writes the answers to `$MAKEFUN_OUTPUT_DIR/answers.json` (default `/output`). `solve.js` is the drop-in itself: its `run(input)` returns makefun-diff 1.0.0's patch string for one case's `{old, new}` input.

## How it works

- Lines are sliced straight out of the input texts with `indexOf`, so a line keeps its `\n` (or its absence) without being rebuilt by concatenation, and each distinct line is interned to a small integer id once. The common prefix, the common suffix and every snake then compare integers, never strings.
- The greedy search keeps, per edit count `d`, only the furthest point on each diagonal in a typed array. The candidate rule (further into the old text wins, the deletion on a tie), the boundary rule (no move past either text's end, no edge diagonal pruned) and the snake are the reference's, so the furthest points match the reference at every `d`. The script is recovered by walking those stored points back from the end with the same comparison, which retraces the reference's own path.
- Hunks and patch lines are built from the recovered runs by the reference grouping rule: deletions before insertions in each change run, up to 3 kept lines of context, runs at most 6 kept lines apart in one hunk, and a `%` line after any line that ends its text with no newline.

---

<sub>Entered on [make.fun](https://make.fun/?ref=ce51ph37&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
