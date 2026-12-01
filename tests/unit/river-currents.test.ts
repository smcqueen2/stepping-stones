import { createPaintedCurrent, createSimulatedCurrent, wakeOrigins } from '../../src/lib/river-currents';

const stone = wakeOrigins[4];

it('guides the painted current downstream and around exposed stones', () => {
  const field = createPaintedCurrent();
  const velocity = new Float32Array(2);
  field.advance(0, 0);
  field.sample(50, 20, velocity);
  const bankSpeed = velocity[0];
  field.sample(50, 180, velocity);
  expect(velocity[0]).toBeGreaterThan(bankSpeed);
  field.sample(stone.x - 40, stone.depth + 16, velocity);
  const deflected = velocity[1];
  field.advance(0, 1);
  field.sample(stone.x - 40, stone.depth + 16, velocity);
  expect(Math.abs(deflected - velocity[1])).toBeGreaterThan(10);
});

it('maintains a finite downstream current and removes the obstacle at high water', () => {
  const field = createSimulatedCurrent();
  const velocity = new Float32Array(2);
  for (let frame = 0; frame < 120; frame++) field.advance(0.04, 0);
  field.sample(100, 150, velocity);
  expect(velocity[0]).toBeGreaterThan(30);
  field.sample(stone.x, stone.depth, velocity);
  expect(Math.hypot(...velocity)).toBeLessThan(5);
  field.sample(stone.x - 40, stone.depth + 26, velocity);
  expect(Math.abs(velocity[1])).toBeGreaterThan(20);

  for (let frame = 0; frame < 120; frame++) field.advance(0.04, 1);
  field.sample(stone.x, stone.depth, velocity);
  expect(velocity[0]).toBeGreaterThan(30);
  for (let x = 0; x <= 1672; x += 24) {
    for (let depth = 0; depth <= 384; depth += 24) {
      field.sample(x, depth, velocity);
      expect(Math.hypot(...velocity)).toBeLessThan(350);
    }
  }
});
