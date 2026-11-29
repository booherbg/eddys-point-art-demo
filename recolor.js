// A person painted in her own look (plan 2026-11-18-live-forge, Task 23): the forge draws each person once, with her mask
// (the remap code of every pixel, the forge's own rule), and the page paints that one picture in any look through a palette
// row from the forge's ramps (`park.wasm`'s `lf_wear_row`). The game does it in a shader; this is the same lookup on the CPU:
// a coded pixel takes the row's color for its code, every other pixel stays as it is (`forge::remap::resolve`). Plain ES
// module, no DOM.

/** `rgba` (a sprite's bytes) painted by `row` (64 texels of four bytes, texel `code`) through `codes` (a byte a pixel, 0 for none). */
export function paint(rgba, codes, row) {
  const out = new Uint8ClampedArray(rgba);
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    if (c > 0) out.set(row.subarray(4 * c, 4 * c + 4), 4 * i);
  }
  return out;
}

/** The most pictures kept in a look other than the first; past it the oldest go (a crowd of looks is bounded, a long visit is too). */
export const WORN_CAP = 6000;

/**
 * The page's way of making a worn picture out of pixels: an `ImageBitmap`, a promise (`createImageBitmap` is async). A bitmap is
 * drawn as a canvas is, but is not a canvas: a crowd's thousands of worn canvases made Chrome's canvas flush grow with their number
 * (b770: 305 ms a second at 2x idle, against 27 for the same crowd from bitmaps). `create` is a page's own `createImageBitmap`
 * (a test gives its own). The pixels pass as they are, so the picture is the canvas path's, byte for byte.
 */
export function bitmapMaker(create = (id) => createImageBitmap(id)) {
  return (rgba, w, h) => create(new ImageData(rgba, w, h));
}

/** The canvas way of making a worn picture (what the page did before Task 421): kept as the reference the bitmap path is tested against. */
export function canvasMaker(doc) {
  return (rgba, w, h) => {
    const c = doc.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").putImageData(new ImageData(rgba, w, h), 0, 0);
    return c;
  };
}

/**
 * A picture for this frame only: the pixels put on one shared scratch canvas (grown, never one per guest), drawn at once by the
 * caller. A new worn picture is drawn this way until its bitmap lands, so no frame draws a guest in the forge's default clothes
 * (b770: the cache's churn at its cap made about 77 such stand-in draws a second). The canvas holds one picture at a time.
 */
export function scratchPainter(doc) {
  let canvas = null, g = null;
  return (rgba, w, h) => {
    if (!canvas) { canvas = doc.createElement("canvas"); g = canvas.getContext("2d"); }
    if (canvas.width < w) canvas.width = w;
    if (canvas.height < h) canvas.height = h;
    g.putImageData(new ImageData(rgba, w, h), 0, 0);
    return canvas;
  };
}
