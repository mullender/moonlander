/**
 * gen-midi.ts — Writes media/music_loop_100bpm_4bars.mid from the hardcoded
 * loop in src/audio/musicdata.ts, so the repository asset and the in-game
 * synthesized music are provably the same composition.
 *
 * Run: node scripts/gen-midi.ts
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASS, MELODY, MUSIC_BPM, type Note } from '../src/audio/musicdata.ts';

const TPQ = 480; // ticks per quarter note

function vlq(value: number): number[] {
  const bytes = [value & 0x7f];
  let v = value >> 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function trackChunk(events: number[]): number[] {
  const withEnd = [...events, ...vlq(0), 0xff, 0x2f, 0x00];
  const len = withEnd.length;
  return [
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff,
    ...withEnd,
  ];
}

function noteTrack(notes: readonly Note[], channel: number, velocity: number): number[] {
  // build absolute-time on/off events, then convert to delta times
  const evts: { tick: number; on: boolean; midi: number }[] = [];
  for (const n of notes) {
    evts.push({ tick: Math.round(n.start * TPQ), on: true, midi: n.midi });
    evts.push({ tick: Math.round((n.start + n.dur) * TPQ), on: false, midi: n.midi });
  }
  evts.sort((a, b) => a.tick - b.tick || Number(a.on) - Number(b.on));
  const bytes: number[] = [];
  let prev = 0;
  for (const e of evts) {
    bytes.push(...vlq(e.tick - prev));
    prev = e.tick;
    bytes.push((e.on ? 0x90 : 0x80) | channel, e.midi, e.on ? velocity : 0);
  }
  return trackChunk(bytes);
}

const usPerBeat = Math.round(60_000_000 / MUSIC_BPM);
const tempoTrack = trackChunk([
  ...vlq(0), 0xff, 0x51, 0x03,
  (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff,
  ...vlq(0), 0xff, 0x58, 0x04, 4, 2, 24, 8, // 4/4 time signature
]);

const header = [
  0x4d, 0x54, 0x68, 0x64, // MThd
  0, 0, 0, 6, // header length
  0, 1, // format 1
  0, 3, // three tracks (tempo + melody + bass)
  (TPQ >> 8) & 0xff, TPQ & 0xff,
];

const file = new Uint8Array([
  ...header,
  ...tempoTrack,
  ...noteTrack(MELODY, 0, 92),
  ...noteTrack(BASS, 1, 84),
]);

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'media', 'music_loop_100bpm_4bars.mid');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, file);
console.log(`Wrote ${out} (${file.length} bytes, ${MELODY.length + BASS.length} notes)`);
