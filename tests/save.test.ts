import { beforeEach, describe, expect, it } from 'vitest';
import { defaultOptions, defaultSave, loadSave, resetSave, storeSave } from '../src/core/save';

// minimal localStorage shim for node
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    get length() {
      return store.size;
    },
  } as Storage;
});

describe('save/load', () => {
  it('returns defaults when nothing is stored', () => {
    const s = loadSave();
    expect(s.unlocked).toBe(0);
    expect(s.options).toEqual(defaultOptions());
  });

  it('round-trips progress and options', () => {
    const s = defaultSave();
    s.unlocked = 4;
    s.options.musicVolume = 0.3;
    s.options.binaryTriggers = true;
    storeSave(s);
    const loaded = loadSave();
    expect(loaded.unlocked).toBe(4);
    expect(loaded.options.musicVolume).toBe(0.3);
    expect(loaded.options.binaryTriggers).toBe(true);
  });

  it('clamps corrupt unlocked values', () => {
    store.set('retro-thrust-save-v1', JSON.stringify({ unlocked: 99 }));
    expect(loadSave().unlocked).toBe(9);
  });

  it('survives corrupt JSON', () => {
    store.set('retro-thrust-save-v1', '{nope');
    expect(loadSave().unlocked).toBe(0);
  });

  it('reset wipes stored progress', () => {
    const s = defaultSave();
    s.unlocked = 7;
    storeSave(s);
    const fresh = resetSave();
    expect(fresh.unlocked).toBe(0);
    expect(loadSave().unlocked).toBe(0);
  });
});
