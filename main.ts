// Multi-axis + inverse two-phase Rubik's Cube solver (deterministic node budget).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Invert a cubie cube: (c * c^-1) = solved.
function invertCube(c: Cube): Cube {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

// Invert a move list: reverse order and invert power (0<->2, 1<->1).
function invertMoves(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    const f = (m / 3) | 0;
    const p = m % 3;
    out[i] = f * 3 + (2 - p);
  }
  return out;
}

// Rotate a 3x3 face (9-char slice) 90 deg CW (times = 1), 180 (2), or 270 CW (3).
function rotFace(s: string, times: number): string {
  let arr = s.split('');
  for (let t = 0; t < times; t++) {
    arr = [arr[6], arr[3], arr[0], arr[7], arr[4], arr[1], arr[8], arr[5], arr[2]];
  }
  return arr.join('');
}

// Apply whole-cube rotation x (F->U->B->D->F) to facelet string + relabel colors so centers stay URFDLB.
function rotateFaceletsX(s: string): string {
  const U = s.slice(0, 9);
  const R = s.slice(9, 18);
  const F = s.slice(18, 27);
  const D = s.slice(27, 36);
  const L = s.slice(36, 45);
  const B = s.slice(45, 54);
  // New faces: U'=F, R'=rotCW(R), F'=D, D'=rot180(B), L'=rotCCW(L), B'=rot180(U)
  const raw = F + rotFace(R, 1) + D + rotFace(B, 2) + rotFace(L, 3) + rotFace(U, 2);
  // Color map: F->U, D->F, B->D, U->B, R->R, L->L
  const map: Record<string, string> = { F: 'U', D: 'F', B: 'D', U: 'B', R: 'R', L: 'L' };
  let out = '';
  for (let i = 0; i < 54; i++) out += map[raw[i]];
  return out;
}

// Apply whole-cube rotation z (L->U->R->D->L) to facelet string + relabel colors so centers stay URFDLB.
function rotateFaceletsZ(s: string): string {
  const U = s.slice(0, 9);
  const R = s.slice(9, 18);
  const F = s.slice(18, 27);
  const D = s.slice(27, 36);
  const L = s.slice(36, 45);
  const B = s.slice(45, 54);
  // New faces: U'=rotCW(L), R'=rotCW(U), F'=rotCW(F), D'=rotCW(R), L'=rotCW(D), B'=rotCCW(B)
  const raw = rotFace(L, 1) + rotFace(U, 1) + rotFace(F, 1) + rotFace(R, 1) + rotFace(D, 1) + rotFace(B, 3);
  // Color map: L->U, U->R, R->D, D->L, F->F, B->B
  const map: Record<string, string> = { L: 'U', U: 'R', R: 'D', D: 'L', F: 'F', B: 'B' };
  let out = '';
  for (let i = 0; i < 54; i++) out += map[raw[i]];
  return out;
}

// Face index mapping back to original cube for X and Z rotations.
// FACES = 'URFDLB' -> 0:U, 1:R, 2:F, 3:D, 4:L, 5:B
// Under X (F->U, D->F, B->D, U->B): new U is orig F (2), new R is orig R (1), new F is orig D (3), new D is orig B (5), new L is orig L (4), new B is orig U (0).
const UNMAP_X = [2, 1, 3, 5, 4, 0];
// Under Z (L->U, U->R, R->D, D->L): new U is orig L (4), new R is orig U (0), new F is orig F (2), new D is orig R (1), new L is orig D (3), new B is orig B (5).
const UNMAP_Z = [4, 0, 2, 1, 3, 5];

function remapMoves(moves: number[], faceMap: number[]): number[] {
  return moves.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));
}

function solveBest(facelets: string): number[] {
  const c0 = Cube.fromFacelets(facelets);
  if (c0 === null) throw new Error('Invalid cube facelets');
  const cx = Cube.fromFacelets(rotateFaceletsX(facelets))!;
  const cz = Cube.fromFacelets(rotateFaceletsZ(facelets))!;

  const views = [
    { cube: c0, inv: false, map: null as number[] | null, exhausted: false },
    { cube: invertCube(c0), inv: true, map: null as number[] | null, exhausted: false },
    { cube: cx, inv: false, map: UNMAP_X, exhausted: false },
    { cube: invertCube(cx), inv: true, map: UNMAP_X, exhausted: false },
    { cube: cz, inv: false, map: UNMAP_Z, exhausted: false },
    { cube: invertCube(cz), inv: true, map: UNMAP_Z, exhausted: false },
  ];

  let bestMoves: number[] | null = null;
  let bestLen = 23;

  const budgets = [100_000, 3_500_000];
  for (const budget of budgets) {
    for (const v of views) {
      if (v.exhausted || bestLen <= 1) continue;
      const res = solve(v.cube, { maxLength: bestLen - 1, nodes: budget });
      if (res.nodes < budget) v.exhausted = true;
      if (res.moves !== null && res.moves.length < bestLen) {
        let m = res.moves;
        if (v.inv) m = invertMoves(m);
        if (v.map) m = remapMoves(m, v.map);
        bestMoves = m;
        bestLen = m.length;
      }
    }
  }

  if (bestMoves === null) {
    const fallback = solve(c0, { maxLength: 22, first: true });
    bestMoves = fallback.moves ?? [];
  }
  return bestMoves;
}

initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveBest(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
