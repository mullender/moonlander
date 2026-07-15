/**
 * play.ts — The main game screen: simulation, HUD, warnings, pause overlay.
 */

import {
  DAMAGE_CAPACITY,
  EXHAUST_RATE,
  FUEL_LOW_FRACTION,
  FUEL_OUT_GRACE,
  HULL_LOW_FRACTION,
  VEL_SAFE,
  VEL_WARN,
  WORLD_H,
  WORLD_W,
} from '../config/tuning';
import type { GameCtx, Screen } from '../core/game';
import { PAL, type Color } from '../render/gfx';
import { drawShip, Menu, panel } from '../ui/widgets';
import { ThrusterTier, THRUSTER_TIER_LABEL, type ImpactEvent } from './damagemodel';
import { LEVELS, platformOutline, type LevelDef } from './levels';
import { Particles } from './particles';
import { ShipSim } from './ship';

type EndState = null | { won: boolean; reason: string; timer: number };

/** Constructed fresh for each attempt (restart = new PlayScreen). */
export class PlayScreen implements Screen {
  private readonly level: LevelDef;
  private ship: ShipSim;
  private particles: Particles;
  private runTime = 0;
  private runDamage = 0;
  private paused = false;
  private pauseMenu = new Menu([
    { label: 'BACK TO GAME' },
    { label: 'RESTART' },
    { label: 'OPTIONS' },
    { label: 'ABANDON MISSION' },
  ]);
  private end: EndState = null;
  private fuelOutTimer = 0;
  private exhaustCarry = [0, 0];

  constructor(
    private readonly ctx: GameCtx,
    private readonly levelIdx: number,
    private readonly makeScreen: {
      between: (won: boolean, reason: string, levelIdx: number, timeSec: number, damage: number) => Screen;
      options: (back: () => void) => Screen;
      levelSelect: () => Screen;
    },
  ) {
    this.level = LEVELS[levelIdx];
    this.ship = new ShipSim(this.level);
    this.particles = new Particles(this.level);
    ctx.session.attempts[levelIdx] = (ctx.session.attempts[levelIdx] ?? 0) + 1;
  }

  enter(): void {
    this.ctx.audio.quiet();
  }

  exit(): void {
    this.ctx.audio.quiet();
  }

  private restart(): void {
    this.ctx.switchTo(new PlayScreen(this.ctx, this.levelIdx, this.makeScreen));
  }

  private finish(won: boolean, reason: string): void {
    this.ctx.audio.quiet();
    this.ctx.switchTo(
      this.makeScreen.between(won, reason, this.levelIdx, this.runTime, Math.min(this.runDamage, DAMAGE_CAPACITY)),
    );
  }

  update(dt: number, time: number): void {
    const { ctx } = this;
    const input = ctx.input;

    // ---- pause handling ----
    if (!this.end && input.pausePressed()) {
      this.paused = !this.paused;
      ctx.audio.uiBack();
      ctx.audio.quiet();
    }

    if (this.paused) {
      this.simDraw(0, time); // frozen scene
      this.drawPauseOverlay(time);
      return;
    }

    // ---- simulate ----
    const simDt = this.end ? dt * 0.6 : dt; // slight slow-mo during endings
    this.simDraw(simDt, time);

    // ---- end state countdown ----
    if (this.end) {
      this.end.timer -= dt;
      if (this.end.timer <= 0) this.finish(this.end.won, this.end.reason);
    }
  }

