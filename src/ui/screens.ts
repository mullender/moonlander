/**
 * screens.ts — Main menu, level select, options, credits, between-level.
 * All rendered through the same vector/CRT pipeline as gameplay.
 */

import { WORLD_H, WORLD_W } from '../config/tuning';
import type { GameCtx, Screen } from '../core/game';
import { defaultOptions } from '../core/save';
import { LEVELS } from '../game/levels';
import { PlayScreen } from '../game/play';
import { PAL } from '../render/gfx';
import { drawShip, Menu, panel, title } from './widgets';

const CX = WORLD_W / 2;

/** Factory wiring so screens can create each other without circular ctors. */
export function makeScreens(ctx: GameCtx): { mainMenu: () => Screen } {
  const play = (levelIdx: number): Screen =>
    new PlayScreen(ctx, levelIdx, {
      between: (won, reason, li, t, dmg) => new BetweenScreen(ctx, won, reason, li, t, dmg, nav),
      options: (back) => new OptionsScreen(ctx, back),
      levelSelect: () => new LevelSelectScreen(ctx, nav),
    });
  const nav = {
    play,
    mainMenu: (): Screen => new MainMenuScreen(ctx, nav),
    levelSelect: (): Screen => new LevelSelectScreen(ctx, nav),
    options: (back: () => void): Screen => new OptionsScreen(ctx, back),
    credits: (toMenu: boolean): Screen => new CreditsScreen(ctx, nav, toMenu),
  };
  return { mainMenu: nav.mainMenu };
}

type Nav = {
  play: (levelIdx: number) => Screen;
  mainMenu: () => Screen;
  levelSelect: () => Screen;
  options: (back: () => void) => Screen;
  credits: (toMenu: boolean) => Screen;
};

// ---------------------------------------------------------------- main menu

class MainMenuScreen implements Screen {
  private menu = new Menu([
    { label: 'START GAME' },
    { label: 'OPTIONS' },
    { label: 'CREDITS' },
    { label: 'QUIT' },
  ]);
  private quitHintTimer = 0;
  private shipX = -10;

  constructor(private ctx: GameCtx, private nav: Nav) {}

  update(dt: number, time: number): void {
    const { gfx } = this.ctx;

    // decorative drifting ship with exhaust
    this.shipX += dt * 6;
    if (this.shipX > WORLD_W + 10) this.shipX = -10;
    const sy = 14 + Math.sin(time * 0.7) * 2.5;
    drawShip(gfx, this.shipX, sy, Math.sin(time * 0.5) * 0.08, 0.55 + 0.4 * Math.sin(time * 3), 0.55 + 0.4 * Math.cos(time * 2.6), time, 1, PAL.green, 0.9);

    title(gfx, 'RETRO THRUST', CX, WORLD_H - 16, 6, time);
    gfx.text('A VECTOR LANDING SIMULATION', CX, WORLD_H - 20, 1.6, PAL.dimGreen, 'center', 0.8);

    this.menu.draw(gfx, CX, WORLD_H - 28, 2.6, 4.6, time);

    gfx.text('ARROWS + ENTER / GAMEPAD / MOUSE', CX, 4, 1.3, PAL.dimGreen, 'center', 0.7);
    if (this.quitHintTimer > 0) {
      this.quitHintTimer -= dt;
      gfx.text('CLOSE THE BROWSER TAB TO QUIT', CX, 8, 1.6, PAL.yellow, 'center', 1.2);
    }

    const ev = this.ctx.input.menuEvents();
    if (ev.up || ev.down) this.ctx.audio.uiMove();
    const act = this.menu.handle(ev, this.ctx.mouseWorld(), this.ctx.input.mouse.clicked, this.ctx.input.mouse.moved);
    if (!act || act.dir !== 0) return;
    this.ctx.audio.uiConfirm();
    switch (act.index) {
      case 0:
        this.ctx.switchTo(this.nav.levelSelect());
        break;
      case 1:
        this.ctx.switchTo(this.nav.options(() => this.ctx.switchTo(this.nav.mainMenu())));
        break;
      case 2:
        this.ctx.switchTo(this.nav.credits(true));
        break;
      case 3:
        window.close(); // browsers usually block this — show the hint
        this.quitHintTimer = 3;
        break;
    }
  }
}

