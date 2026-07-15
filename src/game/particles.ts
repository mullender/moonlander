/**
 * particles.ts — Exhaust gas, sparks, and explosion debris.
 *
 * Exhaust particles are simulated as points with gravity and drag. They
 * collide with terrain segments, bounce with damping, then drift and pool
 * along surfaces before fading out. A uniform spatial grid over the level's
 * segments keeps collision checks cheap.
 */

import {
  EXHAUST_BOUNCE,
  EXHAUST_DRAG,
  EXHAUST_LIFE,
  EXHAUST_SPEED,
  EXHAUST_SPREAD,
  EXHAUST_SURFACE_FRICTION,
  EXPLOSION_DEBRIS,
  EXPLOSION_PARTICLES,
  GRAVITY,
  PARTICLE_CAP,
  WORLD_H,
  WORLD_W,
} from '../config/tuning';
import { PAL, type Color, type Gfx } from '../render/gfx';
import type { LevelDef, Pt } from './levels';
import { platformOutline } from './levels';

interface Segment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  nx: number; // unit normal
  ny: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: Color;
  size: number;
  /** debris renders as a spinning line, exhaust/sparks as points */
  debris: boolean;
  angle: number;
  spin: number;
  gravity: number;
}

const CELL = 5;

export class Particles {
  private readonly parts: Particle[] = [];
  private readonly segments: Segment[] = [];
  private readonly grid = new Map<number, number[]>();

