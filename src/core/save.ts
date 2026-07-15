/**
 * save.ts — Persistent progress and options (localStorage).
 */

import {
  AFTERGLOW_DEFAULT,
  MUSIC_DEFAULT_VOLUME,
  SFX_DEFAULT_VOLUME,
} from '../config/tuning';

export interface Options {
  sfxOn: boolean;
  sfxVolume: number; // 0..1
  musicOn: boolean;
  musicVolume: number; // 0..1
  binaryTriggers: boolean; // controller: analogue (false) / binary (true)
  afterglow: number; // 0..3 = none/short/medium/long
  flicker: boolean;
  scanlines: boolean;
  glitches: boolean;
}

export interface SaveData {
  /** Highest unlocked level, 0-based (0 = only tutorial unlocked). */
  unlocked: number;
  options: Options;
}

const KEY = 'retro-thrust-save-v1';

export function defaultOptions(): Options {
  return {
    sfxOn: true,
    sfxVolume: SFX_DEFAULT_VOLUME,
    musicOn: true,
    musicVolume: MUSIC_DEFAULT_VOLUME,
    binaryTriggers: false,
    afterglow: AFTERGLOW_DEFAULT,
    flicker: true,
    scanlines: true,
    glitches: true,
  };
}

export function defaultSave(): SaveData {
  return { unlocked: 0, options: defaultOptions() };
}

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const def = defaultSave();
    return {
      unlocked: clampInt(parsed.unlocked ?? 0, 0, 9),
      options: { ...def.options, ...(parsed.options ?? {}) },
    };
  } catch {
    return defaultSave();
  }
}

export function storeSave(data: SaveData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // storage may be unavailable (private mode); play on without persistence
  }
}

export function resetSave(): SaveData {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  return defaultSave();
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.floor(v)));
}
