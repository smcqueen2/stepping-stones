import { getSceneCrossingVisual } from './crossing-outlook';
import { makeCurrentTrails } from './river-current-trails';
import { bankSlope, riverBank as farBank, riverWidth as width } from './river-currents';

type RiverMode = 'flow-map' | 'simulated' | 'still';

const currentStrengths = {
  auto: { speed: null, contrast: 1 },
  gentle: { speed: 0.52, contrast: 0.53 },
  moderate: { speed: 1.10, contrast: 1 },
  strong: { speed: 1.85, contrast: 1.48 },
} as const;
type CurrentStrength = keyof typeof currentStrengths;

// Coordinates follow the original painting, independent of the viewport crop.
const height = 941;
const riverTop = 576;
const riverHeight = height - riverTop;

function buffer(w: number, h: number, read = false) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d', { willReadFrequently: read });
  if (!context) throw new Error('Canvas 2D is unavailable');
  return { canvas, context };
}

function makeRiverMasks(image: HTMLImageElement) {
  const w = width / 2;
  const h = Math.ceil(riverHeight / 2);
  const { context } = buffer(w, h, true);
  context.drawImage(image, 0, riverTop, width, riverHeight, 0, 0, w, h);
  const { data } = context.getImageData(0, 0, w, h);
  const masks = [0, 1].map(channel => {
    const { canvas, context } = buffer(w, h);
    const alpha = context.createImageData(w, h);
    // The red channel protects exposed stones. Green covers the same river
    // with the stones submerged. Both channels exclude the bank and swan.
    for (let pixel = 0; pixel < data.length; pixel += 4) alpha.data[pixel + 3] = data[pixel + channel];
    context.putImageData(alpha, 0, 0);
    return canvas;
  });
  const blend = buffer(w, h);
  let previous = -1;

  return (coverage: number) => {
    const level = Math.round(coverage * 32) / 32;
    if (level === 0) return masks[0];
    if (level === 1) return masks[1];
    if (level !== previous) {
      const ctx = blend.context;
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = 1 - level;
      ctx.drawImage(masks[0], 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = level;
      ctx.drawImage(masks[1], 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      previous = level;
    }
    return blend.canvas;
  };
}

function makeTextureLayers(context: CanvasRenderingContext2D, painting: HTMLImageElement) {
  const stripHeight = 128;
  const tileWidth = 720;
  const scaleX = painting.naturalWidth / width;
  const scaleY = painting.naturalHeight / height;
  // Water-only areas of the existing illustration. Mirror the ends of each
  // strip and feather the sides so layers can move without visible seams.
  const patterns = [112, 354, 83].map((x, index) => {
    const { canvas, context: tile } = buffer(tileWidth, stripHeight, true);
    const y = 645 + 8 * index;
    const cropWidth = 415 + 28 * index;
    tile.drawImage(painting, x * scaleX, y * scaleY, cropWidth * scaleX, 92 * scaleY, 0, 0, tileWidth / 2, stripHeight);
    tile.save();
    tile.translate(tileWidth, 0);
    tile.scale(-1, 1);
    tile.drawImage(painting, x * scaleX, y * scaleY, cropWidth * scaleX, 92 * scaleY, 0, 0, tileWidth / 2, stripHeight);
    tile.restore();

    // Keep the river's painted colours in place and carry its surface detail
    // downstream. Neutral grey leaves the underlying paint unchanged.
    const image = tile.getImageData(0, 0, tileWidth, stripHeight);
    const pixels = image.data;
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const luminance = (54 * pixels[i] + 183 * pixels[i + 1] + 19 * pixels[i + 2]) / 256;
      pixels[i] = luminance;
      total += pixels[i];
    }
    const average = total * 4 / pixels.length;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 128 + (pixels[i] - average) * 2.8;
    }
    tile.putImageData(image, 0, 0);

    const feather = tile.createLinearGradient(0, 0, 0, stripHeight);
    feather.addColorStop(0, 'transparent');
    feather.addColorStop(0.39, 'black');
    feather.addColorStop(0.61, 'black');
    feather.addColorStop(1, 'transparent');
    tile.globalCompositeOperation = 'destination-in';
    tile.fillStyle = feather;
    tile.fillRect(0, 0, tileWidth, stripHeight);
    const pattern = context.createPattern(canvas, 'repeat-x');
    if (!pattern) throw new Error('Could not create the water texture');
    return pattern;
  });

  const depths = [17, 42, 78, 123, 185, 257, 337];
  const layers = depths.map((depth, index) => ({
    pattern: patterns[index % patterns.length],
    y: farBank + depth,
    length: 0.53 + depth / 660,
    breadth: 0.32 + depth / 250,
    speed: 38 + depth * 0.36,
    phase: 131 * index + 30,
  }));

  return (time: number, opacity: number) => {
    context.save();
    context.globalAlpha = opacity;
    context.transform(1, bankSlope, 0, 1, 0, 0);
    for (const layer of layers) {
      const offset = (layer.phase + time * layer.speed / layer.length) % tileWidth;
      context.save();
      context.translate(offset * layer.length, layer.y - stripHeight * layer.breadth / 2);
      context.scale(layer.length, layer.breadth);
      context.fillStyle = layer.pattern;
      context.fillRect(-offset, 0, width / layer.length, stripHeight);
      context.restore();
    }
    context.restore();
  };
}