  constructor(level: LevelDef) {
    const addPoly = (pts: Pt[]): void => {
      for (let i = 0; i + 1 < pts.length; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[i + 1];
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 1e-6) continue;
        this.segments.push({ x0, y0, x1, y1, nx: -dy / len, ny: dx / len });
      }
    };
    for (const poly of level.terrain) addPoly(poly);
    for (const poly of level.deadly) addPoly(poly);
    addPoly(platformOutline(level.start));
    addPoly(platformOutline(level.dest));
    this.buildGrid();
  }

  private cellKey(cx: number, cy: number): number {
    return cx * 1024 + cy;
  }

  private buildGrid(): void {
    this.segments.forEach((s, idx) => {
      const minX = Math.floor(Math.min(s.x0, s.x1) / CELL) - 1;
      const maxX = Math.floor(Math.max(s.x0, s.x1) / CELL) + 1;
      const minY = Math.floor(Math.min(s.y0, s.y1) / CELL) - 1;
      const maxY = Math.floor(Math.max(s.y0, s.y1) / CELL) + 1;
      for (let cx = minX; cx <= maxX; cx++) {
        for (let cy = minY; cy <= maxY; cy++) {
          const key = this.cellKey(cx, cy);
          let list = this.grid.get(key);
          if (!list) {
            list = [];
            this.grid.set(key, list);
          }
          list.push(idx);
        }
      }
    });
  }

  private spawn(p: Particle): void {
    if (this.parts.length >= PARTICLE_CAP) {
      // recycle the oldest
      this.parts.shift();
    }
    this.parts.push(p);
  }

  /** Exhaust burst from a thruster nozzle pointing along (dx, dy). */
  exhaust(x: number, y: number, dx: number, dy: number, count: number, throttle: number): void {
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 2 * EXHAUST_SPREAD;
      const cos = Math.cos(spread);
      const sin = Math.sin(spread);
      const vx = (dx * cos - dy * sin) * EXHAUST_SPEED * (0.55 + Math.random() * 0.45) * (0.5 + throttle * 0.5);
      const vy = (dx * sin + dy * cos) * EXHAUST_SPEED * (0.55 + Math.random() * 0.45) * (0.5 + throttle * 0.5);
      const maxLife = EXHAUST_LIFE[0] + Math.random() * (EXHAUST_LIFE[1] - EXHAUST_LIFE[0]);
      this.spawn({
        x,
        y,
        vx,
        vy,
        life: maxLife,
        maxLife,
        color: Math.random() < 0.25 ? PAL.white : PAL.amber,
        size: 0.55 + Math.random() * 0.5,
        debris: false,
        angle: 0,
        spin: 0,
        gravity: GRAVITY * 0.5,
      });
    }
  }

  /** Impact sparks. */
  sparks(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 6 + Math.random() * 16;
      const maxLife = 0.25 + Math.random() * 0.5;
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.abs(Math.sin(a)) * v,
        life: maxLife,
        maxLife,
        color: PAL.yellow,
        size: 0.5,
        debris: false,
        angle: 0,
        spin: 0,
        gravity: GRAVITY,
      });
    }
  }

  /** Ship explosion: fireball + spinning debris lines. */
  explosion(x: number, y: number): void {
    for (let i = 0; i < EXPLOSION_PARTICLES; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 3 + Math.random() * 30;
      const maxLife = 0.6 + Math.random() * 1.6;
      this.spawn({
        x: x + (Math.random() - 0.5) * 2,
        y: y + (Math.random() - 0.5) * 2,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: maxLife,
        maxLife,
        color: i % 3 === 0 ? PAL.white : i % 3 === 1 ? PAL.amber : PAL.red,
        size: 0.6 + Math.random() * 0.9,
        debris: false,
        angle: 0,
        spin: 0,
        gravity: GRAVITY * 0.4,
      });
    }
    for (let i = 0; i < EXPLOSION_DEBRIS; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 6 + Math.random() * 22;
      const maxLife = 1.2 + Math.random() * 2.2;
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.abs(Math.sin(a)) * v * 0.9 + 4,
        life: maxLife,
        maxLife,
        color: PAL.green,
        size: 0.9 + Math.random() * 1.6,
        debris: true,
        angle: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 18,
        gravity: GRAVITY,
      });
    }
  }

  get count(): number {
    return this.parts.length;
  }

  update(dt: number): void {
    const parts = this.parts;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0 || p.x < -5 || p.x > WORLD_W + 5 || p.y < -5 || p.y > WORLD_H + 5) {
        parts.splice(i, 1);
        continue;
      }

      p.vy -= p.gravity * dt;
      const drag = Math.max(0, 1 - EXHAUST_DRAG * dt);
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;

      // collide with nearby terrain segments
      const key = this.cellKey(Math.floor(p.x / CELL), Math.floor(p.y / CELL));
      const nearby = this.grid.get(key);
      if (!nearby) continue;
      for (const idx of nearby) {
        const s = this.segments[idx];
        // closest point on segment
        const ax = p.x - s.x0;
        const ay = p.y - s.y0;
        const bx = s.x1 - s.x0;
        const by = s.y1 - s.y0;
        const denom = bx * bx + by * by;
        const t = Math.max(0, Math.min(1, (ax * bx + ay * by) / denom));
        const cx = s.x0 + bx * t;
        const cy = s.y0 + by * t;
        const dx = p.x - cx;
        const dy = p.y - cy;
        const distSq = dx * dx + dy * dy;
        const R = 0.35;
        if (distSq > R * R) continue;

        const dist = Math.sqrt(distSq) || 1e-6;
        // orient the normal toward the particle
        let nx = dx / dist;
        let ny = dy / dist;
        const vn = p.vx * nx + p.vy * ny;
        if (vn >= 0) continue; // moving away already

        // push out and reflect
        p.x = cx + nx * R;
        p.y = cy + ny * R;
        const bounce = Math.abs(vn) > 3 ? EXHAUST_BOUNCE : 0.05;
        p.vx -= (1 + bounce) * vn * nx;
        p.vy -= (1 + bounce) * vn * ny;
        // tangential friction — this is what makes gas drift/pool on floors
        const tx = -ny;
        const ty = nx;
        const vt = p.vx * tx + p.vy * ty;
        const f = Math.max(0, 1 - EXHAUST_SURFACE_FRICTION * dt);
        p.vx += (vt * f - vt) * tx;
        p.vy += (vt * f - vt) * ty;
        break;
      }
    }
  }

  draw(gfx: Gfx): void {
    for (const p of this.parts) {
      const a = p.life / p.maxLife;
      const intensity = p.debris ? 0.9 * a : (0.25 + 0.75 * a) * a;
      if (p.debris) {
        const hl = p.size;
        const c = Math.cos(p.angle) * hl;
        const s = Math.sin(p.angle) * hl;
        gfx.line(p.x - c, p.y - s, p.x + c, p.y + s, p.color, intensity, 1);
      } else {
        gfx.point(p.x, p.y, p.color, intensity, p.size);
      }
    }
  }
}
