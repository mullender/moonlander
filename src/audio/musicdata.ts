/**
 * musicdata.ts — The hardcoded music loop.
 *
 * A two-track (melody + bass), 100 BPM, four-bar 4/4 loop in A minor
 * (progression Am–F–C–G). The same note data is used by the in-game
 * synthesizer, by `scripts/gen-midi.ts` (which writes the canonical
 * media/music_loop_100bpm_4bars.mid), and by the unit tests.
 *
 * Times are in beats from loop start; the loop is 16 beats (9.6 s) long.
 */

export interface Note {
  /** MIDI note number (69 = A4). */
  midi: number;
  /** Start time in beats from loop start. */
  start: number;
  /** Duration in beats. */
  dur: number;
}

export const MUSIC_BPM = 100;
export const MUSIC_BEATS = 16; // 4 bars of 4/4
export const SECONDS_PER_BEAT = 60 / MUSIC_BPM;
export const LOOP_SECONDS = MUSIC_BEATS * SECONDS_PER_BEAT;

/** Melody track — wistful line over Am / F / C / G. */
export const MELODY: readonly Note[] = [
  // Bar 1 (Am)
  { midi: 76, start: 0.0, dur: 1.0 }, // E5
  { midi: 72, start: 1.0, dur: 0.5 }, // C5
  { midi: 74, start: 1.5, dur: 0.5 }, // D5
  { midi: 76, start: 2.0, dur: 1.0 }, // E5
  { midi: 81, start: 3.0, dur: 1.0 }, // A5
  // Bar 2 (F)
  { midi: 79, start: 4.0, dur: 1.5 }, // G5
  { midi: 77, start: 5.5, dur: 0.5 }, // F5
  { midi: 76, start: 6.0, dur: 2.0 }, // E5
  // Bar 3 (C)
  { midi: 72, start: 8.0, dur: 0.5 }, // C5
  { midi: 74, start: 8.5, dur: 0.5 }, // D5
  { midi: 76, start: 9.0, dur: 1.0 }, // E5
  { midi: 79, start: 10.0, dur: 1.0 }, // G5
  { midi: 76, start: 11.0, dur: 1.0 }, // E5
  // Bar 4 (G)
  { midi: 74, start: 12.0, dur: 1.0 }, // D5
  { midi: 71, start: 13.0, dur: 1.0 }, // B4
  { midi: 67, start: 14.0, dur: 0.5 }, // G4
  { midi: 69, start: 14.5, dur: 0.5 }, // A4
  { midi: 71, start: 15.0, dur: 1.0 }, // B4
];

/** Bass track — driving octave eighth notes, walk-up back to Am. */
export const BASS: readonly Note[] = (() => {
  const notes: Note[] = [];
  const bar = (root: number, barIdx: number): void => {
    for (let i = 0; i < 8; i++) {
      notes.push({ midi: i % 2 === 0 ? root : root + 12, start: barIdx * 4 + i * 0.5, dur: 0.42 });
    }
  };
  bar(45, 0); // A2
  bar(41, 1); // F2
  bar(48, 2); // C3
  // Bar 4 (G) with a walk-up in the last beat: G2/G3 x6, then G2 A2 B2
  for (let i = 0; i < 6; i++) {
    notes.push({ midi: i % 2 === 0 ? 43 : 55, start: 12 + i * 0.5, dur: 0.42 });
  }
  notes.push({ midi: 43, start: 15.0, dur: 0.3 }); // G2
  notes.push({ midi: 45, start: 15.33, dur: 0.3 }); // A2
  notes.push({ midi: 47, start: 15.66, dur: 0.3 }); // B2
  return notes;
})();

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
