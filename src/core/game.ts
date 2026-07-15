/**
 * game.ts — Screen interface, shared context, and the main loop.
 */

import type { AudioEngine } from '../audio/audio';
import type { Gfx } from '../render/gfx';
import type { Renderer, RenderFx } from '../render/renderer';
import type { Input } from './input';
import { storeSave, type SaveData } from './save';

/** Per-session (not persisted) stats, per level index. */
export interface SessionStats {
  attempts: number[];
}

export interface Screen {
  enter?(): void;
  exit?(): void;
  /** Update logic and draw into ctx.gfx (called once per frame). */
  update(dt: number, time: number): void;
}

export class GameCtx {
  current!: Screen;

  constructor(
    readonly gfx: Gfx,
    readonly input: Input,
    readonly audio: AudioEngine,
    readonly renderer: Renderer,
    readonly save: SaveData,
    readonly session: SessionStats,
  ) {}

  switchTo(screen: Screen): void {
    this.current?.exit?.();
    this.current = screen;
    screen.enter?.();
  }

  persist(): void {
    storeSave(this.save);
  }

  fx(): RenderFx {
    const o = this.save.options;
    return {
      afterglowLevel: o.afterglow,
      flicker: o.flicker,
      scanlines: o.scanlines,
      glitches: o.glitches,
    };
  }

  mouseWorld(): [number, number] {
    return this.renderer.screenToWorld(this.input.mouse.x, this.input.mouse.y);
  }
}

/** Fixed-cadence main loop driving the current screen + renderer. */
export function runLoop(ctx: GameCtx, exposeTestHooks = false): void {
  let last = performance.now();
  let time = 0;

  const tick = (now: number): void => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;

    ctx.input.poll();
    ctx.input.binaryTriggers = ctx.save.options.binaryTriggers;
    ctx.gfx.clear();
    ctx.current.update(dt, time);
    ctx.renderer.render(ctx.gfx, dt, ctx.fx());
    ctx.input.endFrame();
  };

  const frame = (now: number): void => {
    tick(now);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  if (exposeTestHooks) {
    // E2E testing aid (?test): step the simulation deterministically even
    // when the browser throttles requestAnimationFrame (headless/background).
    interface TestHooks {
      step: (seconds: number, fps?: number) => void;
      ctx: GameCtx;
    }
    (window as unknown as { __rt: TestHooks }).__rt = {
      step: (seconds: number, fps = 60): void => {
        const dtMs = 1000 / fps;
        let now = last;
        const frames = Math.round((seconds * 1000) / dtMs);
        for (let i = 0; i < frames; i++) {
          now += dtMs;
          tick(now);
        }
      },
      ctx,
    };
  }
}
