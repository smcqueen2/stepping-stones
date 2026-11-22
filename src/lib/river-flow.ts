import { Program, Renderer, Texture, Triangle } from 'ogl';
import { getSceneWeatherVisual } from './scene-weather';
import { getSceneCrossingVisual } from './crossing-outlook';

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
  uniform sampler2D uPainting;
  uniform sampler2D uHighWater;
  uniform sampler2D uMask;
  uniform sampler2D uSky;
  uniform sampler2D uLandscape;
  uniform sampler2D uSnowLandscape;
  uniform sampler2D uCastle;
  uniform sampler2D uTrees;
  uniform float uTime;
  uniform float uRain;
  uniform float uSnow;
  uniform float uWind;
  uniform float uGust;
  uniform float uDrift;
  uniform float uSnowCover;
  uniform float uWaterCover;
  uniform float uFlowTime;
  uniform float uSkyBrightness;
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

  // A crown has its own stiffness, response delay and branch rhythm. Gusts
  // travel through the trees, while the slower envelope creates quiet spells.
  vec2 crownWind(float crown) {
    float seed = hash(vec2(crown, 23.7));
    float phase = hash(vec2(crown, 81.3)) * 6.283185;
    float response = uTime - seed * 2.8;
    float front = noise(vec2(crown * 0.47 - response * 0.16, response * 0.065));
    float local = noise(vec2(response * 0.19 + phase, crown * 3.17 + 9.2));
    float gust = smoothstep(0.28, 0.78, front * 0.65 + local * 0.35);
    float rhythm = response * mix(0.72, 1.17, seed) + phase + local * 1.2;
    float branch = sin(rhythm) + 0.32 * sin(rhythm * 1.83 + phase);
    float compliance = mix(0.65, 1.1, hash(vec2(crown, 47.1)));
    float bend = ((gust - 0.2) * 4.2 + branch * mix(0.8, 5.2, gust)) * compliance;
    float lift = sin(rhythm * 0.79 + phase) * mix(0.18, 0.9, gust) * compliance;
    bend = (bend + uDrift * gust * 1.2) * uWind * (1.0 + 0.35 * uGust * gust);
    return vec2(bend, lift * sqrt(uWind));
  }

  vec4 paintedScene() {
    float trees = texture2D(uTrees, vUv).r;
    if (trees > 0.001) {
      vec4 castle = texture2D(uCastle, vUv);
      float foliageCoverage = trees * (1.0 - smoothstep(0.005, 0.06, castle.a));
      if (foliageCoverage < 0.001) {
        return vec4(0.0);
      }
      // Anchor the lower branches; higher crowns flex more in the breeze.
      float imageY = (1.0 - vUv.y) * 941.0;
      float crownY = mix(260.0, 177.0, smoothstep(0.51, 0.63, vUv.x));
      float height = pow(clamp((430.0 - imageY) / (430.0 - crownY), 0.0, 1.0), 1.8);
      // Uneven crown spacing and smooth joins avoid a moving curtain or seams.
      float crowns = vUv.x * 13.0 + 0.45 * noise(vec2(vUv.x * 5.0, 7.3));
      float crown = floor(crowns);
      vec2 wind = mix(crownWind(crown), crownWind(crown + 1.0),
                      smoothstep(0.2, 0.8, fract(crowns)));
      float leaves = noise(vec2(vUv.x * 66.0 - uTime * 0.31, vUv.y * 36.0 + uTime * 0.41)) - 0.5;
      wind += vec2(leaves * 0.9, leaves * 0.4) * (0.3 + smoothstep(0.0, 8.0, abs(wind.x)));

      // Avoid sampling the transparent castle cutout into a neighbouring tree.
      vec2 castleMargin = vec2(12.0 * (uWind * 1.35 + 0.3) / 1672.0, 0.0);
      float nearCastle = max(castle.a, max(texture2D(uCastle, vUv - castleMargin).a,
                                           texture2D(uCastle, vUv + castleMargin).a));
      float flex = height * (1.0 - smoothstep(0.02, 0.3, nearCastle));
      vec2 foliageUv = clamp(vUv + wind * flex / vec2(1672.0, 941.0), 0.0, 1.0);
      vec4 landscape = texture2D(uLandscape, foliageUv);
      vec4 snowyLandscape = texture2D(uSnowLandscape, foliageUv);
      // Snow rests on the same moving branches. Blend premultiplied samples
      // so transparent cutout edges do not introduce coloured fringes.
      float foliageAlpha = mix(landscape.a, snowyLandscape.a, uSnowCover);
      vec3 foliagePaint = mix(landscape.rgb * landscape.a,
                             snowyLandscape.rgb * snowyLandscape.a, uSnowCover);

      // Fill newly uncovered crown edges with nearby painted sky, not ghost leaves.
      vec4 sky = texture2D(uSky, vUv);
      vec3 skyBehindCrown = texture2D(uSky, clamp(vUv + vec2(0.0, 32.0 / 941.0), 0.0, 1.0)).rgb;
      vec3 backdrop = mix(skyBehindCrown, sky.rgb, sky.a) * uSkyBrightness;
      vec3 scene = backdrop * (1.0 - foliageAlpha) + foliagePaint;
      return vec4(scene, foliageCoverage);
    }

    vec2 masks = texture2D(uMask, vUv).rg;
    float mask = mix(masks.r, masks.g, uWaterCover);
    if (mask < 0.001) {
      return vec4(0.0);
    }

    // Sample upstream as time advances so ripples carry the painted surface to the right.
    vec2 p = vUv * vec2(13.0, 43.0) - vec2(uFlowTime * 0.85, 0.0);
    float bend = noise(p * 0.37 + vec2(0.0, uFlowTime * 0.035)) - 0.5;
    p.y += bend * 1.7;
    float current = noise(p);
    float ripple = noise(p * 2.11 + vec2(0.0, 8.3 + uFlowTime * 0.04));

    // Stretched highlights make the current readable. The finer streaks near
    // the far bank travel more slowly across the picture than in the foreground.
    float nearStreak = noise(p * vec2(1.15, 2.65) + vec2(4.1, -6.7));
    float farStreak = noise(vUv * vec2(16.0, 145.0) + vec2(9.8 - uFlowTime * 0.58, bend * 1.8));
    float streak = mix(nearStreak, farStreak, smoothstep(0.04, 0.31, vUv.y));

    vec2 displacement = vec2((current - 0.5) * 22.0 + (ripple - 0.5) * 8.0,
                             (ripple - 0.5) * 5.0 + (streak - 0.5) * 2.0)
                        / vec2(1672.0, 941.0);
    vec2 displacedUv = clamp(vUv + displacement * mask, 0.0, 1.0);
    // Never pull a stone or the bank into the moving water when sampling.
    float sourceWater = smoothstep(0.05, 0.95, texture2D(uMask, displacedUv).r);
    vec2 sampleUv = mix(vUv, displacedUv, sourceWater);
    vec3 paint = texture2D(uPainting, sampleUv).rgb;
    // Green includes the stone route; red protects exposed stones at low water.
    // Stay within the river and keep the bank and swan fixed in both variants.
    float highSourceWater = smoothstep(0.05, 0.95, texture2D(uMask, displacedUv).g);
    vec2 highUv = mix(vUv, displacedUv, highSourceWater);
    paint = mix(paint, texture2D(uHighWater, highUv).rgb, uWaterCover);
    float sheen = smoothstep(0.43, 0.79, streak) - 0.27;
    float light = sheen * 0.115 + (ripple - 0.5) * 0.042;
    paint += vec3(0.85, 0.91, 0.87) * light * mix(sourceWater, highSourceWater, uWaterCover);
    return vec4(paint, mask);
  }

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
    vec4 scene = paintedScene();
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
export async function mountRiverFlow(canvas: HTMLCanvasElement): Promise<() => void> {
  const base = `${import.meta.env.BASE_URL}images/hero/`;
  const images = await Promise.all([
    loadImage(`${base}04_river_and_stepping_stones.webp`),
    loadImage(`${base}river-mask.svg`),
    loadImage(`${base}01_sky.webp`),
    loadImage(`${base}02_landscape_background.webp`),
    loadImage(`${base}03_castle.webp`),
    loadImage(`${base}tree-mask.svg`),
  ]);
  const renderer = new Renderer({
    canvas, dpr: 1, alpha: true, depth: false, stencil: false,
    antialias: false, premultipliedAlpha: false, powerPreference: 'low-power', webgl: 1,
  });
  const gl = renderer.gl;
  if (!gl) throw new Error('WebGL is unavailable');
  gl.clearColor(0, 0, 0, 0);
  const textures = images.map(image => new Texture(gl, {
    image, generateMipmaps: false, minFilter: gl.LINEAR, magFilter: gl.LINEAR,
    wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
  }));
  const geometry = new Triangle(gl);
  const program = new Program(gl, {
    vertex, fragment, depthTest: false, depthWrite: false, cullFace: false,
    uniforms: {
      uPainting: { value: textures[0] }, uMask: { value: textures[1] },
      uHighWater: { value: textures[0] }, uWaterCover: { value: 0 }, uFlowTime: { value: 0 },
      uSky: { value: textures[2] }, uLandscape: { value: textures[3] },
      uSnowLandscape: { value: textures[3] }, uSnowCover: { value: 0 },
      uCastle: { value: textures[4] }, uTrees: { value: textures[5] },
      uTime: { value: 0 },
      uSkyBrightness: { value: 1 },
      uRain: { value: 0 }, uSnow: { value: 0 },
      uWind: { value: 1 }, uGust: { value: 0 }, uDrift: { value: 0.2 },
    },
  });
  const releaseGpu = () => {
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
  let flowTime = 0;
  let flowSpeed = 1;
  const snowLandscape = document.querySelector<HTMLImageElement>('#landscape-snow');
  const highWater = document.querySelector<HTMLImageElement>('#river-high');
  const sky = document.querySelector<HTMLImageElement>('.hero-sky');
  let snowyTexture: Texture | undefined;
  let highWaterTexture: Texture | undefined;

  function draw(now: number): void {
    frame = requestAnimationFrame(draw);
    if (lastDraw && now - lastDraw < 1000 / 30) return;
    const delta = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 0;
    elapsed += delta;
    lastDraw = now;
    program.uniforms.uTime.value = elapsed;
    // Read the interpolated CSS filter so newly revealed crown edges match the
    // sky throughout a lighting transition, without another texture or draw pass.
    const skyFilter = sky ? getComputedStyle(sky).filter : '';
    program.uniforms.uSkyBrightness.value = Number(skyFilter.match(/brightness\(([\d.]+)\)/)?.[1] ?? 1);
    const weather = getSceneWeatherVisual();
    // Reuse the decoded, on-demand DOM image instead of fetching a second copy.
    // Each additional image is uploaded only after its on-demand DOM decode.
    if (!snowyTexture && snowLandscape?.classList.contains('is-ready')) {
      snowyTexture = new Texture(gl, {
        image: snowLandscape, generateMipmaps: false, minFilter: gl.LINEAR, magFilter: gl.LINEAR,
        wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
      });
      textures.push(snowyTexture);
      program.uniforms.uSnowLandscape.value = snowyTexture;
    }
    if (!highWaterTexture && highWater?.classList.contains('is-ready')) {
      highWaterTexture = new Texture(gl, {
        image: highWater, generateMipmaps: false, minFilter: gl.LINEAR, magFilter: gl.LINEAR,
        wrapS: gl.CLAMP_TO_EDGE, wrapT: gl.CLAMP_TO_EDGE,
      });
      textures.push(highWaterTexture);
      program.uniforms.uHighWater.value = highWaterTexture;
    }
    program.uniforms.uWaterCover.value = highWaterTexture && highWater
      ? Number(getComputedStyle(highWater).opacity) : 0;
    // Match the DOM layer's reveal/fade, including a snow image arriving late.
    // Reading opacity does not change the layout or add an animation loop.
    program.uniforms.uSnowCover.value = snowyTexture && snowLandscape
      ? Number(getComputedStyle(snowLandscape).opacity) : 0;
    const ease = delta ? 1 - Math.exp(-delta * 3) : 1;
    flowSpeed += (getSceneCrossingVisual().currentSpeed - flowSpeed) * ease;
    flowTime += delta * flowSpeed;
    program.uniforms.uFlowTime.value = flowTime;
    for (const [uniform, value] of [
      ['uRain', weather.rain], ['uSnow', weather.snow], ['uWind', weather.wind],
      ['uGust', weather.gust], ['uDrift', weather.drift],
    ] as const) {
      program.uniforms[uniform].value += (value - program.uniforms[uniform].value) * ease;
    }
    // Draw the full-screen triangle directly; no 3D scene, camera or mesh code.
    program.use();
    geometry.draw({ program });
  }

  function sync(): void {
    const active = !disposed && !contextLost && visible && !document.hidden && !motion.matches;
    canvas.style.visibility = motion.matches || contextLost ? 'hidden' : '';
    canvas.dataset.waterState = active ? 'running' : 'paused';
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
  resize();

  return () => {
    disposed = true;
    sync();
    intersection.disconnect();
    size.disconnect();
    motion.removeEventListener('change', sync);
    document.removeEventListener('visibilitychange', sync);
    canvas.removeEventListener('webglcontextlost', loseContext);
    releaseGpu();
  };
}
