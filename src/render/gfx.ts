/**
 * gfx.ts — Immediate-mode vector graphics batch.
 *
 * Screens push line segments here each frame; the renderer uploads the batch
 * to the GPU and draws it with the CRT pipeline. All coordinates are world
 * units: (0,0) bottom-left, (WORLD_W, WORLD_H) top-right — one fixed screen.
 */

import { GLYPH_ADVANCE, GLYPH_H, glyphFor, measureGrid } from './strokefont';

export interface Color {
  r: number;
  g: number;
  b: number;
}

export const rgb = (r: number, g: number, b: number): Color => ({ r, g, b });

/** The game palette — phosphor-style hues, flat colors only (no gradients). */
export const PAL = {
  green: rgb(0.35, 1.0, 0.55),
  dimGreen: rgb(0.16, 0.5, 0.28),
  cyan: rgb(0.4, 0.95, 1.0),
  yellow: rgb(1.0, 0.9, 0.3),
  amber: rgb(1.0, 0.7, 0.2),
  red: rgb(1.0, 0.3, 0.25),
  magenta: rgb(1.0, 0.4, 0.9),
  white: rgb(0.92, 1.0, 0.95),
  blue: rgb(0.45, 0.6, 1.0),
} as const;

export const FLOATS_PER_SEG = 10; // p0.xy p1.xy rgb intensity width flags

export class Gfx {
  /** Packed segment data, FLOATS_PER_SEG floats each. */
  data: Float32Array;
  count = 0;
  private readonly capacity: number;

  constructor(maxSegments = 65536) {
    this.capacity = maxSegments;
    this.data = new Float32Array(maxSegments * FLOATS_PER_SEG);
  }

  clear(): void {
    this.count = 0;
  }

  /** Add one line segment. intensity ~1 normal, >1 extra-bright (blooms). */
  line(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: Color,
    intensity = 1,
    width = 1,
  ): void {
    if (this.count >= this.capacity) return;
    const o = this.count * FLOATS_PER_SEG;
    const d = this.data;
    d[o] = x0;
    d[o + 1] = y0;
    d[o + 2] = x1;
    d[o + 3] = y1;
    d[o + 4] = color.r;
    d[o + 5] = color.g;
    d[o + 6] = color.b;
    d[o + 7] = intensity;
    d[o + 8] = width;
    d[o + 9] = 0;
    this.count++;
  }

  /** A glowing dot (zero-length segment renders as a round point). */
  point(x: number, y: number, color: Color, intensity = 1, size = 1): void {
    this.line(x, y, x, y, color, intensity, size);
  }

  polyline(
    pts: ReadonlyArray<readonly [number, number]>,
    color: Color,
    intensity = 1,
    width = 1,
    closed = false,
  ): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      this.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], color, intensity, width);
    }
    if (closed && pts.length > 2) {
      const a = pts[pts.length - 1];
      const b = pts[0];
      this.line(a[0], a[1], b[0], b[1], color, intensity, width);
    }
  }

  rect(x: number, y: number, w: number, h: number, color: Color, intensity = 1, width = 1): void {
    this.polyline(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      color,
      intensity,
      width,
      true,
    );
  }

  circle(cx: number, cy: number, r: number, color: Color, intensity = 1, segments = 24, width = 1): void {
    let px = cx + r;
    let py = cy;
    for (let i = 1; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const nx = cx + Math.cos(a) * r;
      const ny = cy + Math.sin(a) * r;
      this.line(px, py, nx, ny, color, intensity, width);
      px = nx;
      py = ny;
    }
  }

  /**
   * Draw stroke-font text. `size` is the cap height in world units.
   * Returns the drawn width in world units.
   */
  text(
    str: string,
    x: number,
    y: number,
    size: number,
    color: Color,
    align: 'left' | 'center' | 'right' = 'left',
    intensity = 1,
    width = 1,
  ): number {
    const s = size / GLYPH_H;
    const total = measureGrid(str) * s;
    let cx = x;
    if (align === 'center') cx -= total / 2;
    else if (align === 'right') cx -= total;
    for (const ch of str) {
      const glyph = glyphFor(ch);
      for (const stroke of glyph) {
        for (let i = 0; i + 1 < stroke.length; i++) {
          this.line(
            cx + stroke[i][0] * s,
            y + stroke[i][1] * s,
            cx + stroke[i + 1][0] * s,
            y + stroke[i + 1][1] * s,
            color,
            intensity,
            width,
          );
        }
      }
      cx += GLYPH_ADVANCE * s;
    }
    return total;
  }

  textWidth(str: string, size: number): number {
    return measureGrid(str) * (size / GLYPH_H);
  }

  /** A simple arrow from (x0,y0) to (x1,y1) with an arrowhead. */
  arrow(x0: number, y0: number, x1: number, y1: number, color: Color, intensity = 1, width = 1): void {
    this.line(x0, y0, x1, y1, color, intensity, width);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const h = Math.min(2.2, len * 0.35);
    const wx = -uy * h * 0.55;
    const wy = ux * h * 0.55;
    this.line(x1, y1, x1 - ux * h + wx, y1 - uy * h + wy, color, intensity, width);
    this.line(x1, y1, x1 - ux * h - wx, y1 - uy * h - wy, color, intensity, width);
  }
}