  /** Advance simulation by dt (0 = frozen) and draw everything. */
  private simDraw(dt: number, time: number): void {
    const { ctx, ship } = this;
    const input = ctx.input;

    if (dt > 0) {
      const flying = !this.end;
      const inL = flying ? input.leftThrottle : 0;
      const inR = flying ? input.rightThrottle : 0;
      const res = ship.update(dt, inL, inR);
      this.runTime += flying ? dt : 0;
      this.runDamage = ship.damage.total;

      this.handleEvents(res.events);

      // exhaust particles from each nozzle
      if (!ship.destroyed) {
        const a = ship.angle;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const downX = sin; // -up
        const downY = -cos;
        const outs = [ship.outL, ship.outR];
        [-1.55, 1.55].forEach((off, i) => {
          const out = outs[i];
          if (out < 0.04) return;
          this.exhaustCarry[i] += out * EXHAUST_RATE * dt;
          const n = Math.floor(this.exhaustCarry[i]);
          this.exhaustCarry[i] -= n;
          if (n > 0) {
            const px = ship.position.x + off * cos - -1.3 * sin;
            const py = ship.position.y + off * sin + -1.3 * cos;
            this.particles.exhaust(px, py, downX, downY, n, out);
          }
        });
      }
      this.particles.update(dt);

      // audio continuous layers
      ctx.audio.updateContinuous(
        ship.destroyed ? 0 : ship.outL,
        ship.destroyed ? 0 : ship.outR,
        ship.destroyed ? 0 : Math.min(1, ship.damage.leakLevel / 3),
      );

      // ---- win / loss ----
      if (!this.end) {
        if (res.won) {
          ctx.audio.win();
          if (this.levelIdx === this.ctx.save.unlocked && this.levelIdx < LEVELS.length - 1) {
            this.ctx.save.unlocked = this.levelIdx + 1;
            this.ctx.persist();
          }
          this.end = { won: true, reason: '', timer: 1.4 };
        } else if (ship.destroyed) {
          this.particles.explosion(ship.position.x, ship.position.y);
          ctx.audio.explosion();
          ctx.renderer.triggerGlitch(1.3);
          this.end = { won: false, reason: this.lastDestroyReason, timer: 2.2 };
        } else if (ship.fuel <= 0) {
          this.fuelOutTimer += dt;
          if (this.fuelOutTimer >= FUEL_OUT_GRACE) {
            this.end = { won: false, reason: 'OUT OF FUEL', timer: 1.2 };
          }
        }
      }
    }

    this.drawScene(time);
    this.drawHud(time);
  }

  private lastDestroyReason = 'HULL BREACH';

  private handleEvents(events: ImpactEvent[]): void {
    const { ctx, ship } = this;
    for (const e of events) {
      switch (e.kind) {
        case 'impact':
          ctx.audio.impact(Math.min(1, (e.amount ?? 0) / 30));
          if ((e.amount ?? 0) > 0) {
            this.particles.sparks(ship.position.x, ship.position.y - 1, 8);
            ctx.renderer.triggerGlitch(0.25);
          }
          break;
        case 'thruster-damage': {
          ctx.audio.thrusterDamage();
          ctx.renderer.triggerGlitch(0.5);
          const severe = (e.tier ?? 0) >= ThrusterTier.MISFIRE;
          if (severe) ctx.audio.setWarning('damage', true);
          break;
        }
        case 'fuel-leak':
          ctx.audio.thrusterDamage();
          break;
        case 'destroyed':
          this.lastDestroyReason = e.reason ?? 'HULL BREACH';
          break;
      }
    }
  }

  // -------------------------------------------------------------- drawing --

  private drawScene(time: number): void {
    const { gfx } = this.ctx;
    const lvl = this.level;

    // background hints (tutorial text lives *behind* the action, dim)
    for (const h of lvl.hints ?? []) {
      gfx.text(h.text, h.x, h.y, h.size ?? 2, PAL.dimGreen, 'center', 0.7);
    }
    for (const [x0, y0, x1, y1] of lvl.arrows ?? []) {
      const bob = Math.sin(time * 3) * 0.6;
      gfx.arrow(x0, y0 + bob, x1, y1 + bob, PAL.cyan, 1.1);
    }

    // terrain
    for (const poly of lvl.terrain) gfx.polyline(poly, PAL.green, 0.95);
    // deadly spikes — pulsing red
    const pulse = 0.8 + 0.35 * Math.sin(time * 5);
    for (const poly of lvl.deadly) gfx.polyline(poly, PAL.red, pulse);

    // platforms
    const drawPad = (p: typeof lvl.start, color: Color, beacon: boolean): void => {
      const o = platformOutline(p);
      gfx.polyline(o, color, 1.2);
      // hatching on top surface
      const hw = (o[2][0] - o[1][0]) / 2;
      for (let i = -2; i <= 2; i++) {
        gfx.line(p.x + i * (hw / 2.6), o[1][1], p.x + i * (hw / 2.6) - 0.7, p.y, color, 0.5);
      }
      if (beacon) {
        const blink = Math.sin(time * 6) > 0 ? 1.8 : 0.3;
        gfx.point(p.x - hw, o[1][1] + 0.5, PAL.cyan, blink, 1.4);
        gfx.point(p.x + hw, o[1][1] + 0.5, PAL.cyan, blink, 1.4);
      }
    };
    drawPad(lvl.start, PAL.dimGreen, false);
    drawPad(lvl.dest, PAL.cyan, true);

    // particles below ship so flames overlay pools
    this.particles.draw(gfx);

    // ship
    if (!this.ship.destroyed) {
      const p = this.ship.position;
      drawShip(gfx, p.x, p.y, this.ship.angle, this.ship.outL, this.ship.outR, time);
      // settle indicator: brackets closing in while the win timer runs
      if (this.ship.bothLegsOnDest && !this.end) {
        const r = 5.5 - this.ship.settleProgress * 2.2;
        gfx.text('[', p.x - r, p.y - 1, 2.5, PAL.cyan, 'center', 1.1);
        gfx.text(']', p.x + r, p.y - 1, 2.5, PAL.cyan, 'center', 1.1);
      }
    }
  }