/** Composite each river mode over the same painting and water-level masks. */
export async function mountRiverPreview(canvas: HTMLCanvasElement, controls: HTMLElement | null, status: HTMLElement | null) {
  const context = canvas.getContext('2d');
  const painting = document.querySelector<HTMLImageElement>('#river-painting');
  const highWater = document.querySelector<HTMLImageElement>('#river-high');
  if (!context || !canvas.parentElement || !painting) throw new Error('Cannot start the river preview');
  const scene = canvas.parentElement;
  const mask = new Image();
  mask.src = `${import.meta.env.BASE_URL}images/hero/river-mask.svg`;
  await Promise.all([painting.decode(), mask.decode()]);
  const selectMask = makeRiverMasks(mask);
  let drawTexture = makeTextureLayers(context, painting);
  let textureSource = painting.currentSrc;
  function updateTexture(): void {
    if (painting!.currentSrc === textureSource) return;
    drawTexture = makeTextureLayers(context!, painting!);
    textureSource = painting!.currentSrc;
  }
  const modes = Array.from(controls?.querySelectorAll<HTMLButtonElement>('button[data-river-mode]') ?? []);
  const strengths = Array.from(controls?.querySelectorAll<HTMLButtonElement>('button[data-river-strength]') ?? []);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let selected: RiverMode = 'flow-map';
  let strength: CurrentStrength = 'auto';
  let visible = false;
  let frame = 0;
  let lastDraw = 0;
  let time = 0;
  let speed = 1;
  let contrast = 1;
  let drawFlowMap: ReturnType<typeof makeCurrentTrails> | undefined;
  let drawSimulated: ReturnType<typeof makeCurrentTrails> | undefined;

  function drawWater(image: HTMLImageElement): void {
    const top = image.naturalHeight * riverTop / height;
    context!.drawImage(image, 0, top, image.naturalWidth, image.naturalHeight - top, 0, riverTop, width, riverHeight);
  }

  function draw(now: number): void {
    frame = requestAnimationFrame(draw);
    if (lastDraw && now - lastDraw < 1000 / 30) return;
    const delta = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 0;
    lastDraw = now;
    const preset = currentStrengths[strength];
    const ease = 1 - Math.exp(-delta * 4);
    speed += ((preset.speed ?? getSceneCrossingVisual().currentSpeed) - speed) * ease;
    contrast += (preset.contrast - contrast) * ease;
    const flowDelta = delta * speed;
    time += flowDelta;
    const coverage = highWater?.classList.contains('is-ready') ? Number(getComputedStyle(highWater).opacity) : 0;
    const ctx = context!;
    ctx.clearRect(0, riverTop, width, riverHeight);
    drawWater(painting!);
    if (coverage > 0 && highWater) {
      ctx.globalAlpha = coverage;
      drawWater(highWater);
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'soft-light';
    drawTexture(time, 0.43 * contrast);
    ctx.globalCompositeOperation = 'source-over';
    const drawCurrent = selected === 'simulated'
      ? (drawSimulated ??= makeCurrentTrails(ctx, true))
      : (drawFlowMap ??= makeCurrentTrails(ctx, false));
    drawCurrent(flowDelta, coverage, contrast);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(selectMask(coverage), 0, riverTop, width, riverHeight);
    ctx.globalCompositeOperation = 'source-over';
  }

  function sync(): void {
    const animated = selected !== 'still' && !motion.matches;
    const active = animated && visible && !document.hidden;
    canvas.style.visibility = animated ? '' : 'hidden';
    canvas.dataset.riverMode = selected;
    canvas.dataset.waterState = active ? 'running' : animated ? 'paused' : 'still';
    if (status) {
      status.hidden = !motion.matches;
      status.textContent = motion.matches ? 'River animation is paused by your reduced-motion setting.' : '';
    }
    if (active && !frame) {
      lastDraw = 0;
      frame = requestAnimationFrame(draw);
    } else if (!active && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function resize(): void {
    const w = Math.max(1, Math.round(Math.min(scene.clientWidth, 1000)));
    const h = Math.max(1, Math.round(w * height / width));
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    context!.setTransform(w / width, 0, 0, h / height, 0, 0);
  }

  function choose(event: Event): void {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement)) return;
    if (modes.includes(button)) {
      selected = button.dataset.riverMode as RiverMode;
      modes.forEach(mode => mode.setAttribute('aria-pressed', String(mode === button)));
      sync();
    } else if (strengths.includes(button)) {
      strength = button.dataset.riverStrength as CurrentStrength;
      strengths.forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
    }
  }

  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  const size = new ResizeObserver(resize);
  intersection.observe(canvas);
  size.observe(scene);
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  [...modes, ...strengths].forEach(button => { button.disabled = false; });
  controls?.addEventListener('click', choose);
  painting.addEventListener('load', updateTexture);
  resize();
  sync();

  return () => {
    cancelAnimationFrame(frame);
    intersection.disconnect();
    size.disconnect();
    motion.removeEventListener('change', sync);
    document.removeEventListener('visibilitychange', sync);
    controls?.removeEventListener('click', choose);
    painting.removeEventListener('load', updateTexture);
    canvas.style.visibility = 'hidden';
  };
}
