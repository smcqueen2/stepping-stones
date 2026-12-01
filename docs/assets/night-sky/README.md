# Watercolour night sky

Created 6 November 2026. The 1 December 2026 revision removed the crescent from the scene and made the star twinkle more visible.

## Archived moon artwork

- Generator: built-in `image_gen` tool, transparent output. This artwork is AI generated.
- Master: [moon-watercolour-master.png](moon-watercolour-master.png), 1254 × 1254 RGBA with real transparency, retained unchanged.
- The former app asset was a 256 × 256 WebP with alpha. It was resized with Lanczos and exported at quality 92.
- Artwork is decorative; its crescent does not represent the current lunar phase or position.

## Exact generation prompt

> Use case: illustration-story. Asset type: a small transparent decorative moon illustration for a Welsh castle watercolour website night sky. Primary request: one beautiful hand-painted watercolour waxing crescent moon, isolated in the centre of a genuinely transparent square canvas. Shape: elegant gently irregular crescent with the illuminated outer arc on the right and two tips opening left, about three quarters of the canvas height; no separate planet or additional objects. Style: traditional delicate watercolour and gouache on cold-pressed paper, visible granular washes, feathered pigment edges, a little mottled pale grey-lavender in the warm ivory body, quiet muted golden light, natural asymmetry rather than a perfect vector shape. Gentle translucent pale halo close to the crescent only; preserve clear transparent negative space and transparent crescent interior. Designed to be legible at about 50 to 70 CSS pixels while matching a soft green-and-blue castle landscape painting. No stars, no sky background, no paper rectangle, no border, no words, no logo or watermark, no face, no photorealistic craters, no hard digital outline, no neon glow, no lens flare. This is decorative artwork, not an astronomical depiction of the current lunar phase.

## Star styling and scene integration

Eighteen CSS stars use soft pigment-like centres, uneven small rays and restrained haloes. Each star has its own size, duration and starting phase. A distinct peak and a softer second swell make the twinkle visible across smooth 7.3–13.6 second cycles.

The stars sit behind the painted castle and landscape silhouettes. They follow the seasonal night fade and whole-scene grade. Cloud and fog washes soften them.

Twinkle pauses in daylight, outside the scene viewport, in hidden tabs and on other page views. Reduced motion keeps static stars and disables the existing appearance transitions. The same artwork works without WebGL. No library, shader texture/pass or animation-frame loop was added for this feature.