// ------------------------------------------------------------- level select

class LevelSelectScreen implements Screen {
  private selected: number;

  constructor(private ctx: GameCtx, private nav: Nav) {
    this.selected = Math.min(ctx.save.unlocked, LEVELS.length - 1);
  }

  update(_dt: number, time: number): void {
    const { gfx, input, save } = this.ctx;
    title(gfx, 'SELECT MISSION', CX, WORLD_H - 10, 3.6, time);

    // 10 boxes, 5 x 2 grid
    const cols = 5;
    const bw = 13;
    const bh = 11;
    const gapX = 3.5;
    const gapY = 4;
    const gridW = cols * bw + (cols - 1) * gapX;
    const x0 = CX - gridW / 2;
    const y0 = WORLD_H - 26;

    const mouse = this.ctx.mouseWorld();
    let hovered = -1;

    for (let i = 0; i < LEVELS.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const bx = x0 + col * (bw + gapX);
      const by = y0 - row * (bh + gapY);
      const locked = i > save.unlocked;
      const sel = i === this.selected;

      const frame = locked ? PAL.dimGreen : sel ? PAL.white : PAL.green;
      gfx.rect(bx, by, bw, bh, frame, sel ? 1.5 : 0.9);
      gfx.text(String(i + 1), bx + bw / 2, by + bh - 4.2, 2.6, locked ? PAL.dimGreen : PAL.green, 'center', sel ? 1.5 : 1);

      if (locked) {
        // crossed X over the whole box
        gfx.line(bx + 1.5, by + 1.5, bx + bw - 1.5, by + bh - 1.5, PAL.red, 0.85);
        gfx.line(bx + 1.5, by + bh - 1.5, bx + bw - 1.5, by + 1.5, PAL.red, 0.85);
      } else {
        gfx.text(LEVELS[i].name.split(' ')[0], bx + bw / 2, by + 1.4, 1.05, sel ? PAL.cyan : PAL.dimGreen, 'center', 0.9);
      }

      // selection indicator: animated corner brackets
      if (sel) {
        const o = 1 + Math.sin(time * 5) * 0.4;
        gfx.text('>', bx - 2 - o, by + bh / 2 - 1, 2.2, PAL.cyan, 'center', 1.4);
        gfx.text('<', bx + bw + 2 + o, by + bh / 2 - 1, 2.2, PAL.cyan, 'center', 1.4);
      }

      if (mouse[0] >= bx && mouse[0] <= bx + bw && mouse[1] >= by && mouse[1] <= by + bh && !locked) {
        hovered = i;
      }
    }

    // START GAME button
    const btnY = y0 - (bh + gapY) - 9;
    const label = 'START GAME';
    const btnW = gfx.textWidth(label, 2.8) + 8;
    const pulse = 1.2 + 0.3 * Math.sin(time * 6);
    gfx.rect(CX - btnW / 2, btnY - 1.6, btnW, 6, PAL.green, 1);
    gfx.text(label, CX, btnY, 2.8, PAL.white, 'center', pulse);
    const overBtn =
      mouse[0] >= CX - btnW / 2 && mouse[0] <= CX + btnW / 2 && mouse[1] >= btnY - 1.6 && mouse[1] <= btnY + 4.4;

    gfx.text('LEVEL ' + String(this.selected + 1) + ': ' + LEVELS[this.selected].name, CX, 4, 1.5, PAL.dimGreen, 'center', 0.85);

    // ---- input ----
    const ev = input.menuEvents();
    const move = (d: number): void => {
      const next = this.selected + d;
      if (next >= 0 && next < LEVELS.length && next <= this.ctx.save.unlocked) {
        this.selected = next;
        this.ctx.audio.uiMove();
      }
    };
    if (ev.left) move(-1);
    if (ev.right) move(1);
    if (ev.up) move(-cols);
    if (ev.down) move(cols);
    if (input.mouse.moved && hovered >= 0) this.selected = hovered;

    if (ev.back) {
      this.ctx.audio.uiBack();
      this.ctx.switchTo(this.nav.mainMenu());
      return;
    }
    const clickedBox = input.mouse.clicked && hovered >= 0 && hovered === this.selected;
    const clickedStart = input.mouse.clicked && overBtn;
    if (ev.confirm || clickedStart || clickedBox) {
      this.ctx.audio.uiConfirm();
      this.ctx.audio.ensureStarted();
      this.ctx.switchTo(this.nav.play(this.selected));
    }
  }
}

