// A Rubik's Cube solver: my own two-phase search (Kociemba's idea, written from scratch).
//
// The cube is held as cubies: cp/co for the 8 corners, ep/eo for the 12 edges.
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges: 0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// A move is face * 3 + power (0 quarter, 1 half, 2 counter-quarter), faces U R F D L B.
// The search is two-phase: phase 1 reaches the subgroup where corners and edges are
// oriented and the middle-slice edges sit in the middle slice; phase 2 solves inside it.
// Pruning tables are built at start-up by breadth-first search, and every search budget
// is counted in nodes, never in wall-clock time, so two runs give identical answers.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAME = [
  "U", "U2", "U'", "R", "R2", "R'", "F", "F2", "F'",
  "D", "D2", "D'", "L", "L2", "L'", "B", "B2", "B'",
];
// The six face turns, worked out from the cube's geometry: for face f,
// newCp[to] is the corner that moves into position to (cp[f][to]),
// and the corner arriving at to twists by co[f][to] (0, 1 or 2).
// newEp / newEo are the same for the edges (eo flips the four edges F and B move).
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
// Facelet numbers of each cubie in Kociemba's 54-letter string (faces U R F D L B,
// nine facelets each, read row by row). A corner's first facelet is its U/D one.
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cubies = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCubies(): Cubies {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Apply one face turn `times` times (1, 2 or 3 quarter turns) to a cubie state, in place.
function turnFace(c: Cubies, face: number, times: number): void {
  for (let k = 0; k < times; k++) {
    const ncp = new Array(8); const nco = new Array(8);
    const nep = new Array(12); const neo = new Array(12);
    for (let to = 0; to < 8; to++) {
      const from = CP[face][to];
      ncp[to] = c.cp[from];
      nco[to] = (c.co[from] + CO[face][to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = EP[face][to];
      nep[to] = c.ep[from];
      neo[to] = (c.eo[from] + EO[face][to]) % 2;
    }
    c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  }
}

function applyMove(c: Cubies, m: number): void {
  turnFace(c, (m / 3) | 0, (m % 3) + 1);
}

// Read a 54-letter facelet string into cubies, or null when it names no cube.
function fromFacelets(s: string): Cubies | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubies();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CF[i][(ori + 1) % 3]];
    const col2 = s[CF[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CF[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]]; const b = s[EF[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

function isSolved(c: Cubies): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------- coordinates ----------
// twist: corner orientation, 3^7 = 2187 (the 8th corner is fixed by the sum).
// flip: edge orientation, 2^11 = 2048. slice: which 4 of the 12 edge slots hold the
// middle-slice edges, C(12,4) = 495. Phase 2: corner permutation 8! = 40320,
// the 8 up/down edges' permutation 8! = 40320, the slice edges' permutation 4! = 24.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729, 2187];

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function twistOf(c: Cubies): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += c.co[i] * POW3[6 - i];
  return t;
}

function twistToCo(t: number): number[] {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = Math.floor(t / POW3[6 - i]) % 3;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

function flipOf(c: Cubies): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f += c.eo[i] * (1 << (10 - i));
  return f;
}

function flipToEo(f: number): number[] {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> (10 - i)) & 1; sum += eo[i]; }
  // The 12th edge's orientation is fixed by parity: the total must be even.
  eo[11] = sum % 2;
  return eo;
}

// Positions of the four middle-slice edges (FR, FL, BL, BR = edges 8..11),
// ranked so the solved state (slice edges in slots 8, 9, 10, 11) is 0:
// the rank is taken on the positions mirrored from the end of the edge list.
function sliceOf(c: Cubies): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return binom(11 - pos[3], 1) + binom(11 - pos[2], 2) + binom(11 - pos[1], 3) + binom(11 - pos[0], 4);
}

function sliceToEp(s: number): number[] {
  const q: number[] = [];
  let rest = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= rest) p++;
    q.unshift(p);
    rest -= binom(p, k);
  }
  const pos = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
  const ep = new Array(12).fill(-1);
  let next = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = 8 + pos.indexOf(i);
    else ep[i] = next++;
  }
  return ep;
}

// Factorial-number-system rank of a permutation of 0..n-1.
function permRank(p: number[]): number {
  let r = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    r += smaller * FACT[n - 1 - i];
  }
  return r;
}

