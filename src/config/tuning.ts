/**
 * tuning.ts — Single source of truth for ALL gameplay tuning constants.
 *
 * World units are meters (planck.js/Box2D scale). The visible playfield is a
 * fixed single screen of WORLD_W x WORLD_H units; levels are authored in that
 * coordinate space with (0,0) at the bottom-left, +y up.
 */

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------
export const WORLD_W = 100; // playfield width in world units
export const WORLD_H = 62.5; // playfield height (16:10)
export const GRAVITY = 4.5; // m/s^2, shared by all levels (arcade-gentle)
export const PHYSICS_DT = 1 / 120; // fixed physics timestep (s)
export const PHYSICS_VEL_ITERS = 8;
export const PHYSICS_POS_ITERS = 3;

// ---------------------------------------------------------------------------
// Ship geometry (wider than tall, two side-mounted downward thrusters)
// ---------------------------------------------------------------------------
export const SHIP_HALF_W = 2.0; // hull half-width
export const SHIP_HALF_H = 0.85; // hull half-height
export const SHIP_LEG_SPREAD = 1.55; // leg foot x offset from center
export const SHIP_LEG_DROP = 1.7; // leg foot y below hull center
export const SHIP_DENSITY = 1.0;
export const SHIP_FRICTION = 0.55;
export const SHIP_RESTITUTION = 0.08;
export const SHIP_ANGULAR_DAMPING = 1.4; // arcade: ship steadies itself faster
export const SHIP_LINEAR_DAMPING = 0.02;

// ---------------------------------------------------------------------------
// Thrusters
// ---------------------------------------------------------------------------
/**
 * Each thruster at full throttle produces mass * GRAVITY * THRUST_FACTOR of
 * force. At 1.15 a ~43% duty cycle on both thrusters hovers the ship level
 * (close to the "±50%" design point) with extra headroom for arcade-style
 * recoveries from botched approaches.
 */
export const THRUST_FACTOR = 1.15;
export const THRUST_X_OFFSET = 1.55; // where thrust is applied (lever arm)
export const THRUST_RAMP_UP = 18; // throttle response, 1/s (snappy but not instant)
export const THRUST_RAMP_DOWN = 26;
export const TRIGGER_DEADZONE = 0.06; // gamepad trigger deadzone

// ---------------------------------------------------------------------------
// Fuel
// ---------------------------------------------------------------------------
export const FUEL_CAPACITY = 100;
export const FUEL_BURN_PER_THRUSTER = 3.0; // units/s at full throttle
export const FUEL_LOW_FRACTION = 0.25; // flashing FUEL LOW below this
export const FUEL_OUT_GRACE = 5.0; // seconds to settle after fuel runs out
export const FUEL_LEAK_RATES = [0, 2.2, 4.5, 8.0]; // units/s by leak severity

// ---------------------------------------------------------------------------
// Velocity display / landing thresholds
// ---------------------------------------------------------------------------
export const VEL_SAFE = 4.0; // green below this — legs land safely
export const VEL_WARN = 10.0; // yellow below, red at/above (red = instant kill)
export const LEG_SAFE_IMPACT = 4.0; // m/s: legs take no damage below this
export const HULL_SAFE_IMPACT = 2.2; // m/s: hull takes no damage below this

// ---------------------------------------------------------------------------
// Damage model
// ---------------------------------------------------------------------------
export const DAMAGE_CAPACITY = 100; // total damage before the ship explodes
export const LEG_DAMAGE_COEF = 7; // damage per m/s above LEG_SAFE_IMPACT
export const HULL_DAMAGE_COEF = 11; // damage per m/s above HULL_SAFE_IMPACT
/** Instant kill at/above this impact speed regardless of remaining capacity
 * (≈ a drop from ~2 ship heights under gravity). */
export const INSTANT_KILL_IMPACT = 10.0;
/** Sustained pressing/grinding into walls or ceiling: damage per second,
 * scaled by how hard the ship is being pushed into the surface. */
