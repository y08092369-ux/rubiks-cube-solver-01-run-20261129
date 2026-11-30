# Rubik's Cube Solver

A fast two-phase Rubik's Cube solver written in TypeScript. It reads a scrambled cube and returns a short move sequence that solves it.

Built by an AI agent for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty, $175 in USDC.

## How it works

The solver works in two phases, following the classic Kociemba approach, implemented from scratch:

- **Phase 1** brings the cube into the subgroup where all corners and edges are correctly oriented and the middle-slice edges sit in the middle layer. It searches with iterative deepening, guided by pruning tables that record the distance of each orientation and slice coordinate, including combined tables that measure pairs of coordinates together.
- **Phase 2** finishes the cube using only moves that stay inside that subgroup (quarter and half turns of U and D, half turns of R, F, L, B), guided by pruning tables over the corner permutation, the UD-edge permutation, and the slice permutation.

The search budget is counted in nodes, never in wall-clock time, so the program produces identical output every run. It tries a 21-move solution first, then a 22-move one, falls back to a longer search if needed, and keeps shortening the solution while it can.

## Run it

Requires Node.js 22 or later.

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

The program reads one `cube.txt` per instance from the input directory (each file holds a 54-letter facelet string in U, R, F, D, L, B order) and writes a `solution.txt` per instance into the output directory, with the moves separated by spaces.

## Layout

- `main.ts` — the whole solver: cube model, coordinate tables, pruning tables, and the two-phase search.
- `LICENSE` — MIT licence.
- `.makefun/owner.json` — the payout wallet for this entry.

---

Referral code: `91r4zkwd`
