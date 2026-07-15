/**
 * widgets.ts — Shared vector-UI helpers: menu lists, panels, ship art.
 */

import type { MenuEvents } from '../core/input';
import { PAL, type Color, type Gfx } from '../render/gfx';

export interface MenuItem {
  label: string;
  /** optional value renderer for settings rows */
  value?: () => string;
  disabled?: boolean;
}

export interface MenuActivation {
  index: number;
  /** -1 left, +1 right, 0 confirm/click */
  dir: -1 | 0 | 1;
}

/**
 * Keyboard/gamepad/mouse menu. Draws labels (and optional values) centered
 * at x, from y downward, and reports activations.
 */
export class Menu {
  selected = 0;
  private itemBounds: { x0: number; y0: number; x1: number; y1: number }[] = [];

  constructor(readonly items: MenuItem[]) {}

  /** Process input; returns an activation if one happened. */
  handle(ev: MenuEvents, mouseWorld: [number, number] | null, clicked: boolean, moved: boolean): MenuActivation | null {
    const n = this.items.length;
    const step = (dir: number): void => {
      for (let i = 0; i < n; i++) {
        this.selected = (this.selected + dir + n) % n;
        if (!this.items[this.selected].disabled) break;
      }
    };
    if (ev.up) step(-1);
    if (ev.down) step(1);

    if (mouseWorld && (moved || clicked)) {
      for (let i = 0; i < this.itemBounds.length; i++) {
        const b = this.itemBounds[i];
        if (
          b &&
          mouseWorld[0] >= b.x0 &&
          mouseWorld[0] <= b.x1 &&
          mouseWorld[1] >= b.y0 &&
          mouseWorld[1] <= b.y1 &&
          !this.items[i].disabled
        ) {
          this.selected = i;
          if (clicked) return { index: i, dir: 0 };
        }
      }
    }

    if (ev.confirm) return { index: this.selected, dir: 0 };
    if (ev.left) return { index: this.selected, dir: -1 };
    if (ev.right) return { index: this.selected, dir: 1 };
    return null;
  }

  draw(gfx: Gfx, x: number, y: number, size = 2.4, spacing = 4.2, time = 0): void {
    this.itemBounds = [];
    this.items.forEach((item, i) => {
      const iy = y - i * spacing;
      const sel = i === this.selected;
      const color = item.disabled ? PAL.dimGreen : sel ? PAL.white : PAL.green;
      const pulse = sel ? 1.25 + 0.25 * Math.sin(time * 6) : 0.85;
      let label = item.label;
      if (item.value) label = `${item.label}  ${item.value()}`;
      const w = gfx.textWidth(label, size);
      gfx.text(label, x, iy, size, color, 'center', pulse);
      if (sel) {
        // chevrons flanking the selected row
        const cx0 = x - w / 2 - 3;
        const cx1 = x + w / 2 + 3;
        gfx.text('>', cx0, iy, size, PAL.cyan, 'center', pulse);
        gfx.text('<', cx1, iy, size, PAL.cyan, 'center', pulse);
      }
      this.itemBounds.push({ x0: x - w / 2 - 4, y0: iy - 1, x1: x + w / 2 + 4, y1: iy + size + 1 });
    });
  }
}

/** Rounded-ish rectangular frame with corner ticks — the standard panel. */
export function panel(gfx: Gfx, x: number, y: number, w: number, h: number, color: Color = PAL.dimGreen): void {
  gfx.rect(x, y, w, h, color, 0.8);
  const t = 2.2;
  const corners: Array<[number, number, number, number]> = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x + w, y + h, -1, -1],
    [x, y + h, 1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    gfx.line(cx, cy + dy * t, cx, cy, PAL.green, 1.3);
    gfx.line(cx, cy, cx + dx * t, cy, PAL.green, 1.3);
  }
}

/** Big glowing title with a jittery double-strike (very CRT). */
export function title(gfx: Gfx, text: string, x: number, y: number, size: number, time: number): void {
  const jx = Math.sin(time * 40) * 0.06;
  gfx.text(text, x + jx, y, size, PAL.green, 'center', 1.7, 1.6);
  gfx.text(text, x - jx, y + 0.12, size, PAL.cyan, 'center', 0.5, 1.2);
}

/**
 * Vector ship art. Draws hull, cockpit, nozzles, legs and throttle flames at
 * world position (x, y) with rotation `angle`. Scale 1 = gameplay size.
 */
export function drawShip(
  gfx: Gfx,
  x: number,
  y: number,
  angle: number,
  outL: number,
  outR: number,
  time: number,
  scale = 1,
  color: Color = PAL.green,
  intensity = 1.15,
): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const pts: Array<[number, number]> = [];
  const P = (lx: number, ly: number): [number, number] => [
    x + (lx * cos - ly * sin) * scale,
    y + (lx * sin + ly * cos) * scale,
  ];
  const poly = (local: Array<[number, number]>, c: Color, int = intensity, close = false): void => {
    pts.length = 0;
    for (const [lx, ly] of local) pts.push(P(lx, ly));
    gfx.polyline(pts, c, int, 1, close);
  };

  // hull — wide trapezoid
  poly(
    [
      [-1.4, 0.85],
      [1.4, 0.85],
      [2.0, -0.2],
      [2.0, -0.85],
      [-2.0, -0.85],
      [-2.0, -0.2],
      [-1.4, 0.85],
    ],
    color,
  );
  // cockpit dome
  poly(
    [
      [-0.55, 0.85],
      [-0.3, 1.3],
      [0.3, 1.3],
      [0.55, 0.85],
    ],
    PAL.cyan,
    intensity * 0.9,
  );
  // thruster nozzles
  for (const s of [-1, 1] as const) {
    poly(
      [
        [s * 1.85, -0.85],
        [s * 1.78, -1.25],
        [s * 1.32, -1.25],
        [s * 1.25, -0.85],
      ],
      color,
    );
  }
  // legs + feet
  for (const s of [-1, 1] as const) {
    poly(
      [
        [s * 1.05, -0.85],
        [s * 1.55, -1.7],
      ],
      color,
    );
    poly(
      [
        [s * 1.25, -1.7],
        [s * 1.85, -1.7],
      ],
      color,
    );
  }
  // flames — jittery triangles, length by throttle
  const flame = (s: -1 | 1, out: number): void => {
    if (out < 0.03) return;
    const len = out * (2.0 + Math.sin(time * 47 + s * 9) * 0.5 + Math.random() * 0.35);
    const fx = s * 1.55;
    poly(
      [
        [fx - 0.2, -1.28],
        [fx, -1.28 - len],
        [fx + 0.2, -1.28],
      ],
      PAL.amber,
      0.9 + out * 0.9,
    );
    if (out > 0.35) {
      poly(
        [
          [fx - 0.09, -1.28],
          [fx, -1.28 - len * 0.55],
          [fx + 0.09, -1.28],
        ],
        PAL.white,
        1.4,
      );
    }
  };
  flame(-1, outL);
  flame(1, outR);
}
