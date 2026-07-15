/**
 * ship.ts — The physics world and the twin-thruster ship.
 *
 * Built on planck.js (Box2D). The ship is a dynamic body: a wide hull box
 * plus two leg fixtures. Thrust is applied at the hull sides, so asymmetric
 * throttle produces torque — the only way to rotate the ship.
 */

import { Box, Chain, Circle, Vec2, World, type Body, type Contact, type Fixture } from 'planck';
import {
  CUTOFF_DURATION,
  CUTOFF_INTERVAL,
  FUEL_BURN_PER_THRUSTER,
  FUEL_LEAK_RATES,
  GRAVITY,
  GRIND_DAMAGE_PER_S,
  MISFIRE_DURATION,
  MISFIRE_INTERVAL,
  PHYSICS_DT,
  PHYSICS_POS_ITERS,
  PHYSICS_VEL_ITERS,
  SHIP_ANGULAR_DAMPING,
  SHIP_DENSITY,
  SHIP_FRICTION,
  SHIP_HALF_H,
  SHIP_HALF_W,
  SHIP_LEG_DROP,
  SHIP_LEG_SPREAD,
  SHIP_LINEAR_DAMPING,
  SHIP_RESTITUTION,
  THRUST_FACTOR,
  THRUST_RAMP_DOWN,
  THRUST_RAMP_UP,
  THRUST_X_OFFSET,
  WIN_MAX_ANG_VEL,
  WIN_MAX_SPEED,
  WIN_MAX_TILT,
  WIN_SETTLE_TIME,
  PLATFORM_RAISE,
} from '../config/tuning';
import { applyGrind, applyImpact, freshDamage, ThrusterTier, type DamageState, type ImpactEvent } from './damagemodel';
import { levelFuel, platformOutline, type LevelDef } from './levels';

interface FixtureTag {
  kind: 'hull' | 'legL' | 'legR' | 'terrain' | 'deadly' | 'start' | 'dest';
}

/** Random in [a, b). */
const rand = (r: [number, number]): number => r[0] + Math.random() * (r[1] - r[0]);

/** Per-thruster malfunction simulation (cut-offs, misfires, stuck-on). */
class ThrusterSim {
  tier = ThrusterTier.OK;
  /** smoothed output 0..1 */
  output = 0;
  private cutoffAt = rand(CUTOFF_INTERVAL);
  private cutoffFor = 0;
  private misfireAt = rand(MISFIRE_INTERVAL);
  private misfireFor = 0;

  /** Commanded → effective throttle after damage effects. */
  effective(command: number, dt: number): number {
    let t = command;
    if (this.tier >= ThrusterTier.REDUCED) t *= 0.55;
    if (this.tier >= ThrusterTier.CUTOFFS) {
      if (this.cutoffFor > 0) {
        this.cutoffFor -= dt;
        t = 0;
      } else {
        this.cutoffAt -= dt;
        if (this.cutoffAt <= 0) {
          this.cutoffFor = rand(CUTOFF_DURATION) * (this.tier >= ThrusterTier.MISFIRE ? 1.4 : 1);
          this.cutoffAt = rand(CUTOFF_INTERVAL) * (this.tier >= ThrusterTier.MISFIRE ? 0.7 : 1);
        }
      }
    }
    if (this.tier >= ThrusterTier.MISFIRE) {
      if (this.misfireFor > 0) {
        this.misfireFor -= dt;
        t = Math.max(t, 0.9);
      } else {
        this.misfireAt -= dt;
        if (this.misfireAt <= 0) {
          this.misfireFor = rand(MISFIRE_DURATION);
          this.misfireAt = rand(MISFIRE_INTERVAL);
        }
      }
    }
    if (this.tier >= ThrusterTier.STUCK_ON) t = 1;

    // throttle response (gives thrust a burst-y attack)
    const ramp = t > this.output ? THRUST_RAMP_UP : THRUST_RAMP_DOWN;
    this.output += (t - this.output) * Math.min(1, ramp * dt);
    return this.output;
  }
}

export interface ShipFrameResult {
  events: ImpactEvent[];
  won: boolean;
  /** true while both legs rest on the destination platform */
  settling: boolean;
}

export class ShipSim {
  readonly world: World;
  readonly body: Body;
  readonly damage: DamageState = freshDamage();
  readonly thrusterL = new ThrusterSim();
  readonly thrusterR = new ThrusterSim();

  fuel: number;
  readonly fuelMax: number;

  /** rendered throttles (post-damage), for exhaust/audio */
  outL = 0;
  outR = 0;

  private settleTimer = 0;
  private won = false;
  private legLOnDest = 0; // contact ref-counts
  private legROnDest = 0;
  private hullContacts = 0;
  private pendingEvents: ImpactEvent[] = [];
  private accumulator = 0;
  private readonly thrustForce: number;

