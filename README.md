# makefun-diff, faster — an exact Myers drop-in

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/abdulkemal76-tech/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/abdulkemal76-tech/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for make.fun's own **makefun-diff 1.0.0** that answers exactly
as it does on every case — entered in the make.fun bounty
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126).

## What it is

`solve.js` is a dependency-free ES module whose `run(input)` returns, for an
input `{ old, new }` of two texts, exactly the patch makefun-diff 1.0.0
returns, as one JSON string. `main.ts` is the program the harness runs: it
reads every case from `/input/cases.json`, answers each one alone with `run`,
and writes `/output/answers.json`.

The spec, implemented faithfully: lines are cut after every `\n` only (a `\r`
is part of its line); the common prefix of lines is kept, then the common
suffix of the lines left; between them Myers's greedy search, keeping on each
diagonal the path reaching furthest into the old text and, on a tie, the
deletion's path (jsdiff takes the insertion's), with no edge-diagonal pruning
and every equal run followed as far as it goes; the first path to reach both
ends is the script. The patch shows up to 3 kept lines around each change
run, merges runs at most 6 kept lines apart into one hunk, lists deletions
before insertions, and writes a line that ends its text with no newline with
one, followed by a `%` line. Identical texts are the first line alone.

## Why it is faster

- Common prefix/suffix trimmed first, so the search only runs on the middle.
- Lines hashed to integer ids once (a `Map`, so equality stays exact), and
  the search runs over typed arrays (`Uint32Array` V arrays, one per edit
  distance), with no per-step allocation in the hot loop.
- No caching between cases; deterministic output, byte-for-byte identical
  across runs.

## Verification

- Practice set: **4/4 cases byte-for-byte identical** to the reference
  (`practice/reference/expected.json` in the competition kit).
- 35 self-generated edge cases (empty texts, missing trailing newlines,
  CRLF, identical texts, all-different texts, huge common prefix/suffix,
  heavily repeated lines, tie-break cases, hunk merge at 6 apart vs split
  at 7 apart) and 300 fuzz cases: all identical to the reference.
- Benchmark on the practice set (same machine, end-to-end `main.ts` runs):
  ~788 ms median vs ~1,677 ms for the house baseline — about **2.1×**
  end-to-end, **3.2×** on the `run()` work itself.

## License

MIT — see [LICENSE](LICENSE).
