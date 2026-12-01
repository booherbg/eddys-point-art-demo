// The page's sprites (Study 115, plan 2026-11-18-live-forge, Task 2, ruling 4): the memory cache (an ImageBitmap by
// name) and the sketch that holds a sprite's place until it is drawn. Only 2D-context calls, so the node tests give it a
// recording context.
//
// The sketch is pencil: the sprite's footprint diamond and its box, in the ink tone, dashed and slowly marching, so it
// reads as "being drawn" and not as "missing". When the picture lands (and a sketch was showing) it fills in top to
// bottom in `FILL_SECONDS`. Rejected: hiding the tile, a spinner, a grey box, a low-resolution first pass.

import { paint, WORN_CAP } from "./recolor.js";
import { grade } from "./grade.js";
import { spriteKey, MAX_STEP, lookOf } from "./detail.js";

const STYLES = ["classic", "soft", "toybox"];
const lookKey = lookOf;
const keyMemo = new Map();
/**
 * The cache's key for `name` in `style` at `density`: built once and handed out again (b770: a fresh string a sprite a frame, hundreds a
 * frame, was about 100 ms a second at 2x; a kept string also keeps its hash, so each map lookup skips hashing it).
 */
export const cacheKey = (style, name, density = 1) => {
  let byName = keyMemo.get(style);
  if (!byName) keyMemo.set(style, (byName = new Map()));
  let byDensity = byName.get(name);
  if (!byDensity) byName.set(name, (byDensity = []));
  const d = density > 1 ? density : 1;
  return byDensity[d] ?? (byDensity[d] = spriteKey(`${lookKey(style)}\0${name}`, d));
};

export const INK = "#2A1C3E";
/** The pale sheet the box is drawn on (the palette's paper tone), so the pencil shows on any ground. */
export const PAPER = "#F4EFE6";
export const FILL_SECONDS = 0.2;
/** Line widths and the halo's strength (live forge Task 3: tuned on the real ground, where the road's asphalt hid plain ink). */
export const INK_WIDTH = 2;
export const HALO_WIDTH = 4;
export const HALO_ALPHA = 0.7;

/** The sheet's strength for a box `h` tall: 0.12 up to 48 px, 0.04 from 140 px, between in line. */
export function tintFor(h) {
  const t = Math.min(1, Math.max(0, (h - 48) / (140 - 48)));
  return Math.round((0.12 - t * (0.12 - 0.04)) * 1000) / 1000;
}
const TILE_HALF_W = 32;
const TILE_HALF_H = 16;

/**
 * The sketch's shapes relative to the anchor pixel: the footprint's diamond (`w` by `d` tiles, anchored on the center of
 * its first tile, as the game places a stall or a ride) as four corners, and the box `[x, y, w, h]` of the picture.
 */
export function sketchGeometry(box, footprint = { w: 1, d: 1 }) {
  const corner = (x, y) => [(x - y) * TILE_HALF_W, (x + y) * TILE_HALF_H];
  const diamond = [corner(-0.5, -0.5), corner(footprint.w - 0.5, -0.5), corner(footprint.w - 0.5, footprint.d - 0.5), corner(-0.5, footprint.d - 0.5)];
  const rect = box ? [-box.ax, -box.ay, box.w, box.h] : null;
  return { diamond, rect };
}

/**
 * True when a drawable is bigger than the picture it carries (b777): the shared scratch canvas only grows, and past a small guest's
 * own w by h it still holds the pixels of an earlier, bigger one, so such a drawable is drawn through a source rect of the picture's own
 * size, never whole. A bitmap or a canvas of the picture's size (or one with no size) is drawn as it always was.
 */
function overgrown(pic, e) {
  return pic.width > e.w || pic.height > e.h;
}

/** The share of the byte budget the crowd's worn pictures keep against pictures off screen (b778): past it they go first, within it they go last. */
export const WORN_SHARE = 0.5;

