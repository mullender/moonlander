import { describe, expect, it } from 'vitest';
import {
  BASS,
  LOOP_SECONDS,
  MELODY,
  midiToFreq,
  MUSIC_BEATS,
  MUSIC_BPM,
  SECONDS_PER_BEAT,
} from '../src/audio/musicdata';

describe('music loop data', () => {
  it('is a 4-bar 4/4 loop at 100 BPM', () => {
    expect(MUSIC_BPM).toBe(100);
    expect(MUSIC_BEATS).toBe(16);
    expect(LOOP_SECONDS).toBeCloseTo(9.6);
    expect(SECONDS_PER_BEAT).toBeCloseTo(0.6);
  });

  it('has two non-empty tracks', () => {
    expect(MELODY.length).toBeGreaterThan(8);
    expect(BASS.length).toBeGreaterThan(16);
  });

  it('all notes fit inside the loop', () => {
    for (const n of [...MELODY, ...BASS]) {
      expect(n.start).toBeGreaterThanOrEqual(0);
      expect(n.dur).toBeGreaterThan(0);
      expect(n.start + n.dur).toBeLessThanOrEqual(MUSIC_BEATS + 0.01);
    }
  });

  it('melody sits above bass', () => {
    const minMelody = Math.min(...MELODY.map((n) => n.midi));
    const maxBass = Math.max(...BASS.map((n) => n.midi));
    expect(minMelody).toBeGreaterThan(maxBass);
  });

  it('notes are in sane MIDI range', () => {
    for (const n of [...MELODY, ...BASS]) {
      expect(n.midi).toBeGreaterThanOrEqual(24);
      expect(n.midi).toBeLessThanOrEqual(96);
    }
  });

  it('melody has no overlapping notes (monophonic lead)', () => {
    const sorted = [...MELODY].sort((a, b) => a.start - b.start);
    for (let i = 0; i + 1 < sorted.length; i++) {
      expect(sorted[i].start + sorted[i].dur).toBeLessThanOrEqual(sorted[i + 1].start + 0.01);
    }
  });

  it('midiToFreq maps A4 to 440 Hz', () => {
    expect(midiToFreq(69)).toBeCloseTo(440);
    expect(midiToFreq(81)).toBeCloseTo(880);
  });
});
