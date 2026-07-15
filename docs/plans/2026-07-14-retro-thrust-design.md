# Retro Thrust — Design Document

Date: 2026-07-14
Status: validated (stack + music questions resolved with user; Love2D constraint removed from spec)

## Summary

Retro Thrust is a single-player, web-based (mobile-friendly) 2D physics lander game
styled after vector CRT/oscilloscope displays. The player pilots a wide, bulky ship
with two downward-facing side thrusters through 10 progressively harder maze-like
levels, landing on marked destination platforms.

## Key decisions

| Decision | Choice | Why |
|---|---|---|
| Stack | TypeScript + Vite + **TypeGPU** (WebGPU) | PRD requirement; user confirmed web build, Love2D constraint was stale |
| Physics | **planck.js** (Box2D port) | "Use proven libraries"; stable resting contacts are notoriously hard to hand-roll and the win condition depends on them |
| Audio | Web Audio API, fully synthesized | PRD: digitally synthesized SFX + internally synthesized music loop |
| Music | Original 4-bar 100 BPM two-track loop, hardcoded note data | Source MIDI file does not exist; user asked me to compose it |
| Persistence | localStorage | Unlocked levels + options |
| "CLI options" | URL query params `?reset` and `?unlockall` (plus npm script wrappers) | Web game has no CLI; documented in README |
| Deliverable | Static web build; zipped build in `/binaries` | Mac executable requirement dropped with Love2D |
| Text | Embedded stroke (Hershey-style) vector font | Everything must be vector lines, incl. menus |
| Mobile input | Touch zones (left/right half = left/right thruster) | PRD says mobile; controls section only lists keyboard/gamepad, touch is the natural addition |

## Architecture

```
src/
  main.ts              entry; boots renderer, game loop, state machine
  config/tuning.ts     ALL gameplay tuning constants (PRD requirement)
  core/                loop, state machine, input (kbd/gamepad/touch/mouse), save
  render/              TypeGPU pipelines: line pass → afterglow → bloom → CRT composite
  audio/               synth SFX engine + music sequencer (+delay/phaser)
  game/                ship, damage model, fuel, particles, levels 1–10, win/loss logic
  ui/                  screens: main menu, level select, options, credits, pause, between-level
tests/                 vitest: tuning invariants, damage model, level data validation, sequencer timing
```

### Rendering pipeline (TypeGPU/WGSL)

All content is line segments (instanced thick-line quads, additive blending) drawn into
an offscreen scene texture. Post chain:

1. **Afterglow**: persistent phosphor texture `P = max(P * decay, scene)`; decay driven by option (none→long).
2. **Bloom**: downsample + separable blur of scene+phosphor.
3. **Composite to screen**: barrel distortion UV remap, scanlines, vignette, flicker, occasional desync/glitch row offsets, subtle chromatic aberration. Each toggleable via options.

Fallback: if WebGPU is unavailable, show a styled message (TypeGPU is WebGPU-only).

### Game model

- Ship: planck dynamic body (hull box + 2 leg fixtures, wider than tall). Thrusters apply
  force at left/right hull points → asymmetric thrust yields torque. ~50% duty on both ≈ hover.
- Terrain: static chain fixtures from level polyline data; spikes flagged `deadly`.
- Damage: impact impulse above leg/hull thresholds → damage pool; side hits can damage that
  thruster (reduced thrust → cut-offs → misfires → stuck-on); hull hits can cause fuel leak.
  Escalating severity on repeat. Flashing warnings + tones.
- Win: both legs on destination platform, |v| < threshold, near-level attitude, sustained 1 s.
- Loss: damage capacity exceeded (explosion), deadly spikes, out of fuel + 5 s grace w/o win.
- Exhaust particles: point particles with gravity, collide vs terrain segments, bounce, drift/pool, fade.

### Screens/states

MainMenu → LevelSelect → Game ⇄ Pause → BetweenLevel → (next level | LevelSelect | Credits after level 10).
Options accessible from MainMenu and Pause. All menus rendered with the same vector/CRT pipeline;
mouse, keyboard, and gamepad all navigate.

## Testing & verification

- Unit: vitest on pure logic (damage model transitions, level data integrity — every level has
  start/dest platforms, dest twice ship width; music data validity; save/load).
- Integration: run in browser, play levels via scripted input where possible; manual screenshots
  of every screen + multiple gameplay moments into /screenshots.