/** How many of a sprite's `h` rows show `t` seconds after it landed. */
export function fillRows(t, h) {
  return Math.min(h, Math.max(0, Math.floor((t / FILL_SECONDS) * h)));
}

export class Sprites {
  /**
   * `ask(req)`: how a sprite is requested (the pool's `request`). `boxes`: name -> `[w, h, ax, ay]`, the size the sketch
   * is drawn from before the picture exists.
   */
  constructor({ ask, boxes = {}, style = "classic@day", rowOf = null, makeWorn = null, drawNow = null, cap = Infinity, onEvict = () => {} }) {
    this.ask = ask;
    this.style = style;
    this.previousStyle = null;
    /**
     * The byte budget (live forge Task 31, b582): `bytes` is everything held, the bitmaps, a person's pixels and mask, and her worn
     * canvases. Past `cap`, `endFrame` evicts what is not on screen: worn pictures beyond `WORN_SHARE` of the cap first (the cheapest to make again), then fine
     * pictures, the oldest shown first, then the rest of the worn ones. A 1x picture and a picture on screen (wanted this frame, or drawn as a stand-in) never go;
     * `onEvict(name, density)` lets the order draw an evicted one again. A fine picture is asked for only while it fits under `cap`
     * with those already on their way (`wantsFine`); the ones held back are counted (`blockedCount`), never dropped silently (b581, where
     * the old cap, with nothing ever freed, left every later picture at a lower step).
     */
    this.cap = cap;
    this.onEvict = onEvict;
    /** The bytes of the fine pictures (density above 1) in memory (their bitmaps), keyed by style, name, and density. */
    this.fineBytes = 0;
    /** The frame number, and for each key the frame it was last on screen. */
    this.frameNo = 0;
    /** Fine keys asked for and not landed yet, with the bytes reserved for each, and their sum. */
    this.claimed = new Map();
    this.inflight = 0;
    /** The fine keys this frame wanted and the cap held back. */
    this.refused = new Map();
    /** The keys the frame drew, stand-ins included: on screen, so never evicted. */
    this.shown = new Set();
    /** The keys the view wanted this frame (`beginFrame` empties it): what the Drawing panel's rows add up. */
    this.touched = new Set();
    this.boxes = boxes;
    /** `rowOf(wear)`: a wear's palette row (64 texels of four bytes), and `makeWorn(rgba, w, h)`: a drawable of pixels. Without both a person is drawn as the forge drew her. */
    this.rowOf = rowOf;
    this.makeWorn = makeWorn;
    /** `drawNow(rgba, w, h)`: a drawable of the pixels for this frame only (one shared scratch canvas, drawn at once), so a guest is never drawn in clothes that are not hers while her bitmap is on its way. */
    this.drawNow = drawNow;
    this.rows = new Map();
    /** The pictures of people in a look: `name|wear` to a drawable, made the first time she is drawn in it. */
    this.worn = new Map();
    /** How many worn pictures have been let go (a count for the speed runs: a churning cache shows here). */
    this.drops = 0;
    this.mem = new Map();
    /** The bytes of every picture in `mem` (the overlay's "Sprite cache"). */
    this.bytes = 0;
    /** The fine keys whose draw failed: never waited for. */
    this.failedKeys = new Set();
    this.sketched = new Set();
  }

  /** Select a style and light together, keeping every look's pictures in its own cache. */
  setStyle(style) {
    if (style === this.style) return;
    this.previousStyle = this.style;
    this.style = style;
    // The pool drops the queued jobs of a look she leaves, so their reserves end here (b666): left in `claimed` they added up with each
    // switch until `inflight` filled the cap and no fine picture was asked for. One still drawing lands later and ends nothing twice.
    const own = `${lookKey(style)}\0`;
    for (const key of [...this.claimed.keys()]) if (!key.startsWith(own)) this.#unclaim(key);
  }

