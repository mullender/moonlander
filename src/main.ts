/**
 * main.ts — Boot: renderer, input, audio, save, URL flags, main loop.
 *
 * URL flags (the web equivalent of CLI options):
 *   ?reset     — wipe saved progress and options
 *   ?unlockall — unlock all 10 levels
 */

import { AudioEngine } from './audio/audio';
import { GameCtx, runLoop } from './core/game';
import { Input } from './core/input';
import { loadSave, resetSave, storeSave } from './core/save';
import { LEVELS } from './game/levels';
import { Gfx } from './render/gfx';
import { Renderer } from './render/renderer';
import { makeScreens } from './ui/screens';

async function boot(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement;

  // --- URL flags ---
  const params = new URLSearchParams(location.search);
  let save = loadSave();
  if (params.has('reset')) {
    save = resetSave();
    console.info('[retro-thrust] progress reset');
  }
  if (params.has('unlockall')) {
    save.unlocked = LEVELS.length - 1;
    storeSave(save);
    console.info('[retro-thrust] all levels unlocked');
  }

  const renderer = await Renderer.create(canvas);
  const input = new Input(canvas);
  const audio = new AudioEngine();
  const gfx = new Gfx();

  const ctx = new GameCtx(gfx, input, audio, renderer, save, { attempts: [] });

  // audio can only start on a user gesture
  const unlock = (): void => {
    audio.ensureStarted();
    audio.setOptions(save.options);
  };
  window.addEventListener('keydown', unlock);
  window.addEventListener('mousedown', unlock);
  window.addEventListener('touchstart', unlock);

  const screens = makeScreens(ctx);
  ctx.switchTo(screens.mainMenu());
  runLoop(ctx, params.has('test'));
}

boot().catch((err: unknown) => {
  const el = document.getElementById('fatal');
  if (el) {
    el.style.display = 'block';
    el.textContent =
      'RETRO THRUST needs WebGPU.\n\n' +
      'Please use a recent Chrome, Edge, or Safari.\n\n' +
      `(${err instanceof Error ? err.message : String(err)})`;
  }
  console.error(err);
});
