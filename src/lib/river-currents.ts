export const riverWidth = 1672;
export const riverBank = 598;
export const bankSlope = 0.037;

// Ellipses traced over the stone tops in the original illustration. The
// existing pixel mask still decides exactly where moving paint is visible.
const stones = [
  [302, 926, 32, 15], [419, 908, 39, 16], [541, 873, 44, 18],
  [632, 846, 36, 18], [715, 824, 38, 17], [802, 805, 35, 14],
  [889, 786, 37, 14], [971, 768, 32, 12], [1047, 746, 33, 13],
  [1108, 728, 30, 11], [1170, 711, 28, 10], [1236, 691, 26, 9],
  [1300, 681, 24, 8], [1366, 669, 21, 8], [1424, 658, 20, 7],
].map(([x, y, radiusX, radiusY]) => ({ x, depth: y - riverBank - x * bankSlope, radiusX, radiusY }));

export const wakeOrigins = stones.slice(2, 13);

const spacing = 12;
const inlet = -72;
const columns = 153;
const rows = 33;
const cells = columns * rows;
const stepRate = 100;
const toPixels = spacing * stepRate;

export type RiverCurrent = {
  advance(seconds: number, coverage: number): void;
  sample(x: number, depth: number, result: Float32Array): void;
};

function gridVelocity() {
  const horizontal = new Float32Array(cells);
  const vertical = new Float32Array(cells);
  const sample = (x: number, depth: number, result: Float32Array) => {
    const column = Math.max(0, Math.min(columns - 1.001, (x - inlet) / spacing));
    const row = Math.max(0, Math.min(rows - 1.001, depth / spacing));
    const left = Math.floor(column);
    const top = Math.floor(row);
    const tx = column - left;
    const ty = row - top;
    const index = top * columns + left;
    const interpolate = (field: Float32Array) => {
      const near = field[index] + (field[index + 1] - field[index]) * tx;
      const far = field[index + columns] + (field[index + columns + 1] - field[index + columns]) * tx;
      return near + (far - near) * ty;
    };
    result[0] = interpolate(horizontal);
    result[1] = interpolate(vertical);
  };
  return { horizontal, vertical, sample };
}

function exposedStoneSize(coverage: number): number {
  // Steps avoid rebuilding a field for each frame of the artwork's fade.
  const level = Math.round(coverage * 6) / 6;
  return level >= 5 / 6 ? 0 : Math.sqrt(1 - level);
}

export function createPaintedCurrent(): RiverCurrent {
  const { horizontal, vertical, sample } = gridVelocity();
  let previous = -1;

  return {
    sample,
    advance(_seconds, coverage) {
      const size = exposedStoneSize(coverage);
      if (size === previous) return;
      previous = size;
      for (let index = 0; index < cells; index++) {
        const x = inlet + (index % columns) * spacing;
        const depth = Math.floor(index / columns) * spacing;
        // Broad, staggered streams with weaker and narrower flow at the far bank.
        const bank = Math.min(1, depth / 65);
        const channel = 0.83 + 0.23 * Math.sin(depth / 35 + 0.95 * Math.sin(x / 420));
        const forward = (23 + Math.min(140, depth * 0.49)) * channel;
        let u = forward;
        let v = bank * (11 * Math.sin(x / 173 + depth / 59) + 8 * Math.sin(x / 347 - depth / 29));
        for (const stone of stones) {
          const dx = x - stone.x;
          const dy = depth - stone.depth;
          if (Math.abs(dx) > 105 || Math.abs(dy) > 55) continue;
          const along = dx / (stone.radiusX + 9);
          const across = dy / (stone.radiusY + 9);
          const distance = Math.max(size * size, along * along + across * across);
          if (distance === 0) continue;
          const influence = size * size * forward * 0.46 / (distance * distance);
          u -= influence * (along * along - across * across);
          v -= influence * 1.4 * along * across;
        }
        horizontal[index] = Math.max(16, Math.min(forward * 1.5, u));
        vertical[index] = bank * Math.max(-57, Math.min(57, v));
      }
    },
  };
}