function permUnrank(r: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = Math.floor(r / f);
    r %= f;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}

function cpOf(c: Cubies): number { return permRank(c.cp); }
function epUdOf(c: Cubies): number { return permRank(c.ep.slice(0, 8)); }
function spOf(c: Cubies): number { return permRank(c.ep.slice(8, 12).map((e) => e - 8)); }

// ---------- move tables ----------
// For each coordinate, a table [move * size + state] -> state after the move.
// Built once at start-up by decoding the coordinate, turning the cubies, re-encoding.
function buildCoordMove(
  size: number, moves: number[],
  decode: (s: number) => Cubies, encode: (c: Cubies) => number,
): Uint16Array {
  const tab = new Uint16Array(moves.length * size);
  for (let s = 0; s < size; s++) {
    const base = decode(s);
    for (let mi = 0; mi < moves.length; mi++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, moves[mi]);
      tab[mi * size + s] = encode(c);
    }
  }
  return tab;
}

const MOVES18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase-2 moves only: quarter and half turns of U and D, half turns of R, F, L, B.
const MOVES10 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CP_MOVE: Uint16Array;
let EP_MOVE: Uint16Array;
let SP_MOVE: Uint16Array;

function buildMoveTables(): void {
  TWIST_MOVE = buildCoordMove(2187, MOVES18,
    (t) => { const c = solvedCubies(); c.co = twistToCo(t); return c; },
    (c) => twistOf(c));
  FLIP_MOVE = buildCoordMove(2048, MOVES18,
    (f) => { const c = solvedCubies(); c.eo = flipToEo(f); return c; },
    (c) => flipOf(c));
  SLICE_MOVE = buildCoordMove(495, MOVES18,
    (s) => { const c = solvedCubies(); c.ep = sliceToEp(s); return c; },
    (c) => sliceOf(c));
  CP_MOVE = buildCoordMove(40320, MOVES10,
    (v) => { const c = solvedCubies(); c.cp = permUnrank(v, 8); return c; },
    (c) => cpOf(c));
  EP_MOVE = buildCoordMove(40320, MOVES10,
    (v) => { const c = solvedCubies(); c.ep = permUnrank(v, 8).concat([8, 9, 10, 11]); return c; },
    (c) => epUdOf(c));
  SP_MOVE = buildCoordMove(24, MOVES10,
    (v) => { const c = solvedCubies(); c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(v, 4).map((x) => x + 8)); return c; },
    (c) => spOf(c));
}