  private drawHud(time: number): void {
    const { gfx, ship } = { gfx: this.ctx.gfx, ship: this.ship };
    const flash = Math.sin(time * 8) > -0.2;

    // ---- fuel bar (top left) ----
    const fx = 3;
    const fy = WORLD_H - 4.2;
    gfx.text('FUEL', fx, fy + 0.4, 1.5, PAL.green, 'left', 0.9);
    const bw = 18;
    gfx.rect(fx + 7, fy, bw, 1.8, PAL.dimGreen, 0.9);
    const frac = ship.fuel / ship.fuelMax;
    const fcol = frac < FUEL_LOW_FRACTION ? PAL.red : frac < 0.5 ? PAL.yellow : PAL.green;
    for (let i = 0; i < Math.round(frac * 14); i++) {
      gfx.line(fx + 7.6 + i * 1.22, fy + 0.3, fx + 7.6 + i * 1.22, fy + 1.5, fcol, 1.1);
    }
    // hull integrity
    const hy = fy - 2.8;
    gfx.text('HULL', fx, hy + 0.4, 1.5, PAL.green, 'left', 0.9);
    gfx.rect(fx + 7, hy, bw, 1.8, PAL.dimGreen, 0.9);
    const hfrac = Math.max(0, 1 - ship.damage.total / DAMAGE_CAPACITY);
    const hcol = hfrac < HULL_LOW_FRACTION ? PAL.red : hfrac < 0.6 ? PAL.yellow : PAL.green;
    for (let i = 0; i < Math.round(hfrac * 14); i++) {
      gfx.line(fx + 7.6 + i * 1.22, hy + 0.3, fx + 7.6 + i * 1.22, hy + 1.5, hcol, 1.1);
    }

    // ---- velocity (top right) ----
    const speed = ship.speed;
    const vcol = speed < VEL_SAFE ? PAL.green : speed < VEL_WARN ? PAL.yellow : PAL.red;
    gfx.text('VEL', WORLD_W - 16, WORLD_H - 3.8, 1.5, PAL.green, 'left', 0.9);
    gfx.text(speed.toFixed(1), WORLD_W - 10.5, WORLD_H - 3.8, 1.9, vcol, 'left', speed >= VEL_WARN && flash ? 1.8 : 1.1);
    // velocity direction tick
    if (speed > 0.3) {
      const v = ship.velocity;
      const n = Math.hypot(v.x, v.y);
      gfx.arrow(
        WORLD_W - 4.5,
        WORLD_H - 3,
        WORLD_W - 4.5 + (v.x / n) * 2.4,
        WORLD_H - 3 + (v.y / n) * 2.4,
        vcol,
        1.1,
      );
    }

    // ---- warnings (top center, flashing) ----
    const warnings: Array<{ text: string; color: Color; sound?: 'fuel' | 'hull' }> = [];
    const frac2 = ship.fuel / ship.fuelMax;
    if (ship.fuel <= 0) {
      warnings.push({ text: `OUT OF FUEL - ${Math.max(0, FUEL_OUT_GRACE - this.fuelOutTimer).toFixed(1)}S`, color: PAL.red });
    } else if (frac2 < FUEL_LOW_FRACTION) {
      warnings.push({ text: 'FUEL LOW', color: PAL.red, sound: 'fuel' });
    }
    if (hfrac < HULL_LOW_FRACTION && !ship.destroyed) {
      warnings.push({ text: 'DANGER: HULL INTEGRITY LOW', color: PAL.red, sound: 'hull' });
    }
    if (ship.damage.leakLevel > 0) {
      warnings.push({
        text: `WARNING: FUEL LEAK${ship.damage.leakLevel > 1 ? ' +'.repeat(ship.damage.leakLevel - 1) : ''}`,
        color: ship.damage.leakLevel >= 2 ? PAL.red : PAL.yellow,
      });
    }
    const thr = (side: 'L' | 'R', tier: ThrusterTier): void => {
      if (tier === ThrusterTier.OK) return;
      warnings.push({
        text: `${side === 'L' ? 'LEFT' : 'RIGHT'} THRUSTER: ${THRUSTER_TIER_LABEL[tier]}`,
        color: tier >= ThrusterTier.MISFIRE ? PAL.red : PAL.yellow,
      });
    };
    thr('L', ship.damage.thrusterL);
    thr('R', ship.damage.thrusterR);

    // warning sounds follow visibility
    this.ctx.audio.setWarning('fuel', warnings.some((w) => w.sound === 'fuel') && !this.end);
    this.ctx.audio.setWarning('hull', warnings.some((w) => w.sound === 'hull') && !this.end);

    let wy = WORLD_H - 4;
    const big = warnings.length > 0 && warnings[0].text === 'FUEL LOW';
    for (const w of warnings) {
      if (flash) {
        const size = big && w.text === 'FUEL LOW' ? 3.2 : 1.8;
        gfx.text(w.text, WORLD_W / 2, wy, size, w.color, 'center', 1.6);
        wy -= size + 1.2;
      } else {
        wy -= (big && w.text === 'FUEL LOW' ? 3.2 : 1.8) + 1.2;
      }
    }

    // ---- level name + time (bottom) ----
    gfx.text(`${this.levelIdx + 1}. ${this.level.name}`, 3, 1.2, 1.4, PAL.dimGreen, 'left', 0.8);
    gfx.text(`T+${this.runTime.toFixed(1)}`, WORLD_W - 3, 1.2, 1.4, PAL.dimGreen, 'right', 0.8);

    // ---- end banners ----
    if (this.end?.won) {
      gfx.text('TOUCHDOWN CONFIRMED', WORLD_W / 2, WORLD_H / 2 + 6, 3.2, PAL.cyan, 'center', 1.8);
    } else if (this.end && !this.end.won) {
      gfx.text(this.end.reason === 'OUT OF FUEL' ? 'OUT OF FUEL' : 'SHIP LOST', WORLD_W / 2, WORLD_H / 2 + 6, 3.2, PAL.red, 'center', 1.8);
    }
  }

