import { Texture, type OGLRenderingContext } from 'ogl';
import type { WeatherVisual } from './scene-weather';

const WIDTH = 256;
const IMAGE_WIDTH = 1672;
const BEND_UNITS = 6;

// Crown centre, top and anchor in painting pixels, followed by exposure
// and spring frequency. Distant crowns are shorter and stiffer on screen.
const CROWNS = [
  [0, 284, 355, 0.44, 3.8],
  [118, 263, 376, 0.72, 3.1],
  [266, 259, 356, 0.39, 3.9],
  [411, 237, 400, 0.78, 2.9],
  [551, 251, 394, 0.53, 3.6],
  [659, 252, 385, 0.63, 4.1],
  [773, 226, 380, 0.83, 3.0],
  [861, 238, 361, 0.56, 3.7],
  [1046, 170, 323, 0.51, 3.0],
  [1150, 219, 433, 1.06, 2.4],
  [1220, 162, 301, 0.52, 3.4],
  [1340, 215, 407, 0.76, 2.7],
  [1458, 186, 397, 0.82, 3.1],
  [1542, 208, 387, 0.68, 3.5],
  [1650, 180, 405, 0.94, 2.8],
  [IMAGE_WIDTH, 193, 405, 0.9, 2.9],
] as const;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n));
const smooth = (t: number) => t * t * (3 - 2 * t);

function noise(value: number): number {
  const cell = Math.floor(value);
  const hash = (n: number) => {
    const x = Math.sin(n * 127.1 + 18.3) * 43758.5453;
    return x - Math.floor(x);
  };
  return mix(hash(cell), hash(cell + 1), smooth(value - cell));
}

export function createTreeWind(gl: OGLRenderingContext) {
  const data = new Uint8Array(WIDTH * 4);
  const bend = new Float32Array(CROWNS.length);
  const velocity = new Float32Array(CROWNS.length);
  const pulses = new Float32Array(CROWNS.length);
  const texture = new Texture(gl, { image: data, width: WIDTH, height: 1, generateMipmaps: false, flipY: false });
  let time = 0;

  // Sample the irregular crown spacing once. The GPU interpolates between texels.
  let crown = 0;
  const columns = Array.from({ length: WIDTH }, (_, column) => {
    const x = (column + 0.5) * IMAGE_WIDTH / WIDTH;
    while (x > CROWNS[crown + 1][0]) crown++;
    const [leftX, leftTop, leftAnchor] = CROWNS[crown];
    const [rightX, rightTop, rightAnchor] = CROWNS[crown + 1];
    const t = smooth((x - leftX) / (rightX - leftX));
    const offset = column * 4;
    data[offset] = 128;
    data[offset + 1] = Math.round(mix(leftTop, rightTop, t) / 2);
    data[offset + 2] = Math.round(mix(leftAnchor, rightAnchor, t) / 2);
    return { crown, t, offset };
  });

  return {
    texture,
    update(delta: number, weather: Pick<WeatherVisual, 'wind' | 'gust' | 'drift'>) {
      time += delta;
      const direction = weather.drift / Math.hypot(weather.drift, 0.34);
      CROWNS.forEach(([x, , , exposure, rate], i) => {
        const frontTime = time * 0.58 - direction * x / 380;
        const front = noise(frontTime) * 0.8 + noise(time * 1.24 + i * 1.7) * 0.2;
        const pulse = smooth(clamp((front - 0.23) / 0.58));
        pulses[i] = pulse;
        if (!delta) return;
        const local = noise(time * 0.87 + i * 2.3) - 0.5;
        const load = direction * (0.8 + pulse * (8.8 + 3.2 * weather.gust)) + local * 3.5;
        const target = clamp(load * exposure * weather.wind, -18, 18);
        // Exact underdamped spring step for a constant load over this frame.
        // Each crown has inertia and keeps moving briefly as the gust recedes.
        const decay = rate * 0.62;
        const frequency = rate * Math.sqrt(1 - 0.62 ** 2);
        const cos = Math.cos(frequency * delta);
        const sin = Math.sin(frequency * delta);
        const attenuation = Math.exp(-decay * delta);
        const offset = bend[i] - target;
        const phase = (velocity[i] + decay * offset) / frequency;
        const displacement = offset * cos + phase * sin;
        bend[i] = target + displacement * attenuation;
        velocity[i] = (frequency * (phase * cos - offset * sin) - decay * displacement) * attenuation;
      });
      for (const { crown, t, offset } of columns) {
        data[offset] = 128 + Math.round(clamp(mix(bend[crown], bend[crown + 1], t) * BEND_UNITS, -128, 127));
        data[offset + 3] = Math.round(mix(pulses[crown], pulses[crown + 1], t) * 255);
      }
      texture.needsUpdate = true;
    },
  };
}

