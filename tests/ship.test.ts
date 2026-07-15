/**
 * Physics integration tests — run the real planck simulation headlessly.
 */
import { describe, expect, it } from 'vitest';
import { GRAVITY, THRUST_FACTOR } from '../src/config/tuning';
import { LEVELS } from '../src/game/levels';
import { ShipSim } from '../src/game/ship';
import { Vec2 } from 'planck';

const DT = 1 / 60;

function run(ship: ShipSim, seconds: number, inL: number, inR: number) {
  let result = ship.update(DT, inL, inR);
  for (let t = DT; t < seconds; t += DT) {
    result = ship.update(DT, inL, inR);
  }
  return result;
}

describe('ShipSim', () => {
  it('rests on the start platform without taking damage', () => {
    const ship = new ShipSim(LEVELS[0]);
    run(ship, 3, 0, 0);
    expect(ship.destroyed).toBe(false);
    expect(ship.damage.total).toBe(0);
    expect(ship.speed).toBeLessThan(0.2);
    expect(Math.abs(ship.position.x - LEVELS[0].start.x)).toBeLessThan(1);
  });

  it('full symmetric thrust lifts the ship (net upward acceleration)', () => {
    expect(THRUST_FACTOR * 2).toBeGreaterThan(1); // two thrusters can beat gravity
    const ship = new ShipSim(LEVELS[0]);
    run(ship, 0.5, 0, 0); // settle
    const y0 = ship.position.y;
    run(ship, 2, 1, 1);
    expect(ship.position.y).toBeGreaterThan(y0 + 3);
    expect(ship.destroyed).toBe(false);
  });

  it('asymmetric thrust rotates the ship', () => {
    const ship = new ShipSim(LEVELS[0]);
    run(ship, 0.5, 0, 0);
    run(ship, 0.8, 1, 0); // left thruster only → tips right (negative angle change? just nonzero)
    expect(Math.abs(ship.tilt)).toBeGreaterThan(0.05);
  });

  it('burning fuel drains the tank; no fuel means no thrust', () => {
    const ship = new ShipSim(LEVELS[0]);
    const f0 = ship.fuel;
    run(ship, 2, 1, 1);
    expect(ship.fuel).toBeLessThan(f0);
    ship.fuel = 0.0;
    run(ship, 0.5, 1, 1);
    expect(ship.outL).toBe(0);
    expect(ship.outR).toBe(0);
  });

  it('a high free-fall drop destroys the ship', () => {
    const ship = new ShipSim(LEVELS[0]);
    ship.body.setPosition(new Vec2(50, 45));
    ship.body.setLinearVelocity(new Vec2(0, 0));
    let destroyed = false;
    for (let t = 0; t < 6 && !destroyed; t += DT) {
      ship.update(DT, 0, 0);
      destroyed = ship.destroyed;
    }
    expect(destroyed).toBe(true);
  });

  it('a gentle hover-down onto the pad can settle toward a win', () => {
    // sanity: gravity/thrust balance allows a controlled descent
    const ship = new ShipSim(LEVELS[0]);
    // hover: both at 50% ≈ 1 g → duty slightly above holds altitude
    run(ship, 1, 0.55, 0.55);
    expect(ship.destroyed).toBe(false);
    expect(ship.speed).toBeLessThan(GRAVITY); // not plummeting
  });

  it('touching a spike strip is instant death', () => {
    const lvl = LEVELS[4]; // SPIKE GARDEN
    const ship = new ShipSim(lvl);
    ship.body.setPosition(new Vec2(30, 14)); // right above floor spikes
    let destroyed = false;
    for (let t = 0; t < 4 && !destroyed; t += DT) {
      ship.update(DT, 0, 0);
      destroyed = ship.destroyed;
    }
    expect(destroyed).toBe(true);
  });
});
