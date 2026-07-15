/**
 * damagemodel.ts — Pure, deterministic-with-injected-RNG damage rules.
 *
 * Kept free of physics/DOM dependencies so the whole model is unit-testable.
 * See tuning.ts for every threshold used here.
 */

import {
  DAMAGE_CAPACITY,
  FUEL_LEAK_CHANCE,
  HULL_DAMAGE_COEF,
  HULL_SAFE_IMPACT,
  INSTANT_KILL_IMPACT,
  LEG_DAMAGE_COEF,
  LEG_SAFE_IMPACT,
  THRUSTER_DAMAGE_CHANCE,
} from '../config/tuning';

/** Thruster damage tiers, escalating. */
export enum ThrusterTier {
  OK = 0,
  REDUCED = 1, // reduced max thrust
  CUTOFFS = 2, // intermittent cut-offs
  MISFIRE = 3, // uncontrolled firing
  STUCK_ON = 4, // continuous full burn — you're going down
}

export const THRUSTER_TIER_LABEL: Record<ThrusterTier, string> = {
  [ThrusterTier.OK]: '',
  [ThrusterTier.REDUCED]: 'THRUST REDUCED',
  [ThrusterTier.CUTOFFS]: 'CUT-OFFS',
  [ThrusterTier.MISFIRE]: 'MISFIRING',
  [ThrusterTier.STUCK_ON]: 'STUCK OPEN',
};

export interface DamageState {
  /** accumulated damage, ship explodes at DAMAGE_CAPACITY */
  total: number;
  /** 0 = none … 3 = severe (see FUEL_LEAK_RATES) */
  leakLevel: number;
  thrusterL: ThrusterTier;
  thrusterR: ThrusterTier;
  destroyed: boolean;
}

export interface ImpactEvent {
  kind: 'impact' | 'thruster-damage' | 'fuel-leak' | 'destroyed';
  side?: 'L' | 'R';
  amount?: number;
  tier?: ThrusterTier;
  leakLevel?: number;
  reason?: string;
}

export function freshDamage(): DamageState {
  return {
    total: 0,
    leakLevel: 0,
    thrusterL: ThrusterTier.OK,
    thrusterR: ThrusterTier.OK,
    destroyed: false,
  };
}

/** Damage points for a single impact of `speed` m/s on the given part. */
export function impactDamage(part: 'leg' | 'hull', speed: number): number {
  if (part === 'leg') {
    return speed <= LEG_SAFE_IMPACT ? 0 : (speed - LEG_SAFE_IMPACT) * LEG_DAMAGE_COEF;
  }
  return speed <= HULL_SAFE_IMPACT ? 0 : (speed - HULL_SAFE_IMPACT) * HULL_DAMAGE_COEF;
}

/**
 * Apply one collision to the damage state (mutates `st`), returning the
 * events that occurred so the game layer can show warnings / play sounds.
 *
 * @param side -1 impact on left half, +1 right half, 0 center/unknown
 * @param rng  injectable randomness (Math.random in game, seeded in tests)
 */
export function applyImpact(
  st: DamageState,
  part: 'leg' | 'hull',
  speed: number,
  side: -1 | 0 | 1,
  rng: () => number = Math.random,
): ImpactEvent[] {
  if (st.destroyed) return [];
  const events: ImpactEvent[] = [];

  if (speed >= INSTANT_KILL_IMPACT) {
    st.total = DAMAGE_CAPACITY;
    st.destroyed = true;
    return [{ kind: 'destroyed', reason: 'CATASTROPHIC IMPACT' }];
  }

  const dmg = impactDamage(part, speed);
  if (dmg <= 0) return events;

  st.total += dmg;
  events.push({ kind: 'impact', amount: dmg });

  if (st.total >= DAMAGE_CAPACITY) {
    st.destroyed = true;
    events.push({ kind: 'destroyed', reason: 'HULL BREACH' });
    return events;
  }

  // side impacts can damage that side's thruster (escalates on repeat)
  if (part === 'hull' && side !== 0 && rng() < THRUSTER_DAMAGE_CHANCE) {
    const key = side < 0 ? 'thrusterL' : 'thrusterR';
    if (st[key] < ThrusterTier.STUCK_ON) {
      st[key] = (st[key] + 1) as ThrusterTier;
      events.push({ kind: 'thruster-damage', side: side < 0 ? 'L' : 'R', tier: st[key] });
    }
  }

  // hull impacts can spring (or worsen) a fuel leak
  if (part === 'hull' && rng() < FUEL_LEAK_CHANCE) {
    if (st.leakLevel < 3) {
      st.leakLevel += 1;
      events.push({ kind: 'fuel-leak', leakLevel: st.leakLevel });
    }
  }

  return events;
}

/** Continuous grinding damage (pressing into walls/ceiling). */
export function applyGrind(st: DamageState, amount: number): ImpactEvent[] {
  if (st.destroyed || amount <= 0) return [];
  st.total += amount;
  if (st.total >= DAMAGE_CAPACITY) {
    st.destroyed = true;
    return [{ kind: 'destroyed', reason: 'STRUCTURAL FAILURE' }];
  }
  return [];
}