export function installTreeWindControls(canvas: HTMLCanvasElement) {
  const controls = document.getElementById('scene-trees');
  const buttons = Array.from(controls?.querySelectorAll<HTMLButtonElement>('button[data-tree-mode]') ?? []);
  const uBranchSway = { value: true };
  const uLeafFlutter = { value: true };

  function select(mode: string): void {
    uBranchSway.value = mode === 'combined' || mode === 'branches';
    uLeafFlutter.value = mode === 'combined' || mode === 'leaves';
    canvas.dataset.treeMode = mode;
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.treeMode === mode)));
  }

  function click(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-tree-mode]');
    if (button?.dataset.treeMode && controls?.contains(button)) select(button.dataset.treeMode);
  }

  function setEnabled(enabled: boolean): void {
    buttons.forEach(button => { button.disabled = !enabled; });
  }

  controls?.addEventListener('click', click);
  select('combined');
  return {
    uniforms: { uBranchSway, uLeafFlutter },
    isAnimating: () => uBranchSway.value || uLeafFlutter.value,
    setEnabled,
    dispose() {
      setEnabled(false);
      controls?.removeEventListener('click', click);
      delete canvas.dataset.treeMode;
    },
  };
}

export const treeWindShader = /* glsl */ `
  ${import.meta.env.DEV
    ? 'uniform bool uBranchSway; uniform bool uLeafFlutter;'
    : 'const bool uBranchSway = true; const bool uLeafFlutter = true;'}
  uniform sampler2D uCrownWind;

  vec4 crownPaint(vec2 uv) {
    vec4 landscape = texture2D(uLandscape, uv);
    vec4 paint = vec4(landscape.rgb * landscape.a, landscape.a);
    if (uSnowCover > 0.001) {
      vec4 snow = texture2D(uSnowLandscape, uv);
      float alpha = snow.a * uSnowCover;
      paint = vec4(snow.rgb * alpha, alpha) + paint * (1.0 - alpha);
    }
    return paint;
  }

  vec4 paintedTrees() {
    if (!uBranchSway && !uLeafFlutter) return vec4(0.0);
    float mask = texture2D(uTrees, vUv).r;
    if (mask < 0.001) return vec4(0.0);

    vec2 size = vec2(1672.0, 941.0);
    vec2 pixel = vec2(vUv.x, 1.0 - vUv.y) * size;
    vec4 crown = texture2D(uCrownWind, vec2(vUv.x, 0.5));
    float height = clamp((crown.b * 510.0 - pixel.y) / max(1.0, (crown.b - crown.g) * 510.0), 0.0, 1.0);
    if (height < 0.01) return vec4(0.0);
    float castle = texture2D(uCastle, vUv).a;
    if (castle > 0.06) return vec4(0.0);

    vec2 shift = vec2(0.0);
    if (uBranchSway) {
      float bend = (crown.r * 255.0 - 128.0) / ${BEND_UNITS.toFixed(1)};
      // Curvature increases toward the crown; lean also lowers the tips.
      shift = vec2(bend, -0.14 * abs(bend)) * height * height;
    }
    float turn = 0.0;
    if (uLeafFlutter) {
      vec2 detail = pixel - shift * vec2(1.0, -1.0);
      float phase = noise(detail / 26.0) * 6.283185;
      float edge = noise(detail / 12.0 + 31.4) * 6.283185;
      float flutter = sin(uTime * 3.3 + phase);
      float tips = sin(uTime * 5.1 + edge);
      float amount = height * (0.35 + crown.a * 0.65) * uWind;
      shift += vec2(flutter * 1.55 + tips * 0.6, tips * 0.82) * amount;
      turn = (flutter * 0.018 + tips * 0.012) * amount * (1.0 - 0.6 * uSnowCover);
    }

    // Fade the motion close to masonry. Keep the original cutout in front
    // of the leaves, including when a gust crosses the castle edge.
    vec2 margin = vec2(22.0 / size.x, 0.0);
    float nearCastle = max(texture2D(uCastle, vUv - margin).a, texture2D(uCastle, vUv + margin).a);
    float edgeFlex = 1.0 - smoothstep(0.02, 0.3, nearCastle);
    vec2 foliageUv = clamp(vUv - shift * edgeFlex / size, 0.0, 1.0);

    // The sky and ruins have matching cutouts in this painting. Blend the
    // moving paint inside their shared edges so those seams stay registered.
    vec4 original = crownPaint(vUv);
    vec4 moved = crownPaint(foliageUv);
    float interior = smoothstep(0.82, 0.99, min(original.a, moved.a));
    vec3 colour = moved.rgb * (1.0 + turn * edgeFlex) / max(moved.a, 0.0001);
    return vec4(colour, mask * interior * (1.0 - smoothstep(0.005, 0.06, castle)));
  }
`;
