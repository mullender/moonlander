/**
 * levels.ts — Level data for all 10 levels.
 *
 * Levels are authored in world units on the fixed 100 x 62.5 playfield
 * ((0,0) bottom-left). Terrain is polylines; the physics layer turns each
 * into a static chain. `deadly` polylines are instant-kill spike strips.
 * Platforms are solid raised slabs; the destination platform is twice the
 * ship's width (PLATFORM_WIDTH from tuning.ts).
 */

import { FUEL_CAPACITY, PLATFORM_RAISE, PLATFORM_WIDTH, WORLD_H, WORLD_W } from '../config/tuning';

export type Pt = readonly [number, number];

export interface PlatformDef {
  /** center x of the platform */
  x: number;
  /** y of the ground the platform sits on (top surface = y + PLATFORM_RAISE) */
  y: number;
  role: 'start' | 'dest';
}

export interface HintDef {
  text: string;
  x: number;
  y: number;
  size?: number;
}

export interface LevelDef {
  name: string;
  terrain: Pt[][];
  /** spike strips — touching any of these is instant death */
  deadly: Pt[][];
  start: PlatformDef;
  dest: PlatformDef;
  hints?: HintDef[];
  /** decorative arrows: [x0, y0, x1, y1] */
  arrows?: ReadonlyArray<readonly [number, number, number, number]>;
  fuel?: number;
}

/** Playfield border (slight inset so beams aren't clipped by the barrel). */
const B = 1;
const TOP = WORLD_H - 1;
const border = (): Pt[] => [
  [B, TOP],
  [B, B],
  [WORLD_W - B, B],
  [WORLD_W - B, TOP],
  [B, TOP],
];

/** Zigzag spike strip between x0..x1 at base y, pointing up or down. */
function spikes(x0: number, x1: number, y: number, h: number, up: boolean): Pt[] {
  const dir = up ? 1 : -1;
  const n = Math.max(2, Math.round((x1 - x0) / 2.4));
  const step = (x1 - x0) / n;
  const pts: Pt[] = [[x0, y]];
  for (let i = 0; i < n; i++) {
    pts.push([x0 + (i + 0.5) * step, y + dir * h]);
    pts.push([x0 + (i + 1) * step, y]);
  }
  return pts;
}

export function platformHalfWidth(): number {
  return PLATFORM_WIDTH / 2;
}

/** Physics/render outline of a platform slab. */
export function platformOutline(p: PlatformDef): Pt[] {
  const hw = platformHalfWidth();
  const top = p.y + PLATFORM_RAISE;
  return [
    [p.x - hw, p.y],
    [p.x - hw, top],
    [p.x + hw, top],
    [p.x + hw, p.y],
    [p.x - hw, p.y],
  ];
}