  // per-physics-step impact accumulation (see post-solve handler)
  private stepImpulse = 0;
  private stepHitHull = false;
  private stepSide: -1 | 0 | 1 = 0;

  constructor(level: LevelDef) {
    this.fuelMax = levelFuel(level);
    this.fuel = this.fuelMax;

    this.world = new World({ gravity: new Vec2(0, -GRAVITY) });

    // --- static geometry ---
    const addChain = (pts: ReadonlyArray<readonly [number, number]>, tag: FixtureTag): void => {
      if (pts.length < 2) return;
      const ground = this.world.createBody();
      ground.createFixture({
        shape: new Chain(pts.map(([x, y]) => new Vec2(x, y)), false),
        friction: 0.75,
        userData: tag,
      });
    };
    for (const poly of level.terrain) addChain(poly, { kind: 'terrain' });
    for (const poly of level.deadly) addChain(poly, { kind: 'deadly' });
    addChain(platformOutline(level.start), { kind: 'start' });
    addChain(platformOutline(level.dest), { kind: 'dest' });

    // --- ship ---
    const spawnY = level.start.y + PLATFORM_RAISE + SHIP_LEG_DROP + 0.35;
    this.body = this.world.createBody({
      type: 'dynamic',
      position: new Vec2(level.start.x, spawnY),
      angularDamping: SHIP_ANGULAR_DAMPING,
      linearDamping: SHIP_LINEAR_DAMPING,
      bullet: true,
    });
    this.body.createFixture({
      shape: new Box(SHIP_HALF_W, SHIP_HALF_H),
      density: SHIP_DENSITY,
      friction: SHIP_FRICTION,
      restitution: SHIP_RESTITUTION,
      userData: { kind: 'hull' } satisfies FixtureTag,
    });
    const leg = (side: -1 | 1): void => {
      this.body.createFixture({
        shape: new Circle(new Vec2(side * SHIP_LEG_SPREAD, -SHIP_LEG_DROP), 0.28),
        density: 0.35,
        friction: 1.1,
        restitution: 0.02,
        userData: { kind: side < 0 ? 'legL' : 'legR' } satisfies FixtureTag,
      });
    };
    leg(-1);
    leg(1);

    this.thrustForce = this.body.getMass() * GRAVITY * THRUST_FACTOR;

    // --- collision handling ---
    this.world.on('begin-contact', (c) => this.onContactChange(c, +1));
    this.world.on('end-contact', (c) => this.onContactChange(c, -1));
    // Impulses are accumulated across all contacts within one physics step
    // (a flat two-leg touchdown splits the stop across two contacts — judged
    // individually they'd understate how hard the ship actually hit).
    this.world.on('post-solve', (contact, impulse) => {
      const shipFix = this.shipFixtureOf(contact);
      if (!shipFix || this.damage.destroyed || this.won) return;
      const tag = shipFix.getUserData() as FixtureTag;
      let total = 0;
      for (const ni of impulse.normalImpulses) total += ni;
      this.stepImpulse += total;
      if (tag.kind === 'hull') {
        this.stepHitHull = true;
        const wm = contact.getWorldManifold(null);
        if (wm && wm.points.length > 0) {
          const local = this.body.getLocalPoint(wm.points[0]);
          this.stepSide = local.x < -0.5 ? -1 : local.x > 0.5 ? 1 : 0;
        }
      }
    });
  }

  private shipFixtureOf(contact: Contact): Fixture | null {
    const a = contact.getFixtureA();
    const b = contact.getFixtureB();
    if (a.getBody() === this.body) return a;
    if (b.getBody() === this.body) return b;
    return null;
  }

  private otherFixtureOf(contact: Contact): Fixture | null {
    const a = contact.getFixtureA();
    const b = contact.getFixtureB();
    if (a.getBody() === this.body) return b;
    if (b.getBody() === this.body) return a;
    return null;
  }

  private onContactChange(contact: Contact, delta: 1 | -1): void {
    const shipFix = this.shipFixtureOf(contact);
    const other = this.otherFixtureOf(contact);
    if (!shipFix || !other) return;
    const shipTag = shipFix.getUserData() as FixtureTag;
    const otherTag = other.getUserData() as FixtureTag;

    if (otherTag.kind === 'deadly' && delta > 0 && !this.won) {
      if (!this.damage.destroyed) {
        this.damage.destroyed = true;
        this.damage.total = 100;
        this.pendingEvents.push({ kind: 'destroyed', reason: 'SPIKE STRIKE' });
      }
      return;
    }
    if (otherTag.kind === 'dest') {
      if (shipTag.kind === 'legL') this.legLOnDest += delta;
      if (shipTag.kind === 'legR') this.legROnDest += delta;
    }
    if (shipTag.kind === 'hull') this.hullContacts += delta;
  }