// ------------------------------------------------------------------ options

const AFTERGLOW_NAMES = ['NONE', 'SHORT', 'MEDIUM', 'LONG'];

class OptionsScreen implements Screen {
  private menu: Menu;

  constructor(private ctx: GameCtx, private onBack: () => void) {
    const o = ctx.save.options;
    const pct = (v: number): string => `${Math.round(v * 10) * 10}%`;
    const onoff = (v: boolean): string => (v ? 'ON' : 'OFF');
    this.menu = new Menu([
      { label: 'SOUND FX', value: () => onoff(o.sfxOn) },
      { label: 'FX VOLUME', value: () => pct(o.sfxVolume) },
      { label: 'MUSIC', value: () => onoff(o.musicOn) },
      { label: 'MUSIC VOLUME', value: () => pct(o.musicVolume) },
      { label: 'CONTROLLER', value: () => (o.binaryTriggers ? 'BINARY' : 'ANALOGUE') },
      { label: 'AFTERGLOW', value: () => AFTERGLOW_NAMES[o.afterglow] },
      { label: 'FLICKER', value: () => onoff(o.flicker) },
      { label: 'SCANLINES', value: () => onoff(o.scanlines) },
      { label: 'GLITCHES', value: () => onoff(o.glitches) },
      { label: 'RESET TO DEFAULTS' },
      { label: 'BACK' },
    ]);
  }

  private adjust(index: number, dir: -1 | 0 | 1): void {
    const o = this.ctx.save.options;
    const vol = (v: number, d: number): number => Math.max(0, Math.min(1, Math.round(v * 10 + d) / 10));
    switch (index) {
      case 0:
        o.sfxOn = !o.sfxOn;
        break;
      case 1:
        o.sfxVolume = vol(o.sfxVolume, dir === 0 ? 1 : dir);
        break;
      case 2:
        o.musicOn = !o.musicOn;
        break;
      case 3:
        o.musicVolume = vol(o.musicVolume, dir === 0 ? 1 : dir);
        break;
      case 4:
        o.binaryTriggers = !o.binaryTriggers;
        break;
      case 5:
        o.afterglow = (o.afterglow + (dir === -1 ? 3 : 1)) % 4;
        break;
      case 6:
        o.flicker = !o.flicker;
        break;
      case 7:
        o.scanlines = !o.scanlines;
        break;
      case 8:
        o.glitches = !o.glitches;
        break;
      case 9:
        Object.assign(o, defaultOptions());
        break;
      case 10:
        this.ctx.audio.uiBack();
        this.onBack();
        return;
    }
    this.ctx.audio.uiConfirm();
    this.ctx.audio.setOptions(o);
    this.ctx.persist();
  }

  update(_dt: number, time: number): void {
    const { gfx } = this.ctx;
    title(gfx, 'OPTIONS', CX, WORLD_H - 9, 3.6, time);
    panel(gfx, CX - 30, 3, 60, WORLD_H - 17);
    this.menu.draw(gfx, CX, WORLD_H - 17.5, 1.9, 3.55, time);
    gfx.text('LEFT/RIGHT TO ADJUST - ESC TO GO BACK', CX, 4.6, 1.2, PAL.dimGreen, 'center', 0.7);

    const ev = this.ctx.input.menuEvents();
    if (ev.up || ev.down) this.ctx.audio.uiMove();
    if (ev.back) {
      this.ctx.audio.uiBack();
      this.onBack();
      return;
    }
    const act = this.menu.handle(ev, this.ctx.mouseWorld(), this.ctx.input.mouse.clicked, this.ctx.input.mouse.moved);
    if (act) this.adjust(act.index, act.dir);
  }
}

// ------------------------------------------------------------------ credits

class CreditsScreen implements Screen {
  private t = 0;

  constructor(private ctx: GameCtx, private nav: Nav, private backToMenu: boolean) {}

