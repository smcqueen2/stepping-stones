import { Program, Renderer, Texture, Triangle } from 'ogl';
import { getSceneWeatherVisual } from './scene-weather';
import { createTreeWind, installTreeWindControls, treeWindShader } from './tree-wind';

const vertex = /* glsl */ `
  attribute vec2 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uLandscape;
  uniform sampler2D uSnowLandscape;
  uniform sampler2D uCastle;
  uniform sampler2D uTrees;
  uniform float uTime;
  uniform float uRain;
  uniform float uSnow;
  uniform float uWind;
  uniform float uDrift;
  uniform float uSnowCover;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 blend = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), blend.x),
               mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0)), blend.x), blend.y);
  }

  ${treeWindShader}

  float rainLayer(float scale, float speed) {
    vec2 pixel = vUv * vec2(1672.0, 941.0) * scale;
    pixel.x += pixel.y * uDrift * 0.55;
    vec2 p = pixel / vec2(45.0, 120.0) + vec2(0.0, uTime * speed);
    vec2 cell = floor(p);
    vec2 q = fract(p);
    float seed = hash(cell + 5.7);
    float x = mix(0.15, 0.85, hash(cell));
    float streak = (1.0 - smoothstep(0.01, 0.045, abs(q.x - x)))
                 * smoothstep(0.12, 0.2, q.y)
                 * (1.0 - smoothstep(0.33 + seed * 0.28, 0.42 + seed * 0.28, q.y));
    return streak * step(seed, uRain * 0.8);
  }

  float snowLayer(float scale, float speed) {
    vec2 p = vUv * vec2(1672.0, 941.0) * scale / 80.0;
    p.x -= uTime * uDrift * 0.65;
    p.x += sin(p.y * 0.7 + uTime * 0.45) * 0.2;
    p.y += uTime * speed;
    vec2 cell = floor(p);
    vec2 centre = vec2(hash(cell), hash(cell + 13.7)) * 0.6 + 0.2;
    float radius = mix(0.025, 0.075, hash(cell + 2.4));
    float flake = 1.0 - smoothstep(radius * 0.35, radius, length(fract(p) - centre));
    return flake * step(hash(cell + 7.3), uSnow * 0.85);
  }

  void main() {
    vec4 scene = paintedTrees();
    float rain = 0.0;
    float snow = 0.0;
    if (uRain > 0.001) rain = max(rainLayer(1.0, 5.4) * 0.45, rainLayer(0.71, 4.7) * 0.6);
    if (uSnow > 0.001) snow = max(snowLayer(1.0, 0.5) * 0.65, snowLayer(0.63, 0.32) * 0.9);
    float particles = max(rain, snow);
    float alpha = particles + scene.a * (1.0 - particles);
    vec3 colour = snow > rain ? vec3(0.96, 0.97, 1.0) : vec3(0.73, 0.84, 0.91);
    // Straight-alpha compositing also covers parts of the static castle/sky
    // where the animated painting itself is transparent.
    gl_FragColor = vec4((colour * particles + scene.rgb * scene.a * (1.0 - particles))
                       / max(alpha, 0.0001), alpha);
  }
`;

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/** One draw pass, capped at 30fps and 1080px wide; the painting is the fallback. */
export async function mountSceneMotion(canvas: HTMLCanvasElement): Promise<() => void> {
  const landscapeImage = document.querySelector<HTMLImageElement>('#landscape-painting');
  const castleImage = document.querySelector<HTMLImageElement>('#castle-painting');
  if (!landscapeImage || !castleImage) throw new Error('Scene artwork is unavailable');
  const [, , treeMask] = await Promise.all([
    landscapeImage.decode(),
    castleImage.decode(),
    loadImage(`${import.meta.env.BASE_URL}images/hero/tree-mask.svg`),
  ]);
  const renderer = new Renderer({
    canvas, dpr: 1, alpha: true, depth: false, stencil: false,
    antialias: false, premultipliedAlpha: false, powerPreference: 'low-power', webgl: 1,
  });
  const gl = renderer.gl;
  if (!gl) throw new Error('WebGL is unavailable');
  gl.clearColor(0, 0, 0, 0);
  const textures = [landscapeImage, castleImage, treeMask].map(image => new Texture(gl, {
    image, generateMipmaps: false, minFilter: gl.LINEAR, magFilter: gl.LINEAR,
    wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
  }));
  const [landscape, castle, trees] = textures;
  // Refresh the texture if the browser selects a different image after resizing.
  const updateLandscape = () => { landscape.needsUpdate = true; };
  const treeWind = createTreeWind(gl);
  textures.push(treeWind.texture);
  const treeControls = import.meta.env.DEV ? installTreeWindControls(canvas) : undefined;
  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex, fragment, depthTest: false, depthWrite: false, cullFace: false,
    uniforms: {
      uLandscape: { value: landscape },
      uSnowLandscape: { value: landscape }, uSnowCover: { value: 0 },
      uCastle: { value: castle }, uTrees: { value: trees },
      uCrownWind: { value: treeWind.texture },
      uTime: { value: 0 },
      uRain: { value: 0 }, uSnow: { value: 0 },
      uWind: { value: 1 }, uDrift: { value: 0.2 },
      ...treeControls?.uniforms,
    },
  });
  const releaseGpu = () => {
    treeControls?.dispose();
    geometry.remove();
    program.remove();
    textures.forEach(texture => gl.deleteTexture(texture.texture));
  };
  if (!gl.getProgramParameter(program.program, gl.LINK_STATUS)) {
    releaseGpu();
    throw new Error('Hero shader could not be compiled');
  }
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let visible = false;
  let contextLost = false;
  let disposed = false;
  let frame = 0;
  let lastDraw = 0;
  let elapsed = 0;
  let gust = 0;
  const snowLandscape = document.querySelector<HTMLImageElement>('#landscape-snow');
  let snowyTexture: Texture | undefined;

  function draw(now: number): void {
    frame = requestAnimationFrame(draw);
    if (lastDraw && now - lastDraw < 1000 / 30) return;
    const delta = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 0;
    elapsed += delta;
    lastDraw = now;
    program.uniforms.uTime.value = elapsed;
    const weather = getSceneWeatherVisual();
    // Reuse the decoded, on-demand snow image instead of fetching a second copy.
    if (!snowyTexture && snowLandscape?.classList.contains('is-ready')) {
      snowyTexture = new Texture(gl, {
        image: snowLandscape, generateMipmaps: false, minFilter: gl.LINEAR, magFilter: gl.LINEAR,
        wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
      });
      textures.push(snowyTexture);
      program.uniforms.uSnowLandscape.value = snowyTexture;
    }
    // Match the DOM layer's reveal/fade, including a snow image arriving late.
    // Reading opacity does not change the layout or add an animation loop.
    program.uniforms.uSnowCover.value = snowyTexture && snowLandscape
      ? Number(getComputedStyle(snowLandscape).opacity) : 0;
    const ease = delta ? 1 - Math.exp(-delta * 3) : 1;
    for (const [uniform, value] of [
      ['uRain', weather.rain], ['uSnow', weather.snow], ['uWind', weather.wind],
      ['uDrift', weather.drift],
    ] as const) {
      program.uniforms[uniform].value += (value - program.uniforms[uniform].value) * ease;
    }
    gust += (weather.gust - gust) * ease;
    if (!treeControls || treeControls.isAnimating()) {
      treeWind.update(delta, {
        wind: program.uniforms.uWind.value,
        gust,
        drift: program.uniforms.uDrift.value,
      });
    }
    // Draw the full-screen triangle directly; no 3D scene, camera or mesh code.
    program.use();
    geometry.draw({ program });
  }

  function sync(): void {
    const active = !disposed && !contextLost && visible && !document.hidden && !motion.matches;
    canvas.style.visibility = motion.matches || contextLost ? 'hidden' : '';
    canvas.dataset.sceneMotion = active ? 'running' : 'paused';
    treeControls?.setEnabled(!disposed && !contextLost && !motion.matches);
    if (active && !frame) {
      lastDraw = 0;
      frame = requestAnimationFrame(draw);
    } else if (!active && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function resize(): void {
    const width = Math.max(1, Math.round(Math.min(canvas.parentElement!.clientWidth, 1080)));
    renderer.setSize(width, Math.round(width * 941 / 1672));
    renderer.setViewport(canvas.width, canvas.height);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
  }

  function loseContext(): void {
    contextLost = true;
    sync();
  }

  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  const size = new ResizeObserver(resize);
  intersection.observe(canvas);
  size.observe(canvas.parentElement!);
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  canvas.addEventListener('webglcontextlost', loseContext);
  landscapeImage.addEventListener('load', updateLandscape);
  resize();

  return () => {
    disposed = true;
    sync();
    intersection.disconnect();
    size.disconnect();
    motion.removeEventListener('change', sync);
    document.removeEventListener('visibilitychange', sync);
    canvas.removeEventListener('webglcontextlost', loseContext);
    landscapeImage.removeEventListener('load', updateLandscape);
    releaseGpu();
  };
}