export const LEVELS: LevelDef[] = [
  // -------------------------------------------------------------- 1: tutorial
  {
    name: 'TRAINING GROUND',
    terrain: [border(), [[B, 8], [WORLD_W - B, 8]]],
    deadly: [],
    start: { x: 18, y: 8, role: 'start' },
    dest: { x: 74, y: 8, role: 'dest' },
    hints: [
      { text: 'HOLD [A] - LEFT THRUSTER', x: 26, y: 44, size: 2.2 },
      { text: 'HOLD [L] - RIGHT THRUSTER', x: 74, y: 44, size: 2.2 },
      { text: 'OR GAMEPAD TRIGGERS', x: 50, y: 38, size: 1.7 },
      { text: 'FIRE BOTH TO FLY - EASY DOES IT', x: 50, y: 30, size: 2.0 },
      { text: 'LAND GENTLY - GREEN SPEED IS SAFE', x: 50, y: 25, size: 1.7 },
      { text: 'LAND HERE', x: 74, y: 19, size: 2.2 },
    ],
    arrows: [[74, 17, 74, 11.5]],
  },
  // ----------------------------------------------------------------- 2: step
  {
    name: 'THE STEP',
    terrain: [
      border(),
      [[B, 8], [45, 8], [45, 26], [58, 26], [58, 8], [WORLD_W - B, 8]],
    ],
    deadly: [],
    start: { x: 14, y: 8, role: 'start' },
    dest: { x: 80, y: 8, role: 'dest' },
    hints: [{ text: 'CLEAR THE RIDGE', x: 51.5, y: 34, size: 2.0 }],
  },
  // ----------------------------------------------------------- 3: cliff drop
  {
    name: 'CLIFF DROP',
    terrain: [
      border(),
      [[B, 38], [30, 38], [30, 8], [WORLD_W - B, 8]],
      // floating slab to negotiate on the way down
      [[42, 24], [62, 24], [62, 27], [42, 27], [42, 24]],
    ],
    deadly: [],
    start: { x: 13, y: 38, role: 'start' },
    dest: { x: 76, y: 8, role: 'dest' },
    hints: [{ text: 'MIND YOUR MOMENTUM', x: 62, y: 44, size: 2.0 }],
  },
  // ------------------------------------------------------------- 4: chimney
  {
    name: 'THE CHIMNEY',
    terrain: [
      border(),
      [[B, 36], [40, 36], [40, 8], [56, 8], [56, 36], [WORLD_W - B, 36]],
    ],
    deadly: [],
    start: { x: 13, y: 36, role: 'start' },
    dest: { x: 48, y: 8, role: 'dest' },
    hints: [{ text: 'STRAIGHT DOWN THE SHAFT', x: 68, y: 48, size: 1.9 }],
  },
  // -------------------------------------------------------- 5: spike garden
  {
    name: 'SPIKE GARDEN',
    terrain: [
      border(),
      [[B, 8], [WORLD_W - B, 8]],
      // shelf that carries the ceiling spikes over the pad approach
      [[68, 40], [92, 40], [92, 43], [68, 43], [68, 40]],
    ],
    deadly: [
      spikes(22, 40, 8, 3, true),
      spikes(50, 68, 8, 3, true),
      spikes(68, 92, 40, 3.5, false), // ceiling shelf spikes force a low approach
    ],
    start: { x: 10, y: 8, role: 'start' },
    dest: { x: 82, y: 8, role: 'dest' },
    hints: [{ text: 'RED MEANS DEAD', x: 45, y: 48, size: 2.0 }],
  },
  // -------------------------------------------------------------- 6: tunnel
  {
    name: 'THE TUNNEL',
    terrain: [
      border(),
      // solid block under the tunnel
      [[30, 8], [30, 18], [75, 18], [75, 8]],
      [[B, 8], [WORLD_W - B, 8]],
      // tunnel ceiling slab
      [[28, 30], [77, 30], [77, 34], [28, 34], [28, 30]],
    ],
    deadly: [spikes(31, 74, 18, 2.5, true)],
    start: { x: 10, y: 8, role: 'start' },
    dest: { x: 86, y: 8, role: 'dest' },
    hints: [{ text: 'STAY LEVEL - DONT TOUCH THE FLOOR', x: 52.5, y: 44, size: 1.9 }],
  },
  // ---------------------------------------------------------------- 7: well
  {
    name: 'THE WELL',
    terrain: [
      border(),
      // upper ground with a well cut into it; the lip covers the right side
      [[B, 30], [60, 30], [60, 8], [78, 8], [78, 30], [WORLD_W - B, 30]],
      // lip slab: forces a drop on the left, then a sideways slide under it
      [[68, 31], [84, 31], [84, 34], [68, 34], [68, 31]],
    ],
    deadly: [spikes(60, 66, 8, 2.8, true)],
    start: { x: 12, y: 30, role: 'start' },
    dest: { x: 72.5, y: 8, role: 'dest' },
    hints: [{ text: 'DIVE IN - SLIDE UNDER THE LIP', x: 30, y: 48, size: 1.9 }],
  },
  // ---------------------------------------------------------- 8: switchback
  {
    name: 'SWITCHBACK',
    terrain: [
      border(),
      [[B, 8], [WORLD_W - B, 8]],
      // top shelf (start), open on the right
      [[B, 44], [65, 44], [65, 40], [B, 40]],
      // mid shelf, open on the left
      [[35, 26], [WORLD_W - B, 26], [WORLD_W - B, 22], [35, 22]],
    ],
    deadly: [
      spikes(55, 75, 26, 3, true), // on the mid shelf
      spikes(42, 58, 8, 3, true), // on the bottom floor
    ],
    start: { x: 10, y: 44, role: 'start' },
    dest: { x: 88, y: 8, role: 'dest' },
    hints: [{ text: 'WIND YOUR WAY DOWN', x: 30, y: 54, size: 1.9 }],
  },
  // ------------------------------------------------------- 9: needle thread
  {
    name: 'NEEDLE THREAD',
    terrain: [
      border(),
      [[B, 8], [WORLD_W - B, 8]],
      // stalagmite 1
      [[23, 8], [23, 34], [29, 34], [29, 8]],
      // stalactite
      [[42, TOP], [42, 26], [48, 26], [48, TOP]],
      // stalagmite 2
      [[62, 8], [62, 34], [68, 34], [68, 8]],
      // ceiling pinch over stalagmites
      [[18, TOP], [18, 53], [34, 53], [34, TOP]],
      [[57, TOP], [57, 53], [73, 53], [73, TOP]],
    ],
    deadly: [
      spikes(23, 29, 34, 2.8, true),
      spikes(42, 48, 26, 2.8, false),
      spikes(62, 68, 34, 2.8, true),
      spikes(18, 34, 53, 2.8, false),
      spikes(57, 73, 53, 2.8, false),
    ],
    start: { x: 9, y: 8, role: 'start' },
    dest: { x: 88, y: 8, role: 'dest' },
    hints: [{ text: 'THREAD THE NEEDLE', x: 50, y: 58.5, size: 1.8 }],
    fuel: FUEL_CAPACITY * 0.9,
  },
  // ------------------------------------------------------- 10: the gauntlet
  {
    name: 'THE GAUNTLET',
    terrain: [
      border(),
      [[B, 8], [WORLD_W - B, 8]],
      // low tunnel roof across the bottom left
      [[22, 20], [58, 20], [58, 24], [22, 24], [22, 20]],
      // chimney walls up the right
      [[58, 24], [58, 45], [62, 45], [62, 24]],
      [[76, 8], [76, 45], [80, 45], [80, 8]],
      // top island shelf with the pad
      [[80, 45], [80, 48], [WORLD_W - B, 48]],
    ],
    deadly: [
      spikes(24, 56, 20, 2.6, false), // spiky tunnel roof
      spikes(62, 74, 45, 2.8, true), // chimney rim
      spikes(92, 98, 48, 2.8, true), // island edge
    ],
    start: { x: 10, y: 8, role: 'start' },
    dest: { x: 86, y: 48, role: 'dest' },
    hints: [{ text: 'EARN IT', x: 40, y: 55, size: 2.2 }],
    fuel: FUEL_CAPACITY * 0.85,
  },
];

/** Level fuel allowance. */
export function levelFuel(def: LevelDef): number {
  return def.fuel ?? FUEL_CAPACITY;
}