  update(dt: number, time: number): void {
    this.t += dt;
    const { gfx } = this.ctx;
    title(gfx, 'RETRO THRUST', CX, WORLD_H - 12, 4.5, time);

    const rows: Array<[string, string]> = [
      ['GAME DESIGN + MUSIC', 'PVL'],
      ['PROGRAMMING, ART, EVERYTHING ELSE', 'REST'],
      ['', ''],
      ['MADE WITH TYPEGPU, PLANCK.JS', ''],
      ['AND A SYNTHESIZED SOUL', ''],
    ];
    let y = WORLD_H - 24;
    for (const [a, b] of rows) {
      if (a) gfx.text(a, CX, y, 1.7, PAL.dimGreen, 'center', 0.9);
      if (b) gfx.text(b, CX, y - 2.8, 2.4, PAL.cyan, 'center', 1.3);
      y -= b ? 7.5 : 3.4;
    }

    drawShip(gfx, CX + Math.sin(time * 0.9) * 24, 10, Math.sin(time * 0.6) * 0.1, 0.5, 0.5, time, 0.8, PAL.green, 0.8);

    if (this.t > 0.6) {
      const blink = Math.sin(time * 4) > -0.3;
      if (blink) gfx.text('PRESS ANY KEY', CX, 3.4, 1.5, PAL.green, 'center', 1.1);
    }

    const ev = this.ctx.input.menuEvents();
    if (this.t > 0.6 && (ev.confirm || ev.back || this.ctx.input.mouse.clicked)) {
      this.ctx.audio.uiConfirm();
      this.ctx.switchTo(this.backToMenu ? this.nav.mainMenu() : this.nav.mainMenu());
    }
  }
}

// ------------------------------------------------------------ between level

class BetweenScreen implements Screen {
  private menu: Menu;

  constructor(
    private ctx: GameCtx,
    private won: boolean,
    private reason: string,
    private levelIdx: number,
    private timeSec: number,
    private damage: number,
    private nav: Nav,
  ) {
    const lastLevel = levelIdx >= LEVELS.length - 1;
    this.menu = new Menu([
      { label: won ? (lastLevel ? 'CONTINUE' : 'NEXT LEVEL') : 'RESTART' },
      { label: 'MAIN MENU' },
    ]);
  }

  update(_dt: number, time: number): void {
    const { gfx } = this.ctx;
    const lastLevel = this.levelIdx >= LEVELS.length - 1;

    panel(gfx, CX - 27, 8, 54, WORLD_H - 16);
    if (this.won) {
      title(gfx, 'LEVEL COMPLETE!', CX, WORLD_H - 16, 4, time);
    } else {
      title(gfx, 'CRASHED!', CX, WORLD_H - 16, 4, time);
      if (this.reason) gfx.text(this.reason, CX, WORLD_H - 20, 1.7, PAL.red, 'center', 1.2);
    }

    const stats: Array<[string, string]> = [
      ['MISSION TIME', `${this.timeSec.toFixed(1)} S`],
      ['DAMAGE TAKEN', `${Math.round(this.damage)}%`],
      ['ATTEMPTS', String(this.ctx.session.attempts[this.levelIdx] ?? 1)],
    ];
    let y = WORLD_H - 27;
    for (const [k, v] of stats) {
      gfx.text(k, CX - 14, y, 1.8, PAL.dimGreen, 'left', 0.9);
      gfx.text(v, CX + 14, y, 1.8, PAL.green, 'right', 1.2);
      gfx.line(CX - 14, y - 1, CX + 14, y - 1, PAL.dimGreen, 0.4);
      y -= 4.4;
    }

    this.menu.draw(gfx, CX, 16.5, 2.3, 4.4, time);

    const ev = this.ctx.input.menuEvents();
    if (ev.up || ev.down) this.ctx.audio.uiMove();
    const act = this.menu.handle(ev, this.ctx.mouseWorld(), this.ctx.input.mouse.clicked, this.ctx.input.mouse.moved);
    if (!act || act.dir !== 0) return;
    this.ctx.audio.uiConfirm();
    if (act.index === 1) {
      this.ctx.switchTo(this.nav.mainMenu());
      return;
    }
    if (!this.won) {
      this.ctx.switchTo(this.nav.play(this.levelIdx));
    } else if (lastLevel) {
      this.ctx.switchTo(this.nav.credits(true)); // cleared the game!
    } else {
      this.ctx.switchTo(this.nav.play(this.levelIdx + 1));
    }
  }
}