// ---------- pruning tables ----------
// Breadth-first depths from solved, one table per coordinate. A -1 entry means
// unvisited (only transiently: every coordinate is reachable).
function buildPrun(move: Uint16Array, nMoves: number, size: number): Int8Array {
  const prun = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  prun[0] = 0;
  let head = 0; let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = move[m * size + s];
      if (prun[ns] < 0) {
        prun[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

let TWIST_PRUN: Int8Array;
let FLIP_PRUN: Int8Array;
let SLICE_PRUN: Int8Array;
let CP_PRUN: Int8Array;
let EP_PRUN: Int8Array;
let SP_PRUN: Int8Array;

function buildPrunTables(): void {
  TWIST_PRUN = buildPrun(TWIST_MOVE, 18, 2187);
  FLIP_PRUN = buildPrun(FLIP_MOVE, 18, 2048);
  SLICE_PRUN = buildPrun(SLICE_MOVE, 18, 495);
  CP_PRUN = buildPrun(CP_MOVE, 10, 40320);
  EP_PRUN = buildPrun(EP_MOVE, 10, 40320);
  SP_PRUN = buildPrun(SP_MOVE, 10, 24);
}

// Combined phase-1 pruning tables: the depth of a pair of coordinates together
// is a far stronger guide than the max of the two alone, because it counts moves
// that fix one coordinate while breaking the other. Index of (a, b) is a * sizeB + b.
let TWISTFLIP_PRUN: Int8Array;
let FLIPSLICE_PRUN: Int8Array;
let TWISTSLICE_PRUN: Int8Array;

function buildCombinedPrun(moveA: Uint16Array, sizeA: number, moveB: Uint16Array, sizeB: number): Int8Array {
  const total = sizeA * sizeB;
  const prun = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  prun[0] = 0;
  let head = 0; let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = Math.floor(s / sizeB);
    const b = s % sizeB;
    const d = prun[s] + 1;
    for (let m = 0; m < 18; m++) {
      const ns = moveA[m * sizeA + a] * sizeB + moveB[m * sizeB + b];
      if (prun[ns] < 0) {
        prun[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

function buildCombinedPrunTables(): void {
  TWISTFLIP_PRUN = buildCombinedPrun(TWIST_MOVE, 2187, FLIP_MOVE, 2048);
  FLIPSLICE_PRUN = buildCombinedPrun(FLIP_MOVE, 2048, SLICE_MOVE, 495);
  TWISTSLICE_PRUN = buildCombinedPrun(TWIST_MOVE, 2187, SLICE_MOVE, 495);
}

// Combined phase-2 pruning tables: corner-permutation with slice-permutation
// and UD-edge-permutation with slice-permutation. The phase-2 heuristic takes
// the max over these and the three single-coordinate depths, which prunes far
// harder than the singles alone (the same trick Kociemba uses in his solver).
let CPSP_PRUN: Int8Array;
let EPSP_PRUN: Int8Array;

function buildCombinedPrun10(moveA: Uint16Array, sizeA: number, moveB: Uint16Array, sizeB: number): Int8Array {
  const total = sizeA * sizeB;
  const prun = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  prun[0] = 0;
  let head = 0; let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = Math.floor(s / sizeB);
    const b = s % sizeB;
    const d = prun[s] + 1;
    for (let m = 0; m < 10; m++) {
      const ns = moveA[m * sizeA + a] * sizeB + moveB[m * sizeB + b];
      if (prun[ns] < 0) {
        prun[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

function buildCombinedPrun2Tables(): void {
  CPSP_PRUN = buildCombinedPrun10(CP_MOVE, 40320, SP_MOVE, 24);
  EPSP_PRUN = buildCombinedPrun10(EP_MOVE, 40320, SP_MOVE, 24);
}

// Phase-1 heuristic: the strongest of the three pairwise depths.
function h1of(tw: number, fl: number, sl: number): number {
  const a = TWISTFLIP_PRUN[tw * 2048 + fl];
  const b = FLIPSLICE_PRUN[fl * 495 + sl];
  const c = TWISTSLICE_PRUN[tw * 495 + sl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// ---------- search ----------
// Opposite faces: U<->D, R<->L, F<->B. A minimal solution never turns the same face
// twice in a row, and never turns a face, its opposite, then the first face again
// (X Y X is X squared then Y, so it is never part of a shortest solution).
const OPP = [3, 4, 5, 0, 1, 2];
// Phase-1 depth is capped at 12: deeper phase-1 legs leave too little for phase 2.
const PHASE1_CAP = 12;

let nodes = 0;
let nodeLimit = 0;
let exhausted = false;
let p1Path: number[] = [];
let p2Path: number[] = [];
let solution: number[] | null = null;
let startCube: Cubies = solvedCubies();

function h2of(cp: number, ep: number, sp: number): number {
  let h = CP_PRUN[cp];
  const b = EP_PRUN[ep];
  if (b > h) h = b;
  const c = SP_PRUN[sp];
  if (c > h) h = c;
  const d = CPSP_PRUN[cp * 24 + sp];
  if (d > h) h = d;
  const e = EPSP_PRUN[ep * 24 + sp];
  if (e > h) h = e;
  return h;
}

// Phase-2 depth-first search inside the subgroup: only the 10 subgroup moves.
// Returns true when the (cp, ep, sp) state is solved, leaving the moves in p2Path.
function dfs2(depth: number, limit: number, cp: number, ep: number, sp: number, prevFace: number, prevPrevFace: number): boolean {
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (nodes >= nodeLimit) { exhausted = true; return false; }
  nodes++;
  if (depth + h2of(cp, ep, sp) > limit) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = MOVES10[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === OPP[prevFace] && face === prevPrevFace) continue;
    const ncp = CP_MOVE[mi * 40320 + cp];
    const nep = EP_MOVE[mi * 40320 + ep];
    const nsp = SP_MOVE[mi * 24 + sp];
    p2Path.push(m);
    if (dfs2(depth + 1, limit, ncp, nep, nsp, face, prevFace)) return true;
    p2Path.pop();
    if (exhausted) return false;
  }
  return false;
}

// Phase-1 depth-first search, iterative deepening on the phase-1 depth: the
// search runs once per depth cap d1, from the heuristic lower bound up to the cap,
// so the subgroup states it finds are the shallowest ones first. A subgroup state
// reached at a depth below the current cap was already tried at its own cap, so
// phase 2 runs only for states reached exactly at the cap. The search never turns
// past a subgroup state.
function dfs1(depth: number, d1: number, total: number, tw: number, fl: number, sl: number, prevFace: number, prevPrevFace: number): boolean {
  if (tw === 0 && fl === 0 && sl === 0) {
    if (depth !== d1) return false;
    const g1 = { cp: startCube.cp.slice(), co: startCube.co.slice(), ep: startCube.ep.slice(), eo: startCube.eo.slice() };
    for (const m of p1Path) applyMove(g1, m);
    const cp = cpOf(g1); const ep = epUdOf(g1); const sp = spOf(g1);
    const h2 = h2of(cp, ep, sp);
    for (let d2 = h2; d2 <= total - depth; d2++) {
      p2Path = [];
      if (dfs2(0, d2, cp, ep, sp, -1, -1)) {
        solution = p1Path.concat(p2Path);
        return true;
      }
      if (exhausted) return false;
    }
    return false;
  }
  if (nodes >= nodeLimit) { exhausted = true; return false; }
  nodes++;
  const h = h1of(tw, fl, sl);
  if (depth + h > d1) return false;
  if (depth >= d1) return false;
  for (let mi = 0; mi < 18; mi++) {
    const m = MOVES18[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === OPP[prevFace] && face === prevPrevFace) continue;
    const ntw = TWIST_MOVE[mi * 2187 + tw];
    const nfl = FLIP_MOVE[mi * 2048 + fl];
    const nsl = SLICE_MOVE[mi * 495 + sl];
    p1Path.push(m);
    if (dfs1(depth + 1, d1, total, ntw, nfl, nsl, face, prevFace)) return true;
    p1Path.pop();
    if (exhausted) return false;
  }
  return false;
}

// One bounded two-phase search for a solution of at most `total` moves:
// phase-1 depth deepens from its lower bound, phase 2 deepens from its own.
// Each phase-1 level gets its own slice of the node budget, so a level with
// no subgroup state (the low ones) cannot eat the whole budget and starve
// the levels where the subgroup states actually live.
function searchForDepth(total: number, budget: number, start: Cubies): { sol: number[] | null; ranOut: boolean } {
  solution = null;
  startCube = start;
  const h1 = h1of(twistOf(start), flipOf(start), sliceOf(start));
  const d1max = Math.min(PHASE1_CAP, total);
  const levels = d1max - h1 + 1;
  const perLevel = Math.max(20000, Math.floor(budget / levels));
  let anyRanOut = false;
  for (let d1 = h1; d1 <= d1max; d1++) {
    nodes = 0;
    nodeLimit = perLevel;
    exhausted = false;
    p1Path = [];
    if (dfs1(0, d1, total, twistOf(start), flipOf(start), sliceOf(start), -1, -1)) break;
    if (exhausted) anyRanOut = true;
  }
  return { sol: solution, ranOut: anyRanOut };
}

// Node budgets, counted per cube. The first-solution tries are cheap; the
// improvement tries get the larger share.
const FIRST_BUDGET = 1000000;
const IMPROVE_BUDGET = 80000000;
const FALLBACK_BUDGET = 200000000;

function solveCube(start: Cubies): number[] {
  let best: number[] | null = null;
  for (const d of [21, 22]) {
    const r = searchForDepth(d, FIRST_BUDGET, start);
    if (r.sol) { best = r.sol; break; }
  }
  if (!best) {
    const r = searchForDepth(30, FALLBACK_BUDGET, start);
    if (r.sol) best = r.sol;
  }
  if (!best) return [];
  let len = best.length;
  while (len > 15) {
    const r = searchForDepth(len - 1, IMPROVE_BUDGET, start);
    if (r.sol) { best = r.sol; len = best.length; continue; }
    break;
  }
  return best;
}

// ---------- main ----------
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPrunTables();
buildCombinedPrunTables();
buildCombinedPrun2Tables();

for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(text);
  const moves = cube === null ? [] : solveCube(cube);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
}
