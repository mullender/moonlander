import { describe, expect, it } from 'vitest';
import { PLATFORM_WIDTH, SHIP_HALF_W, WORLD_H, WORLD_W } from '../src/config/tuning';
import { LEVELS, levelFuel, platformOutline } from '../src/game/levels';

describe('level data', () => {
  it('has exactly 10 levels', () => {
    expect(LEVELS).toHaveLength(10);
  });

  it('every level has a start and a destination platform inside the world', () => {
    for (const lvl of LEVELS) {
      for (const p of [lvl.start, lvl.dest]) {
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(WORLD_W);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThan(WORLD_H);
      }
      expect(lvl.start.role).toBe('start');
      expect(lvl.dest.role).toBe('dest');
    }
  });

  it('platforms are twice the ship width', () => {
    expect(PLATFORM_WIDTH).toBeCloseTo(2 * (2 * SHIP_HALF_W));
    for (const lvl of LEVELS) {
      const o = platformOutline(lvl.dest);
      const width = Math.max(...o.map((p) => p[0])) - Math.min(...o.map((p) => p[0]));
      expect(width).toBeCloseTo(PLATFORM_WIDTH);
    }
  });

  it('terrain polylines are valid and inside the world', () => {
    for (const lvl of LEVELS) {
      expect(lvl.terrain.length).toBeGreaterThan(0);
      for (const poly of [...lvl.terrain, ...lvl.deadly]) {
        expect(poly.length).toBeGreaterThanOrEqual(2);
        for (const [x, y] of poly) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(WORLD_W);
          expect(y).toBeGreaterThanOrEqual(-2);
          expect(y).toBeLessThanOrEqual(WORLD_H);
        }
      }
    }
  });

  it('the first level is a tutorial: no spikes, has key hints and an arrow', () => {
    const tut = LEVELS[0];
    expect(tut.deadly).toHaveLength(0);
    const text = (tut.hints ?? []).map((h) => h.text).join(' ');
    expect(text).toContain('[A]');
    expect(text).toContain('[L]');
    expect(text).toContain('LAND HERE');
    expect(tut.arrows?.length).toBeGreaterThan(0);
  });

  it('platforms do not overlap deadly strips horizontally at similar height', () => {
    for (const lvl of LEVELS) {
      const o = platformOutline(lvl.dest);
      const x0 = Math.min(...o.map((p) => p[0]));
      const x1 = Math.max(...o.map((p) => p[0]));
      for (const strip of lvl.deadly) {
        for (const [sx, sy] of strip) {
          const overlapX = sx > x0 - 0.5 && sx < x1 + 0.5;
          const nearY = Math.abs(sy - lvl.dest.y) < 3;
          expect(overlapX && nearY, `${lvl.name}: spike at ${sx},${sy} too close to pad`).toBe(false);
        }
      }
    }
  });

  it('fuel allowances are positive and at most the tank capacity', () => {
    for (const lvl of LEVELS) {
      expect(levelFuel(lvl)).toBeGreaterThan(0);
      expect(levelFuel(lvl)).toBeLessThanOrEqual(100);
    }
  });

  it('difficulty ramps: later levels have hazards', () => {
    const hazards = LEVELS.map((l) => l.deadly.length);
    expect(hazards[0]).toBe(0);
    expect(hazards.slice(4).every((h) => h > 0)).toBe(true);
  });
});
