# RETRO THRUST

A retro 2D lander in the style of vector CRT/oscilloscope displays. Pilot a
bulky twin-thruster ship through 10 progressively nastier levels and set it
down gently on the marked pad. Built with **TypeScript**, **TypeGPU/WebGPU**
and **planck.js**.

![gameplay](screenshots/14-tunnel-run.png)

## Running

Requires a WebGPU-capable browser (recent Chrome, Edge, or Safari).

```sh
npm install
npm run dev        # → http://localhost:5173
npm run build      # production build in dist/
npm run preview    # serve the production build
npm test           # vitest unit + physics integration tests
```

A packaged production build is in `binaries/retro-thrust-web.zip` — unzip and
serve the folder with any static file server (e.g. `npx serve .`).

### CLI-style options

The game is a web app, so its "CLI options" are URL flags:

| Flag | Effect |
|---|---|
| `?reset` | wipe saved progress and options |
| `?unlockall` | unlock all 10 levels |
| `?test` | expose `window.__rt` deterministic-step hooks for E2E tests |

`npm run reset-progress` / `npm run unlock-all` print the same instructions.

## Controls

| Action | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Left thruster | `A` (binary) | left trigger (analog) | hold left half of screen |
| Right thruster | `L` (binary) | right trigger (analog) | hold right half of screen |
| Pause / back | `Esc` | `B` | — |
| Menu navigate | arrows + `Enter` | d-pad/stick + `A` | tap; mouse also works |

Set **CONTROLLER: BINARY** in options to make any trigger pull a full burst.

## How to play

- The only way to move — and rotate — the ship is asymmetric thrust from the
  two downward-facing side thrusters. Both at just under 50% duty hovers level.
- Land on the cyan destination pad with **both legs**, close to level, at low
  speed, and stay settled for one second.
- The velocity readout is green when safe to land, yellow when risky, red when
  any impact means instant destruction.
- Legs tolerate touchdowns up to 4 m/s; the hull is more fragile. Hard side
  knocks can damage that side's thruster (reduced thrust → cut-offs →
  misfires → stuck wide open) and spring fuel leaks. Damage is cumulative and
  the ship explodes past its capacity.
- Landing anywhere flat at low speed is allowed (and sometimes useful) —
  except the red spike strips, which kill instantly.
- Fuel is finite. When it runs out you get ~5 seconds to settle on the pad;
  otherwise the mission fails.

## Structure

```
src/
  config/tuning.ts   every gameplay constant (gravity, damage, fuel, CRT…)
  core/              main loop, input, save, screen plumbing
  render/            TypeGPU renderer: beam pass → phosphor → bloom → CRT
                     composite (barrel, scanlines, flicker, glitches);
                     vector stroke font; line batch
  audio/             synthesized SFX + hardcoded 4-bar music loop with
                     square/saw hybrid voices, phaser, delay, reverb
  game/              planck.js ship physics, damage model, particles,
                     10 level definitions, gameplay screen
  ui/                menus (main, level select, options, credits, pause,
                     between-level), vector ship art
tests/               vitest: damage model, level data, music data, stroke
                     font, save/load, headless planck flight tests
scripts/gen-midi.ts  writes media/music_loop_100bpm_4bars.mid from the
                     hardcoded composition (node scripts/gen-midi.ts)
docs/plans/          design document
```

The music loop (two tracks, 100 BPM, four 4/4 bars, Am–F–C–G) is hardcoded in
`src/audio/musicdata.ts` and synthesized in-game; the MIDI file in `media/` is
generated from the same data so the asset and the game always agree.

Progress (unlocked levels) and options persist in `localStorage`. Session
stats (attempts, time, damage) reset per session by design.

## Credits

- Game design + music: **pvl**
- Programming, art, everything else: **rest**