  private drawPauseOverlay(time: number): void {
    const { gfx } = this.ctx;
    panel(gfx, WORLD_W / 2 - 21, WORLD_H / 2 - 13, 42, 26);
    gfx.text('PAUSED', WORLD_W / 2, WORLD_H / 2 + 8, 3, PAL.white, 'center', 1.5);
    this.pauseMenu.draw(gfx, WORLD_W / 2, WORLD_H / 2 + 2.5, 2.2, 4, time);

    const ev = this.ctx.input.menuEvents();
    // Esc already toggled pause in update(); B/back also resumes
    const act = this.pauseMenu.handle(ev, this.ctx.mouseWorld(), this.ctx.input.mouse.clicked, this.ctx.input.mouse.moved);
    if (ev.up || ev.down) this.ctx.audio.uiMove();
    if (!act || act.dir !== 0) return;
    this.ctx.audio.uiConfirm();
    switch (act.index) {
      case 0:
        this.paused = false;
        break;
      case 1:
        this.restart();
        break;
      case 2:
        this.ctx.switchTo(
          this.makeScreen.options(() => {
            this.ctx.switchTo(this); // return to the paused game
          }),
        );
        break;
      case 3:
        this.ctx.switchTo(this.makeScreen.levelSelect());
        break;
    }
  }
}
