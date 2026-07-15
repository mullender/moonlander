import { describe, expect, it } from 'vitest';
import {
  DAMAGE_CAPACITY,
  HULL_SAFE_IMPACT,
  INSTANT_KILL_IMPACT,
  LEG_SAFE_IMPACT,
} from '../src/config/tuning';
import {
  applyGrind,
  applyImpact,
  freshDamage,
  impactDamage,
  ThrusterTier,
} from '../src/game/damagemodel';

const always = (): number => 0; // rng that always triggers chance-based effects
const never = (): number => 0.999;

describe('impactDamage', () => {
  it('legs take no damage below the safe threshold', () => {
    expect(impactDamage('leg', LEG_SAFE_IMPACT)).toBe(0);
    expect(impactDamage('leg', LEG_SAFE_IMPACT - 0.5)).toBe(0);
  });

  it('hull threshold is lower than the leg threshold', () => {
    expect(HULL_SAFE_IMPACT).toBeLessThan(LEG_SAFE_IMPACT);
    expect(impactDamage('hull', LEG_SAFE_IMPACT)).toBeGreaterThan(0);
  });

  it('damage grows with impact speed', () => {
    expect(impactDamage('hull', 5)).toBeGreaterThan(impactDamage('hull', 3));
  });

  it('an instant-kill-speed hull impact is near or beyond capacity', () => {
    expect(impactDamage('hull', INSTANT_KILL_IMPACT)).toBeGreaterThan(DAMAGE_CAPACITY * 0.85);
  });
});

describe('applyImpact', () => {
  it('destroys the ship outright at instant-kill speed', () => {
    const st = freshDamage();
    const events = applyImpact(st, 'leg', INSTANT_KILL_IMPACT, 0, never);
    expect(st.destroyed).toBe(true);
    expect(events.some((e) => e.kind === 'destroyed')).toBe(true);
  });

  it('accumulates damage and destroys at capacity', () => {
    const st = freshDamage();
    for (let i = 0; i < 20 && !st.destroyed; i++) {
      applyImpact(st, 'hull', 4, 0, never);
    }
    expect(st.destroyed).toBe(true);
  });

  it('side hull impacts escalate that thruster tier by one per hit', () => {
    const st = freshDamage();
    // gentle-but-damaging side knocks (hard hits would breach the hull first)
    const speed = HULL_SAFE_IMPACT + 0.8;
    applyImpact(st, 'hull', speed, -1, always);
    expect(st.thrusterL).toBe(ThrusterTier.REDUCED);
    expect(st.thrusterR).toBe(ThrusterTier.OK);
    applyImpact(st, 'hull', speed, -1, always);
    expect(st.thrusterL).toBe(ThrusterTier.CUTOFFS);
    applyImpact(st, 'hull', speed, -1, always);
    expect(st.thrusterL).toBe(ThrusterTier.MISFIRE);
    applyImpact(st, 'hull', speed, -1, always);
    expect(st.thrusterL).toBe(ThrusterTier.STUCK_ON);
    // does not escalate past STUCK_ON, and the ship survived the taps
    applyImpact(st, 'hull', speed, -1, always);
    expect(st.thrusterL).toBe(ThrusterTier.STUCK_ON);
    expect(st.destroyed).toBe(false);
  });

  it('leg impacts never damage thrusters or cause leaks', () => {
    const st = freshDamage();
    const events = applyImpact(st, 'leg', 5, -1, always);
    expect(st.thrusterL).toBe(ThrusterTier.OK);
    expect(st.leakLevel).toBe(0);
    expect(events.every((e) => e.kind === 'impact')).toBe(true);
  });

  it('hull impacts can spring and worsen fuel leaks up to level 3', () => {
    const st = freshDamage();
    applyImpact(st, 'hull', 3, 0, always);
    expect(st.leakLevel).toBe(1);
    applyImpact(st, 'hull', 3, 0, always);
    applyImpact(st, 'hull', 3, 0, always);
    applyImpact(st, 'hull', 3, 0, always);
    expect(st.leakLevel).toBe(3);
  });

  it('gentle touches cause no events', () => {
    const st = freshDamage();
    expect(applyImpact(st, 'leg', 1, 0, always)).toHaveLength(0);
    expect(st.total).toBe(0);
  });
});

describe('applyGrind', () => {
  it('accumulates and eventually destroys', () => {
    const st = freshDamage();
    for (let i = 0; i < 99; i++) applyGrind(st, 1);
    expect(st.destroyed).toBe(false);
    const events = applyGrind(st, 2);
    expect(st.destroyed).toBe(true);
    expect(events[0]?.kind).toBe('destroyed');
  });
});