// D2Q9 lattice with single-relaxation-time collisions and bounce-back walls.
// See Daniel V. Schroeder's Lattice-Boltzmann Fluid Dynamics notes.
const dx = [0, 1, -1, 0, 0, 1, -1, 1, -1];
const dy = [0, 0, 0, 1, -1, 1, -1, -1, 1];
const opposite = [0, 2, 1, 4, 3, 6, 5, 8, 7];
const weights = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];

function equilibrium(direction: number, u: number, v: number, density: number): number {
  const dot = dx[direction] * u + dy[direction] * v;
  return weights[direction] * density * (1 + 3 * dot + 4.5 * dot * dot - 1.5 * (u * u + v * v));
}

export function createSimulatedCurrent(): RiverCurrent {
  const { horizontal, vertical, sample } = gridVelocity();
  const solid = new Uint8Array(cells);
  const destinations = new Int32Array(cells * 9);
  let populations = new Float32Array(cells * 9);
  let next = new Float32Array(cells * 9);
  const inletSpeed = Float32Array.from({ length: rows }, (_, row) => 0.032 + 0.108 * Math.sin(Math.PI * row / (rows - 1)));
  let previous = -1;
  let elapsed = 0;

  function reset(size: number): void {
    for (let index = 0; index < cells; index++) {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x = inlet + column * spacing;
      const depth = row * spacing;
      solid[index] = Number(row === 0 || row === rows - 1 || size > 0 && stones.some(stone => {
        const along = (x - stone.x) / (stone.radiusX * size);
        const across = (depth - stone.depth) / Math.max(spacing * 0.56, stone.radiusY * size);
        return along * along + across * across <= 1;
      }));
      const u = solid[index] ? 0 : inletSpeed[row];
      horizontal[index] = u * toPixels;
      vertical[index] = 0;
      for (let d = 0; d < 9; d++) populations[index * 9 + d] = equilibrium(d, u, 0, 1);
    }

    for (let index = 0; index < cells; index++) {
      if (solid[index]) continue;
      const column = index % columns;
      for (let d = 0; d < 9; d++) {
        const neighbour = index + dx[d] + columns * dy[d];
        const outside = column + dx[d] < 0 || column + dx[d] >= columns;
        destinations[index * 9 + d] = outside ? -1 : solid[neighbour] ? index * 9 + opposite[d] : neighbour * 9 + d;
      }
    }
  }

  function step(): void {
    for (let index = columns; index < cells - columns; index++) {
      if (solid[index]) continue;
      const offset = index * 9;
      let density = 0;
      let u = 0;
      let v = 0;
      for (let d = 0; d < 9; d++) {
        const amount = populations[offset + d];
        density += amount;
        u += amount * dx[d];
        v += amount * dy[d];
      }
      u /= density;
      v /= density;
      horizontal[index] = u * toPixels;
      vertical[index] = v * toPixels;
      for (let d = 0; d < 9; d++) {
        const target = destinations[offset + d];
        if (target < 0) continue;
        const amount = populations[offset + d];
        next[target] = amount + 1.71 * (equilibrium(d, u, v, density) - amount);
      }
    }

    // The inlet supplies a current beyond the left edge. Copy interior
    // populations to the outlet so disturbances can leave the right edge.
    for (let row = 1; row < rows - 1; row++) {
      const first = row * columns * 9;
      const last = first + (columns - 1) * 9;
      for (let d = 0; d < 9; d++) {
        next[first + d] = equilibrium(d, inletSpeed[row], 0, 1);
        next[last + d] = next[last - 9 + d];
      }
    }
    const swap = populations;
    populations = next;
    next = swap;
  }

  return {
    sample,
    advance(seconds, coverage) {
      const size = exposedStoneSize(coverage);
      if (size !== previous) {
        previous = size;
        reset(size);
        for (let i = 0; i < 16; i++) step();
      }
      elapsed = Math.min(elapsed + seconds * stepRate, 8);
      while (elapsed >= 1) {
        step();
        elapsed--;
      }
    },
  };
}