  /** Whether the picture is in memory, at any step. */
  has(name, style = this.style) {
    return this.#best(name, MAX_STEP, style) !== null;
  }

  /** Whether the picture is in memory at exactly density `d`. */
  hasAt(name, d = 1, style = this.style) {
    return this.mem.has(cacheKey(style, name, d));
  }

  /** The density of the picture `draw` would use for `name` at `d` (the finest in memory at or below it), 0 when none is in memory. */
  densityOf(name, d = 1, style = this.style) {
    return this.#best(name, d, style)?.density || 0;
  }

  /** The finest picture of `name` in memory at or below density `d`: the enlarged lower step stands in for a finer one not drawn yet. */
  #best(name, d, style = this.style) {
    for (let k = Math.max(1, d); k >= 1; k--) {
      const e = this.mem.get(cacheKey(style, name, k));
      if (e) return e;
    }
    return null;
  }

  /**
   * Whether a fine picture (density `d` above 1) of `name` should be asked for: it is not in memory, and it fits under the cap beside
   * what is held and what is already on its way. A picture asked for once stays asked (true again until it lands); one the cap holds
   * back is noted for `blockedCount` and asked again on a later frame, when the frame's trim has freed room.
   */
  wantsFine(name, d, style = this.style) {
    if (d <= 1 || this.hasAt(name, d, style)) return false;
    const key = cacheKey(style, name, d);
    if (this.claimed.has(key)) return true;
    const box = this.boxes[name];
    const est = box ? (box[0] + 2) * (box[1] + 2) * d * d * 4 : 0;
    if (this.bytes + this.inflight + est > this.cap) {
      this.refused.set(key, est);
      return false;
    }
    this.claimed.set(key, est);
    this.inflight += est;
    return true;
  }

  /**
   * The game's size of `name` is asked for: its bytes are reserved like a fine picture's, so the cap counts it before it lands (it is
   * never refused and never evicted). Say it again each frame it is still missing: it is one reserve.
   */
  claimOne(name, style = this.style) {
    const key = cacheKey(style, name, 1);
    if (this.claimed.has(key)) return;
    const box = this.boxes[name];
    const est = box ? (box[0] + 2) * (box[1] + 2) * 9 : 0;
    this.claimed.set(key, est);
    this.inflight += est;
  }

  /** The reserve for `key` ends: it landed, or failed. */
  #unclaim(key) {
    const est = this.claimed.get(key);
    if (est === undefined) return;
    this.claimed.delete(key);
    this.inflight -= est;
  }

  /** Read-only, for a probe: why `name` at density `d` is or is not in memory (its key, what holds it, the cap's sums). */
  explain(name, d = 1, style = this.style) {
    const key = cacheKey(style, name, d);
    const box = this.boxes[name];
    return { name, d, held: [...this.mem.values()].filter((e) => e.name === name).map((e) => e.density), claimed: this.claimed.has(key), refused: this.refused.has(key), est: box ? (box[0] + 2) * (box[1] + 2) * d * d * 4 : 0, bytes: this.bytes, inflight: this.inflight, claims: this.claimed.size, cap: this.cap };
  }

  /** How many of the fine pictures this frame wanted the cap is holding back. */
  blockedCount() {
    let n = 0;
    for (const k of this.refused.keys()) if (!this.mem.has(k) && !this.claimed.has(k)) n++;
    return n;
  }

  /** A new frame: the keys the view wants start again. */
  beginFrame() {
    this.frameNo++;
    this.touched = new Set();
    this.shown = new Set();
    this.refused = new Map();
  }

  /** The frame is drawn: mark what was on screen, then bring the held bytes under the cap by evicting what was not. */
  endFrame() {
    for (const k of this.touched) this.#use(this.mem.get(k));
    for (const k of this.shown) this.#use(this.mem.get(k));
    this.#trim();
  }

  /** Let go of a worn picture: out of the map and the budget, and its bitmap closed (or closed the moment it lands, if it is still on its way). */
  #dropWorn(key, w) {
    this.worn.delete(key);
    this.drops++;
    this.bytes -= w.bytes;
    w.dropped = true;
    w.pic?.close?.();
    w.pic = null;
    w.pixels = null;
  }

  #use(e) {
    if (e) e.used = this.frameNo;
  }

  /** What the held pictures and those on their way come to, and with room made for what the cap held back this frame, the target. */
  #trim() {
    let need = 0;
    for (const [k, est] of this.refused) if (!this.mem.has(k) && !this.claimed.has(k)) need += est;
    const target = this.cap - this.inflight - need;
    if (this.bytes <= target) return;
    // The worn pictures not drawn this frame first, but only the ones past their share of the budget (`WORN_SHARE`): a crowd's pictures
    // within it stay while pictures off screen go (b778: at Detail 3x big off-screen pictures filled the cap, the crowd's were let go every
    // frame and made again about 390 times a second, against none at 2x). The map is in least recently used order (`#picture` moves a used one to the end).
    let wornBytes = 0;
    for (const w of this.worn.values()) wornBytes += w.bytes;
    const share = this.cap * WORN_SHARE;
    for (const [key, w] of this.worn) {
      if (this.bytes <= target || wornBytes <= share) break;
      if (w.used === this.frameNo) continue;
      wornBytes -= w.bytes;
      this.#dropWorn(key, w);
    }
    if (this.bytes <= target) return;
    // Then the fine pictures not on screen, oldest shown first (a tie, the one asked first).
    const stale = [];
    for (const [key, e] of this.mem) if (e.density > 1 && !this.touched.has(key) && !this.shown.has(key)) stale.push(e);
    stale.sort((a, b) => a.used - b.used);
    const gone = new Set();
    for (const e of stale) {
      if (this.bytes <= target) break;
      this.mem.delete(e.key);
      this.bytes -= e.held;
      this.fineBytes -= e.w * e.h * 4;
      e.bitmap?.close?.();
      gone.add(e.key);
      this.onEvict(e.name, e.density, e.style);
    }
    if (gone.size) {
      // Her worn pictures made from an evicted one go with it.
      for (const [key, w] of this.worn) if (gone.has(key.slice(0, key.lastIndexOf("|")))) this.#dropWorn(key, w);
    }
    // Last, the worn pictures within their share that were not drawn this frame, when nothing else is left to let go.
    for (const [key, w] of this.worn) {
      if (this.bytes <= target) return;
      if (w.used === this.frameNo) continue;
      this.#dropWorn(key, w);
    }
  }

  /** Drop this detail's pictures and their recolors, so the view may ask for them again. */
  clearDetail(detail) {
    const gone = new Set();
    for (const [key, e] of [...this.mem]) {
      if (e.density !== detail) continue;
      this.mem.delete(key);
      this.bytes -= e.held;
      if (e.density > 1) this.fineBytes -= e.w * e.h * 4;
      e.bitmap?.close?.();
      gone.add(key);
      this.onEvict(e.name, e.density, e.style);
    }
    for (const [key, w] of [...this.worn]) {
      if (gone.has(key.slice(0, key.lastIndexOf("|")))) this.#dropWorn(key, w);
    }
    // The pool cancels what was drawing at this step: a reserve for a picture no one may ask for again ends too (the view asks again,
    // and reserves again, for what it still wants).
    for (const key of [...this.claimed.keys()]) if (key.endsWith(`@${detail}`) && detail > 1) this.#unclaim(key);
    this.refused = new Map();
    return gone.size;
  }

  /** `name` at `d` is on the view (the animation's frames too, drawn or not). */
  touch(name, d = 1, style = this.style) {
    this.touched.add(cacheKey(style, name, d));
  }

  /** A queued job the pool dropped for waiting off screen too long (`onDropped`): its reserve ends, and the view asks again if it still wants it. */
  dropped({ name, density = 1, style = this.style }) {
    const key = cacheKey(style, name, density);
    this.#unclaim(key);
    this.sketched.delete(key);
  }

  /** A draw that failed (the pool's `onError`): that picture is never waited for. */
  failed({ name, density = 1, style = this.style }) {
    const key = cacheKey(style, name, density);
    this.failedKeys.add(key);
    this.#unclaim(key);
  }

  /**
   * How far the view's finer pictures have come, over the keys this frame wanted at a density above 1: `have` in memory of the `of` that are
   * or can still be on their way (one that failed is not waited for; every other is counted, the ones the cap holds back too, so nothing is
   * dropped silently: `blockedCount` says how many of the rest those are). Read after the frame
   * has drawn. Each picture swaps in on the frame after it lands (`draw`'s best-in-memory rule), so this only counts.
   */
  progress() {
    let have = 0, of = 0;
    for (const k of this.touched) {
      if (!k.includes("@")) continue;
      if (this.mem.has(k)) {
        have++;
        of++;
      } else if (!this.failedKeys.has(k)) of++;
    }
    return { have, of };
  }

  /** How many pictures the view wants that are on their way, at any step: not drawn, not failed, not held back by a cap. */
  waiting() {
    let n = 0;
    for (const k of this.touched) if (!this.mem.has(k) && !this.failedKeys.has(k) && !(this.refused.has(k) && !this.claimed.has(k))) n++;
    return n;
  }

  /** What the view's pictures cost: the worker seconds spent and the bytes of bitmaps held, over the keys the view wants and that are in memory. */
  cost() {
    let ms = 0, bytes = 0;
    for (const k of this.touched) {
      const e = this.mem.get(k);
      if (!e) continue;
      ms += e.ms || 0;
      bytes += e.w * e.h * 4;
    }
    return { seconds: ms / 1000, bytes };
  }

  /** The pool's `onDrawn`: keep the bitmap, and note when it landed. */
  landed(res, now) {
    const style = res.style || this.style;
    const density = res.density > 1 ? res.density : 1;
    const key = cacheKey(style, res.name, density);
    this.#unclaim(key);
    if (density > 1 && !this.mem.has(key)) this.fineBytes += res.w * res.h * 4;
    const old = this.mem.get(key);
    const held = res.w * res.h * 4 + (res.rgba ? res.rgba.byteLength : 0) + (res.codes ? res.codes.byteLength : 0);
    this.bytes += held - (old ? old.held : 0);
    this.mem.set(key, { key, name: res.name, style, density, bitmap: res.bitmap, w: res.w, h: res.h, ax: res.ax, ay: res.ay, at: now, fill: this.sketched.has(key), rgba: res.rgba, codes: res.codes, ms: res.ms || 0, held, used: this.frameNo });
  }

  /** What to draw for sprite `e` worn by `wear` (-1 or undefined: the forge's own look): the picture in her look, made once. */
  #picture(e, wear) {
    if (wear === undefined || wear < 0 || !e.codes || !this.rowOf || !this.makeWorn) return e.bitmap;
    // The picture's key in this look, built once on the cached entry (a string a guest a frame was part of b770's cost).
    const key = ((e.wornKeys ??= [])[wear] ??= `${e.key}|${wear}`);
    const kept = this.worn.get(key);
    if (kept) {
      // Used again: to the end of the map (least recently used first), and marked for this frame.
      this.worn.delete(key);
      kept.used = this.frameNo;
      this.worn.set(key, kept);
      if (kept.pic) { if (this.traceGuests) this.traceKind = "worn"; return kept.pic; }
      if (kept.pixels && this.drawNow) {
        if (this.traceGuests) this.traceKind = "scratch";
        return this.drawNow(kept.pixels, e.w, e.h);
      }
      return e.bitmap;
    }
    // Her clothes' row is graded for the picture's look too, so a guest wears Sunset's cast like everything round her.
    const rowKey = `${e.style}|${wear}`;
    let row = this.rows.get(rowKey);
    if (!row) this.rows.set(rowKey, (row = grade(Uint8ClampedArray.from(this.rowOf(wear)), e.style)));
    const pixels = paint(e.rgba, e.codes, row);
    const made = this.makeWorn(pixels, e.w, e.h);
    if (this.worn.size >= WORN_CAP) {
      const [oldest, w] = this.worn.entries().next().value;
      this.#dropWorn(oldest, w);
    }
    const bytes = e.w * e.h * 4;
    const w = { pic: null, bytes, used: this.frameNo, dropped: false };
    this.worn.set(key, w);
    this.bytes += bytes;
    if (made && typeof made.then === "function") {
      // A bitmap lands a moment later (`createImageBitmap` is async); until it does the guest wears the forge's own look, never a blank.
      // One dropped before it landed is closed as it lands, and a failed one is forgotten so the next frame makes it again.
      // Until it does, each frame draws her pixels from the shared scratch canvas (`drawNow`), her own clothes from the first frame.
      if (this.drawNow) w.pixels = pixels;
      made.then(
        (pic) => (w.dropped ? pic?.close?.() : ((w.pic = pic), (w.pixels = null))),
        () => { if (!w.dropped && this.worn.get(key) === w) this.#dropWorn(key, w); },
      );
      if (w.pixels) {
        if (this.traceGuests) this.traceKind = "scratch";
        return this.drawNow(pixels, e.w, e.h);
      }
      return e.bitmap;
    }
    w.pic = made;
    if (this.traceGuests) this.traceKind = "worn";
    return made;
  }

  /**
   * Draw sprite `req.name` with its anchor on pixel (`sx`, `sy`) at time `now` (seconds), asking for it first if it is not
   * drawn. A picture in memory is drawn; one just landed fills in; one not yet drawn is a sketch. Returns true when the
   * picture itself was drawn (all of it). `clip` is `[from, to]` in x, the columns of the sprite to draw (a ride's one
   * view column: it is drawn in slices, each in its place among the things round it), or null for all of it.
   */
  draw(ctx, req, sx, sy, now, clip = null) {
    if (this.traceGuests) { this.traceKind = "fine"; this.traceReason = null; this.tracePoseMissing = false; }
    const style = req.style || this.style;
    const d = req.density > 1 ? req.density : 1;
    const key = cacheKey(style, req.name, d);
    this.touched.add(key);
    const e = this.#best(req.name, d, style);
    if (e && this.traceGuests) this.traceSeen?.add(req.name);
    if (e) this.shown.add(e.key);
    if (!e) {
      // Nothing drawn at any step: the game's size first (it stands in for every finer one), then the fine one.
      this.ask({ ...req, style, density: 1 });
      if (this.wantsFine(req.name, d, style)) this.ask({ ...req, style, density: d });
      this.sketched.add(key);
      const old = this.#fallback(req.name, style, d) || this.#guestFallback(req.name, style, d);
      if (this.traceGuests && req.name.startsWith("guest_") && (!old || old.name !== req.name)) {
        this.tracePoseMissing = true;
        this.traceReason = this.traceSeen?.has(req.name) ? "picture let go" : "no picture yet";
      }
      if (old) {
        this.shown.add(old.key);
        this.#blit(ctx, old, this.#picture(old, req.wear), sx, sy, old.h, clip);
      }
      else {
        if (req.name.startsWith("guest_")) {
          if (this.traceGuests) { this.traceKind = "placeholder"; this.traceReason = this.traceSeen?.has(req.name) ? "picture let go" : "no picture yet"; }
          this.#guestPlaceholder(ctx, req, sx, sy, clip);
        } else {
          if (this.traceGuests) { this.traceKind = "nothing"; this.traceReason = "no picture yet"; }
          this.#sketch(ctx, req, sx, sy, now, clip);
        }
      }
      return false;
    }
    if (e.density < d && this.wantsFine(req.name, d, style)) this.ask({ ...req, style, density: d });
    const t = now - e.at;
    if (e.fill && t < FILL_SECONDS && !req.name.startsWith("guest_")) {
      const rows = fillRows(t, e.h);
      const old = this.#fallback(req.name, style, d);
      if (old) this.#blit(ctx, old, this.#picture(old, req.wear), sx, sy, old.h, clip);
      else if (rows === 0 && this.traceGuests) { this.traceKind = "nothing"; this.traceReason = "picture filling"; }
      this.#sketch(ctx, req, sx, sy, now, clip);
      if (rows > 0) this.#blit(ctx, e, this.#picture(e, req.wear), sx, sy, rows, clip);
      return false;
    }
    this.#blit(ctx, e, this.#picture(e, req.wear), sx, sy, e.h, clip);
    return true;
  }

  /**
   * A build ghost: the picture in memory, half see-through, with its anchor on (`sx`, `sy`). A picture not drawn yet is asked
   * for (the bar's items are prefetched, so this is rare) and nothing shows meanwhile; a ghost is never sketched.
   */
  ghost(ctx, req, sx, sy, alpha = 0.6) {
    const style = req.style || this.style;
    const e = this.#best(req.name, req.density || 1, style) || this.#fallback(req.name, style, req.density || 1);
    if (!e) {
      this.ask({ ...req, style, density: 1 });
      return false;
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    const k = e.density;
    const pic = this.#picture(e, req.wear);
    if (overgrown(pic, e)) ctx.drawImage(pic, 0, 0, e.w, e.h, sx - e.ax / k, sy - e.ay / k, e.w / k, e.h / k);
    else ctx.drawImage(pic, sx - e.ax / k, sy - e.ay / k, e.w / k, e.h / k);
    ctx.restore();
    return true;
  }

  /** A cached picture in another style holds the place until this style's draw lands. */
  #fallback(name, style, d) {
    for (const candidate of [this.previousStyle, ...STYLES]) {
      if (!candidate || lookKey(candidate) === lookKey(style)) continue;
      const e = this.#best(name, d, candidate);
      if (e) return e;
    }
    return null;
  }

  /** A guest keeps a cached pose facing the same way while her requested pose is drawn. */
  #guestFallback(name, style, d) {
    const match = /^guest_(?:s0|eat_s0|eatp_s0|hold_s0)_d([0-3])(?:_|$)/.exec(name);
    if (!match) return null;
    const base = `guest_s0_d${match[1]}_`;
    // A seated guest must not stand up through her bench while her eating pose is prepared.
    const poses = name.includes("_sit") ? ["sit", "sit_hold", "sit_eat"] : ["stand", "w0", "w1", "w2", "w3", "stand1"];
    for (const pose of poses) {
      const candidate = base + pose;
      if (candidate === name) continue;
      const e = this.#best(candidate, d, style) || this.#fallback(candidate, style, d);
      if (e) return e;
    }
    return null;
  }

  /**
   * The top `rows` (texels) of the picture, in the columns `clip` allows (art pixels). A picture of density `k` is drawn `1/k` of its
   * size with its anchor `1/k` of the way in, so one art pixel is `k` texels of it.
   */
  #blit(ctx, e, pic, sx, sy, rows, clip) {
    const k = e.density;
    const left = sx - e.ax / k;
    const width = e.w / k;
    let a = 0, b = width;
    if (clip) {
      a = Math.max(0, clip[0] - left);
      b = Math.min(width, clip[1] - left);
    }
    if (b <= a) return;
    const top = sy - e.ay / k;
    if (k === 1) {
      if (a === 0 && b === e.w && rows === e.h && !overgrown(pic, e)) ctx.drawImage(pic, left, top);
      else ctx.drawImage(pic, a, 0, b - a, rows, left + a, top, b - a, rows);
    } else ctx.drawImage(pic, a * k, 0, (b - a) * k, rows, left + a, top, b - a, rows / k);
  }

  // A small pencil person, placed within the requested pose's own box and anchor. It is not a forged pose.
  #guestPlaceholder(ctx, req, sx, sy, clip) {
    const b = this.boxes[req.name] || [12, 24, 6, 22];
    const [w, h, ax, ay] = b;
    const rowKey = `${req.style || this.style}|${req.wear}`;
    let row = this.rows.get(rowKey);
    if (!row && req.wear >= 0 && this.rowOf) this.rows.set(rowKey, (row = grade(Uint8ClampedArray.from(this.rowOf(req.wear)), req.style || this.style)));
    const color = (slot, fallback) => {
      const i = (1 + slot * 11 + 5) * 4;
      return row && row[i + 3] ? `rgb(${row[i]}, ${row[i + 1]}, ${row[i + 2]})` : fallback;
    };
    const left = sx - ax, top = sy - ay;
    const seated = /_sit|^guest_ride_/.test(req.name);
    ctx.save();
    if (clip) { ctx.beginPath(); ctx.rect(clip[0], sy - 4096, clip[1] - clip[0], 8192); ctx.clip(); }
    ctx.fillStyle = color(0, PAPER);
    ctx.fillRect(left + w * .35, top + h * .05, w * .3, h * .25);
    ctx.fillStyle = color(2, INK);
    ctx.fillRect(left + w * .25, top + h * .3, w * .5, h * .4);
    ctx.fillStyle = color(3, INK);
    if (seated) ctx.fillRect(left + w * .25, top + h * .7, w * .65, h * .18);
    else {
      ctx.fillRect(left + w * .28, top + h * .7, w * .18, h * .3);
      ctx.fillRect(left + w * .54, top + h * .7, w * .18, h * .3);
    }
    ctx.restore();
  }

  #sketch(ctx, req, sx, sy, now, clip = null) {
    const b = this.boxes[req.name];
    const g = sketchGeometry(b ? { w: b[0], h: b[1], ax: b[2], ay: b[3] } : null, req.footprint);
    ctx.save();
    if (clip) {
      ctx.beginPath();
      ctx.rect(clip[0], sy - 4096, clip[1] - clip[0], 8192);
      ctx.clip();
    }
    if (g.rect) {
      // The sheet: a tall box carries less of it, so a tree or a gate does not stay a pale ghost over the ground.
      ctx.globalAlpha = tintFor(g.rect[3]);
      ctx.fillStyle = PAPER;
      ctx.fillRect(sx + g.rect[0], sy + g.rect[1], g.rect[2], g.rect[3]);
    }
    // Each line is drawn twice: a paper halo under the ink, so the pencil reads on any ground (the grass's two greens, sand,
    // water, the road's dark asphalt), then the ink itself.
    for (const [style, width, alpha] of [[PAPER, HALO_WIDTH, HALO_ALPHA], [INK, INK_WIDTH, 1]]) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha;
      // The footprint diamond, solid.
      ctx.setLineDash([]);
      ctx.beginPath();
      g.diamond.forEach(([x, y], i) => (i ? ctx.lineTo(sx + x + 0.5, sy + y + 0.5) : ctx.moveTo(sx + x + 0.5, sy + y + 0.5)));
      ctx.closePath();
      ctx.stroke();
      if (g.rect) {
        // The picture's box, dashed, the dashes marching a little, so the pencil looks to be working.
        const [x, y, w, h] = g.rect;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = -Math.floor(now * 10);
        ctx.strokeRect(sx + x + 0.5, sy + y + 0.5, w - 1, h - 1);
        // A center line from the foot of the box to its top.
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sx + 0.5, sy + y + 0.5);
        ctx.lineTo(sx + 0.5, sy + 0.5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