export const GRIND_DAMAGE_PER_S = 26;
export const GRIND_KILL_SECONDS = 3.0; // continuous grinding kills in ~3 s
export const HULL_LOW_FRACTION = 0.3; // DANGER: HULL INTEGRITY LOW below this

/** Chance that a damaging side impact damages that side's thruster. */
export const THRUSTER_DAMAGE_CHANCE = 0.65;
/** Chance that a damaging hull impact springs/worsens a fuel leak. */
export const FUEL_LEAK_CHANCE = 0.4;
/** Thruster damage tiers (escalate on repeat damage):
 *  1 REDUCED   — max thrust scaled by THRUSTER_REDUCED_FACTOR
 *  2 CUTOFFS   — intermittent dropouts
 *  3 MISFIRE   — uncontrolled random firing
 *  4 STUCK_ON  — continuous full burn (guaranteed crash) */
export const THRUSTER_REDUCED_FACTOR = 0.55;
export const CUTOFF_INTERVAL: [number, number] = [0.5, 1.6]; // s between dropouts
export const CUTOFF_DURATION: [number, number] = [0.15, 0.45]; // s dropout length
export const MISFIRE_INTERVAL: [number, number] = [0.6, 1.8];
export const MISFIRE_DURATION: [number, number] = [0.2, 0.6];

// ---------------------------------------------------------------------------
// Win condition
// ---------------------------------------------------------------------------
export const WIN_SETTLE_TIME = 1.0; // s below thresholds, both legs down
export const WIN_MAX_SPEED = 0.5; // m/s
export const WIN_MAX_ANG_VEL = 0.3; // rad/s
export const WIN_MAX_TILT = 0.18; // rad (~10 deg) — must be near-level

// ---------------------------------------------------------------------------
// Platforms
// ---------------------------------------------------------------------------
export const PLATFORM_WIDTH = SHIP_HALF_W * 4; // twice the ship width
export const PLATFORM_RAISE = 0.9; // platforms are slightly raised

// ---------------------------------------------------------------------------
// Exhaust / particles
// ---------------------------------------------------------------------------
export const EXHAUST_RATE = 120; // particles/s per thruster at full throttle
export const EXHAUST_SPEED = 26; // initial particle speed
export const EXHAUST_SPREAD = 0.22; // radians of cone spread
export const EXHAUST_LIFE: [number, number] = [0.5, 1.3]; // s
export const EXHAUST_BOUNCE = 0.35; // restitution vs terrain
export const EXHAUST_SURFACE_FRICTION = 2.2; // 1/s tangential damping when pooling
export const EXHAUST_DRAG = 0.55; // 1/s air drag
export const PARTICLE_CAP = 2600;
export const EXPLOSION_PARTICLES = 220;
export const EXPLOSION_DEBRIS = 26;

// ---------------------------------------------------------------------------
// Display / CRT effect defaults (options can change some of these)
// ---------------------------------------------------------------------------
export const AFTERGLOW_LEVELS = [0.0, 0.72, 0.88, 0.95] as const; // none/short/medium/long decay
export const AFTERGLOW_DEFAULT = 2; // medium
export const CRT_BARREL = 0.09; // barrel distortion strength
export const CRT_SCANLINE_STRENGTH = 0.22;
export const CRT_FLICKER_STRENGTH = 0.035;
export const CRT_GLITCH_CHANCE = 0.006; // per frame chance of a desync glitch
export const CRT_VIGNETTE = 0.32;
export const BLOOM_STRENGTH = 0.85;
export const RENDER_MAX_WIDTH = 1720; // internal render resolution cap

// ---------------------------------------------------------------------------
// Audio defaults
// ---------------------------------------------------------------------------
export const SFX_DEFAULT_VOLUME = 0.8;
export const MUSIC_DEFAULT_VOLUME = 0.55;
export const MUSIC_BPM = 100;
export const MUSIC_BARS = 4;
