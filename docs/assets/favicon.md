# Site icon

Four irregular cream slabs follow a shallow curve across the blue river. The varied sizes and spacing make the crossing readable at small tab sizes. The editable vector uses cream (`#f8f5ed`) and two shades of river blue (`#4d8190` and `#386574`). [favicon.svg](../../public/favicon.svg)

`index.html` links to the SVG, a 32px PNG fallback, a multi-resolution ICO (16/32/48px), and a 180px Apple touch icon. Paths use Vite's `%BASE_URL%` for the GitHub Pages repository subdirectory. The `v=3` query gives the revised artwork a fresh cache URL. Increment it for future artwork updates. The Apple export has an opaque river-blue background for platform masking.

Raster exports were rendered directly from the SVG with `@resvg/resvg-js` 2.6.2 in a separate local tooling directory, and the ICO was packed from the rendered sizes using Pillow. Neither tool is a frontend dependency or part of the normal build. To regenerate, render the SVG at 16, 32, 48 and 180 pixels, use the river-blue background for the Apple icon, and pack the three smaller sizes into `favicon.ico`. Preserve the SVG as the source of truth.