  private syncThrusterTiers(): void {
    // escalate sims to match the damage state (never de-escalate)
    if (this.damage.thrusterL > this.thrusterL.tier) this.thrusterL.tier = this.damage.thrusterL;
    if (this.damage.thrusterR > this.thrusterR.tier) this.thrusterR.tier = this.damage.thrusterR;
  }

  get destroyed(): boolean {
    return this.damage.destroyed;
  }

  get position(): Vec2 {
    return this.body.getPosition();
  }

  get velocity(): Vec2 {
    return this.body.getLinearVelocity();
  }

  get speed(): number {
    return this.velocity.length();
  }

  get angle(): number {
    return this.body.getAngle();
  }

  /** Normalized tilt in [-π, π]. */
  get tilt(): number {
    let a = this.angle % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  get bothLegsOnDest(): boolean {
    return this.legLOnDest > 0 && this.legROnDest > 0;
  }

  /** 0..1 progress toward the 1 s settle-to-win requirement. */
  get settleProgress(): number {
    return Math.min(1, this.settleTimer / WIN_SETTLE_TIME);
  }

  /**
   * Advance the simulation. `inL`/`inR` are commanded throttles 0..1.
   * Uses a fixed physics timestep with an accumulator.
   */
  update(dt: number, inL: number, inR: number): ShipFrameResult {
    const events: ImpactEvent[] = [];
    this.accumulator = Math.min(this.accumulator + dt, 0.25);

    while (this.accumulator >= PHYSICS_DT) {
      this.accumulator -= PHYSICS_DT;
      const h = PHYSICS_DT;

      if (!this.destroyed && !this.won) {
        // effective throttle after malfunctions; no fuel → no thrust
        const hasFuel = this.fuel > 0;
        this.outL = this.thrusterL.effective(hasFuel ? inL : 0, h);
        this.outR = this.thrusterR.effective(hasFuel ? inR : 0, h);
        if (!hasFuel) {
          this.outL = 0;
          this.outR = 0;
        }

        // thrust along the ship's up vector, applied at each side
        const a = this.angle;
        const up = new Vec2(-Math.sin(a), Math.cos(a));
        const apply = (out: number, xOff: number): void => {
          if (out <= 0.001) return;
          const p = this.body.getWorldPoint(new Vec2(xOff, -SHIP_HALF_H));
          this.body.applyForce(new Vec2(up.x * this.thrustForce * out, up.y * this.thrustForce * out), p, true);
        };
        apply(this.outL, -THRUST_X_OFFSET);
        apply(this.outR, THRUST_X_OFFSET);

        // fuel burn + leaks
        this.fuel -= (this.outL + this.outR) * FUEL_BURN_PER_THRUSTER * h;
        this.fuel -= FUEL_LEAK_RATES[this.damage.leakLevel] * h;
        this.fuel = Math.max(0, this.fuel);

        // grinding into walls/ceiling while thrusting is destructive
        if (this.hullContacts > 0) {
          const press = (this.outL + this.outR) * 0.5;
          if (press > 0.15) {
            events.push(...applyGrind(this.damage, GRIND_DAMAGE_PER_S * press * h));
          }
        }
      } else {
        this.outL = 0;
        this.outR = 0;
      }

      this.stepImpulse = 0;
      this.stepHitHull = false;
      this.stepSide = 0;
      this.world.step(h, PHYSICS_VEL_ITERS, PHYSICS_POS_ITERS);

      // resolve the accumulated impact for this step (Δv ≈ impact speed)
      if (!this.destroyed && !this.won) {
        const speed = this.stepImpulse / this.body.getMass();
        if (speed >= 0.6) {
          const part = this.stepHitHull ? 'hull' : 'leg';
          const evts = applyImpact(this.damage, part, speed, this.stepSide);
          this.syncThrusterTiers();
          this.pendingEvents.push(...evts);
          if (evts.length === 0 && speed > 1.2) {
            this.pendingEvents.push({ kind: 'impact', amount: 0 }); // audible bump
          }
        }
      }
    }

    events.push(...this.pendingEvents);
    this.pendingEvents = [];

    // --- win detection: both legs down on dest, settled & level for 1 s ---
    let settling = false;
    if (!this.destroyed && !this.won) {
      const still =
        this.bothLegsOnDest &&
        this.speed < WIN_MAX_SPEED &&
        Math.abs(this.body.getAngularVelocity()) < WIN_MAX_ANG_VEL &&
        Math.abs(this.tilt) < WIN_MAX_TILT;
      if (still) {
        this.settleTimer += dt;
        settling = true;
        if (this.settleTimer >= WIN_SETTLE_TIME) this.won = true;
      } else {
        this.settleTimer = 0;
      }
    }

    return { events, won: this.won, settling };
  }
}
