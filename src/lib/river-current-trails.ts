import { bankSlope, createPaintedCurrent, createSimulatedCurrent, riverBank, riverWidth, wakeOrigins } from './river-currents';

type Tracer = { x: number; depth: number; age: number; lifetime: number; scale: number; opacity: number };

/** Watercolour marks follow the velocity field, including its turns near each stone. */
export function makeCurrentTrails(context: CanvasRenderingContext2D, simulated: boolean) {
  const current = simulated ? createSimulatedCurrent() : createPaintedCurrent();
  const velocity = new Float32Array(2);
  const upstreamVelocity = new Float32Array(2);
  let seed = simulated ? 18121 : 6397;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const tracers: Tracer[] = Array.from({ length: simulated ? 226 : 106 }, () => ({
    x: random() * riverWidth, depth: 10 + random() * 344, age: 1 + random() * 3, lifetime: 6 + random() * 5,
    scale: 0.45 + random() * 0.85, opacity: 0.38 + random() * 0.52,
  }));

  function respawn(tracer: Tracer, index: number, coverage: number): void {
    const swell = index % 3 === 0 && coverage < 0.72 && simulated;
    const stone = wakeOrigins[index % wakeOrigins.length];
    tracer.x = swell ? stone.x + stone.radiusX * 0.68 + random() * 29 : -40 + random() * (riverWidth + 35);
    tracer.depth = swell ? stone.depth + (random() - 0.5) * (stone.radiusY * 3 + 19) : 8 + random() * 348;
    tracer.age = 0;
    tracer.lifetime = swell ? 2.3 + random() * 1.6 : 5 + random() * 6;
  }

  return (delta: number, coverage: number, contrast: number) => {
    current.advance(delta, coverage);
    context.save();
    context.lineCap = 'round';
    for (let index = 0; index < tracers.length; index++) {
      const tracer = tracers[index];
      tracer.age += delta;
      if (tracer.age > tracer.lifetime || tracer.x > riverWidth + 32 || tracer.x < -66 || tracer.depth < 1 || tracer.depth > 377) {
        respawn(tracer, index, coverage);
      }
      current.sample(tracer.x, tracer.depth, velocity);
      tracer.x += velocity[0] * delta;
      tracer.depth += velocity[1] * delta;
      const perspective = 0.33 + tracer.depth / 365;
      const length = tracer.scale * perspective * (simulated ? 0.3 : 0.62);
      const endX = tracer.x - velocity[0] * length * 0.53;
      const endDepth = tracer.depth - velocity[1] * length * 0.53;
      current.sample(endX, endDepth, upstreamVelocity);
      const tailX = endX - upstreamVelocity[0] * length * 0.47;
      const tailDepth = endDepth - upstreamVelocity[1] * length * 0.47;
      const fade = Math.min(1, tracer.age * 1.8, (tracer.lifetime - tracer.age) * 1.4);
      const movement = Math.min(1, Math.hypot(velocity[0], velocity[1]) / 36);
      const alpha = Math.min(1, tracer.opacity * fade * movement * contrast);
      const thickness = perspective * tracer.scale * (simulated ? 2.2 : 5.6);

      context.beginPath();
      context.moveTo(tailX, riverBank + tailX * bankSlope + tailDepth);
      context.quadraticCurveTo(endX, riverBank + endX * bankSlope + endDepth,
        tracer.x, riverBank + tracer.x * bankSlope + tracer.depth);
      context.strokeStyle = simulated ? '#526e77' : '#526e6d';
      context.globalAlpha = alpha * (simulated ? 0.37 : 0.22);
      context.lineWidth = thickness * (simulated ? 1.8 : 3.25);
      context.stroke();
      context.strokeStyle = simulated ? '#e9eeee' : '#edf0dd';
      context.globalAlpha = alpha * (simulated ? 0.87 : 0.59);
      context.lineWidth = thickness;
      context.stroke();
    }
    context.restore();
  };
}
