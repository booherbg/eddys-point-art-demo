// The live forge's park (plan 2026-11-18-live-forge, Task 3): the sim running in the page at 60 steps a second, its draw list
// from `park.wasm`, every sprite drawn the first time it is seen by the worker pool (Task 2), the ground drawn in code.
// The camera is hers: it moves only when she drags, or zooms (the wheel, the keys 1 to 7, plus and minus, a double tap with no tool, or a two-finger pinch
// held); a build never moves it, and neither does the Detail row (Task 18: it changes how pictures are drawn, never the view). Task 4 adds the play: the build bar (Task 26: trays, a held tool inside one), the ghost with its price or the sim's refusal, the tap,
// the speeds, and the two stat rows. Parameters: `noprefetch` (do not ask for the bar's pictures: E3 without them), `stats` (the dev overlay), `zoom` (1 to 7), `seed`, `workers`, `slow` (ms each job waits).
import { Order } from "./order.js";
import { artStamps } from "./core.js";
import { openArtStore } from "./store.js";
import { Pool, detectWorkerCount } from "./pool.js";
import { cacheCap, screenZoom, densityFor } from "./detail.js";
import { Sprites } from "./sprites.js";
import { bitmapMaker, scratchPainter } from "./recolor.js";
import { grade, parseLook } from "./grade.js";
import { fpsRow, prepRows, wasmMemoryRow, jsHeapRow, jsHeapBytes, spriteCacheRow, spritesDrawnRow, spritesCachedRow, onScreenRow, queueRow, tickSegments, tickFilled, Backlog, DrawClock } from "./stats.js";
import { FrameLog, perfRows, chartPoints } from "./perf.js";
import { CHART_W, CHART_H } from "./panel.js";
import { openPark } from "./park.js";
import { Scene, Camera, wheelStep, parseTable, makeAtlas, GroundAtlases, RECORD } from "./scene.js";
import { STYLES, LIGHTS, PALETTES, DEFAULT_PALETTE, STYLE_ROW, LIGHT_ROW, PALETTE_ROW, lookKey, SPEEDS, OPENING, tileAt, diamond, Hands, Prefetch, inMarkers, inPulse, IN_GREEN, IN_CASING } from "./play.js";
import { heldGroup, heldButton, labeledGroup } from "./bar.js";
import { TOOLS, LOOKS, ABOUT, START, tapTray, tapTool, tapRemove, labelOfTool, isRide, makeBuildBar } from "./trays.js";
import { fillAbout } from "./about.js";
import { makePanel } from "./panel.js";
import { drawPopups } from "./popups.js";
import { makeCard, drawPortrait, PORTRAIT_ZOOM } from "./card.js";
import { makeStallCard } from "./stall.js";
import { makeWorkersPanel, snapshot, workerTaps, clearCache, due, SIZES_EVERY } from "./workers.js";
import { makeChips, canTurn, bob, turnAnswer } from "./chips.js";

const q = new URLSearchParams(location.search);
/** The count the browser suggests (the Workers panel's Suggested and Reset), and the one the page starts with (`?workers=` overrides only that). */
const suggested = detectWorkerCount();
const workers = Number(q.get("workers")) || suggested;
const slow = Number(q.get("slow") || 0);
const showStats = q.has("stats");

const canvas = document.getElementById("c");
const line = document.getElementById("line");
line.textContent = OPENING;
const tip = document.getElementById("tip");
const moneyEl = document.getElementById("money");
const guestsEl = document.getElementById("guests");
const statsEl = document.getElementById("stats");
const loadEl = document.createElement("span");
loadEl.id = "load";
const ctx = canvas.getContext("2d");
if (showStats) statsEl.classList.add("on");

const nowS = () => performance.now() / 1000; // seconds since the page opened: the times the overlay shows
/** The wait from opening the page, or from a switch (Detail, a look), to the last picture the view wants landing (the panel's "Time to draw"). */
const clock = new DrawClock();
clock.start(0);

const [parkBytes, forgeBytes] = await Promise.all(["park.wasm", "forge_worker.wasm"].map(async (f) => (await fetch(f)).arrayBuffer()));
const [api, forgeModule] = await Promise.all([openPark(parkBytes, Number(q.get("seed") || 0)), WebAssembly.compile(forgeBytes)]);
const stamps = await artStamps(forgeModule, q.get("stamps") ?? "");
const store = await openArtStore(stamps);
const table = parseTable(api.table());
let selectedStyle = "classic";
let selectedLight = "day";
let selectedPalette = DEFAULT_PALETTE;
const look = () => lookKey(selectedStyle, selectedLight, selectedPalette);
// The ground, drawn in code: each density is the same recipe at finer pixels, built on a turn of its own when first needed. Its key is
// the whole look: the park draws it under the look's light, and the look's grade (grade.js) colors it as it colors every sprite.
const atlas = new GroundAtlases({
  light: look(),
  build: (d, key) => makeAtlas(grade(api.atlas(d, parseLook(key).light), key), (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }), d),
});

const order = new Order({ boxes: table.boxes });
// The picture cache's byte budget (Task 31, b582): 150 MB on every device (item 11), `?cache=<MB>` for another, `?cache=0` for none.
const cap = cacheCap({ param: q.get("cache") });
// The frame's split, counted and timed as it runs (b778, read by `crowd-run.mjs` through `__lf.split()`): the guests drawn from the scratch canvas
// (a putImageData each), the worn pictures made and their bitmaps landed, the workers' landings, and the scene's own draw.
const split = { frames: 0, scratchN: 0, scratchMs: 0, madeN: 0, landN: 0, landMs: 0, sceneMs: 0, popMs: 0, panelMs: 0 };
const scratch = scratchPainter(document);
const makeBitmap = bitmapMaker();
const sprites = new Sprites({ ask: (r) => pool.request(r), boxes: table.boxes, cap, style: look(), onEvict: (name, d, style) => order.forget(name, d, style), rowOf: (id) => api.wearRow(id),
  makeWorn: (rgba, w, h) => (split.madeN++, makeBitmap(rgba, w, h)),
  drawNow: (rgba, w, h) => { const t = performance.now(); const c = scratch(rgba, w, h); split.scratchN++; split.scratchMs += performance.now() - t; return c; } });
const pool = new Pool({
  module: forgeModule,
  count: workers,
  slow,
  order,
  store,
  stamps,
  makeWorker: () => new Worker("pool-worker.js", { type: "module" }),
  onDrawn: (r) => { const t = performance.now(); sprites.landed(r, nowS()); clock.landed(nowS()); split.landN++; split.landMs += performance.now() - t; },
  onDropped: (d) => sprites.dropped(d),
  onError: (r) => (sprites.failed(r), console.log(`lf-failed ${r.name}: ${r.error || "no picture"}`)),
});
const scene = new Scene({ api, table, sprites, ask: (r) => pool.request(r), atlas, canvas: (width, height) => Object.assign(document.createElement("canvas"), { width, height }) });

// The camera's center in art pixels, over the carousel and the gate to start; moved only by her.
const camera = new Camera({ x: -200, y: 450 }, api.size, Number(q.get("zoom")) || 1);
/** The Detail step (1x to 5x): how finely pictures are drawn; 1x enlarges the game's pixels as the demo always did. */
let detail = 1;
const pixelRatio = () => Math.max(1, Math.round(devicePixelRatio || 1));
const scale = () => camera.zoom * pixelRatio();

function resize() {
  const dpr = Math.max(1, devicePixelRatio || 1);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
}
resize();
addEventListener("resize", resize);

// ---- her hands: a held tool taps to build; a slide of more than 8 px pans; the wheel or a double tap zooms ----
const hands = new Hands();
/** What the tip line shows after a tap: the sim's words for a moment (a refusal, or what the build cost). */
let flash = null;
const dprNow = () => canvas.width / innerWidth;
/** The tile under a pointer event: the screen pixel to the art pixel to the tile (the same math the draw uses). */
function press(e) {
  const s = scale();
  const view = camera.view(canvas.width, canvas.height, pixelRatio());
  const art = { x: view.x + (e.clientX * dprNow()) / s, y: view.y + (e.clientY * dprNow()) / s };
  return { id: e.pointerId, sx: e.clientX, sy: e.clientY, tile: tileAt(art.x, art.y), at: art, touch: e.pointerType !== "mouse", t: performance.now() };
}
addEventListener("pointerdown", () => line.classList.add("gone"), { capture: true });
let cardWait = 0;
let doubled = false;
canvas.addEventListener("pointerdown", (e) => {
  const r = hands.down({ ...press(e), t: performance.now() });
  canvas.setPointerCapture(e.pointerId);
  if (r?.double) {
    clearTimeout(cardWait); // the first tap of a double tap opened nothing yet
    doubled = true; // nor does its second lift
    camera.cycle();
  }
});
canvas.addEventListener("pointermove", (e) => {
  const m = hands.move(press(e));
  if (!m) return;
  if (m.zoom) {
    camera.zoomBy(m.zoom); // a pinch steps, and stops at the ends
    return;
  }
  camera.drag(m.pan[0] * dprNow(), m.pan[1] * dprNow(), scale());
  canvas.classList.add("drag");
});
const end = (e) => {
  canvas.classList.remove("drag");
  const r = hands.up(press(e));
  const wasDouble = doubled;
  doubled = false;
  if (r?.build) commitBuild(r.build);
  // No tool held: a tap on a guest opens her card, a moment after the lift so a double tap (the zoom) opens none. The view never moves.
  // A guest or a stall, whichever is drawn in front under the finger: its card has the bars, the crowd and Upgrade (stalls that serve Task 21).
  else if (r?.card && !wasDouble) cardWait = setTimeout(() => openTapped(api.tapAt(r.card.x, r.card.y)), 330);
};
canvas.addEventListener("pointerup", end);
canvas.addEventListener("pointercancel", (e) => {
  hands.leave();
  canvas.classList.remove("drag");
});
/** The tick: the sim's own command, facing the way the ghost was turned. The view stays where it is. A refusal leaves the ghost. */
function commitBuild({ x, y, turn }) {
  const tool = hands.tool;
  const v = api.toolDo(tool, x, y, turn);
  if (v.ok) {
    flash = { line: v.line, until: performance.now() + 1600, ok: true };
    console.log(`lf-built ${toolName(tool)} ${x},${y} ${v.line}`);
    hands.takeBack();
  } else flash = null;
}

// ---- the bars: the build trays and Tools (one tray open at a time, the tool inside held), the speeds (one held) ----
// A tray's button is held while its tray is open; the tool picked inside is the one `hands` holds, so a tap on the map places it.
// Tools is a tray too (Detail and Add 10 guests); it holds no tool, so a tap on the map with it open is a tap with no tool held.
const trayEl = document.getElementById("tray");
let tray = START;
const toolName = (t) => labelOfTool(t);
function sync() {
  if (tray.tool !== hands.tool) {
    hands.wait = null;
    hands.cursor = null;
  }
  hands.tool = tray.tool;
  buildBar.set(tray);
  toolsButton.classList.toggle("on", tray.open === TOOLS);
  toolsButton.setAttribute("aria-pressed", tray.open === TOOLS ? "true" : "false");
  panelEl.classList.toggle("gone", tray.open !== TOOLS);
  looksButton.classList.toggle("on", tray.open === LOOKS);
  looksButton.setAttribute("aria-pressed", tray.open === LOOKS ? "true" : "false");
  document.getElementById("looks").classList.toggle("gone", tray.open !== LOOKS);
  aboutButton.classList.toggle("on", tray.open === ABOUT);
  aboutButton.setAttribute("aria-pressed", tray.open === ABOUT ? "true" : "false");
  document.getElementById("about").classList.toggle("gone", tray.open !== ABOUT);
  document.body.classList.toggle("tray-open", tray.open !== null && tray.open !== TOOLS && tray.open !== LOOKS && tray.open !== ABOUT); // the price line stands above the tray, never behind it
  flash = null;
}
const buildBar = makeBuildBar(document, document.getElementById("tools"), trayEl, {
  tray: (name) => ((tray = tapTray(tray, name)), sync()),
  tool: (n) => ((tray = tapTool(tray, n)), sync()),
  remove: () => ((tray = tapRemove(tray)), sync()),
  // Turn is grey with no ride held but stays tappable: the tap says why (CLAUDE.md, one look per kind of button).
  turn: () => turnIt(),
  // Undo is the sim's own: it takes back the last tap (a path over a tree puts the tree back). The view never moves.
  undo: () => {
    const v = api.undo();
    flash = { line: v.line, until: performance.now() + 1600, ok: v.ok };
    if (v.ok) console.log(`lf-undone ${v.line}`);
  },
  grey: (why) => {
    flash = { line: why, until: performance.now() + 1600, ok: false };
  },
});
function turnGhost() {
  const w = hands.wait;
  if (!w || !canTurn(w.tool)) return;
  const n = api.nextTurn(w.tool, w.x, w.y, w.turn);
  const answer = turnAnswer(w.turn, n);
  if (!answer.live) {
    chipWhy = answer.line;
    return;
  }
  chipWhy = null;
  hands.face(n);
}

function turnIt() {
  if (hands.wait && canTurn(hands.wait.tool)) {
    turnGhost();
    flash = null;
    return;
  }
  if (!isRide(hands.tool)) return;
  hands.rotate();
  flash = null;
}
let speed = 1;
const speedBar = heldGroup(document, document.getElementById("speeds"), SPEEDS.map((s) => s[0]), (i) => {
  speed = SPEEDS[i][1];
  speedBar.set(i);
});
/** A look changed (its style, light or colors): the ground, the picture cache and the pool all take the one look key, so a sprite is one job (b740). */
function setLook() {
  const appearance = look();
  clock.start(nowS());
  atlas.setLight(appearance);
  sprites.setStyle(appearance);
  pool.setStyle(appearance);
  if (window.__lf) Object.assign(window.__lf, { style: selectedStyle, light: selectedLight, palette: selectedPalette, look: appearance });
}
const styleBar = labeledGroup(document, document.getElementById("styles"), STYLE_ROW, STYLES, (i) => {
  selectedStyle = STYLES[i].toLowerCase();
  setLook();
  styleBar.set(i);
});
styleBar.set(0);
const lightBar = labeledGroup(document, document.getElementById("lights"), LIGHT_ROW, LIGHTS, (i) => {
  selectedLight = LIGHTS[i].toLowerCase();
  setLook();
  lightBar.set(i);
});
lightBar.set(0);
const paletteBar = labeledGroup(document, document.getElementById("palettes"), PALETTE_ROW, PALETTES, (i) => {
  selectedPalette = PALETTES[i].toLowerCase();
  setLook();
  paletteBar.set(i);
});
paletteBar.set(PALETTES.findIndex((name) => name.toLowerCase() === DEFAULT_PALETTE));
speedBar.set(1);
let wheelAt = -Infinity;
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (!wheelStep(wheelAt, performance.now())) return; // one zoom step per 150 ms, so a trackpad burst does not flicker
  wheelAt = performance.now();
  camera.zoomBy(e.deltaY < 0 ? 1 : -1);
}, { passive: false });
addEventListener("keydown", (e) => {
  if (/^[1-7]$/.test(e.key)) camera.zoomTo(Number(e.key));
  else if (e.key === "-") camera.zoomBy(-1);
  else if (e.key === "+" || e.key === "=") camera.zoomBy(1);
  else if (e.key === "r" || e.key === "R") turnIt();
});

// ---- the Tools tray: a held button in the top bar opens it (lit while open, one tray at a time); the Detail row holds one step, and
// Add 10 guests acts once: the ten appear at the road's far end and walk up to the gate ----
const panelEl = document.getElementById("panel");
const panel = makePanel(document, panelEl, {
  onDetail: (step) => (detail = step, pool.setDetail(step), panel.setDetail(detail), clock.start(nowS())),
  onAddGuests: () => console.log(`lf-sent ${api.sendGuests(10)}`),
  onWorkers: () => (workersPanel.isOpen ? shutWorkers() : openWorkers()),
});
panel.setDetail(detail);
// ---- the Workers panel (Task 28): its button in the Tools tray is held while it is open; the panel stays up until she shuts it (its Close, or
// the button again), reads the pool a few times a second while open and nothing while shut. - and + change the pool's size live ----
const cores = Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 1;
const say = (why) => {
  flash = { line: why, until: performance.now() + 1600, ok: false };
};
let cacheSizes = [];
let readingCache = false;
let sizesAt = -Infinity;
function readCacheSizes() {
  // The stored copies' sizes walk IndexedDB: every 5 s while the panel is open, not at each of its quarter-second reads.
  if (readingCache || !due(sizesAt, nowS(), SIZES_EVERY)) return;
  sizesAt = nowS();
  readingCache = true;
  store.sizes().then((sizes) => { cacheSizes = sizes; }).finally(() => { readingCache = false; });
}
const workersPanel = makeWorkersPanel(document, document.body, {
  read: () => {
    readCacheSizes();
    return snapshot({ pool, order, cores, suggested, sizes: cacheSizes });
  },
  taps: workerTaps({
    pool,
    suggested,
    clear: async () => {
      await clearCache({ sprites, pool, detail, clock, now: nowS() });
      cacheSizes = await store.sizes();
      sizesAt = nowS();
    },
    say,
    refresh: () => workersPanel.refresh(nowS()),
    close: () => shutWorkers(),
  }),
});
function openWorkers() {
  workersPanel.open(nowS());
  panel.setWorkers(true);
}
function shutWorkers() {
  workersPanel.shut();
  panel.setWorkers(false);
}
const toolsButton = heldButton(document, TOOLS, () => ((tray = tapTray(tray, TOOLS)), sync()));
const looksButton = heldButton(document, LOOKS, () => ((tray = tapTray(tray, LOOKS)), sync()));
const aboutButton = heldButton(document, ABOUT, () => ((tray = tapTray(tray, ABOUT)), sync()));
aboutButton.classList.add("about");
aboutButton.setAttribute("aria-label", "About");
fillAbout(document, document.getElementById("about"));
document.getElementById("topright").append(loadEl, looksButton, toolsButton, aboutButton); // Queue: N sits beside the buttons, not in one
// The tray sits on the bottom bar's real height, whatever it grows to (never a fixed 58 px).
const bottomBar = document.getElementById("bottom");
const fitBottom = () => document.documentElement.style.setProperty("--bottom-h", `${bottomBar.offsetHeight}px`);
const topBar = document.getElementById("top");
const fitBars = () => {
  fitBottom();
  document.documentElement.style.setProperty("--top-h", `${topBar.offsetHeight}px`);
  // The open tray's real height (the Stalls tray wraps to two rows on a phone), so the price line stands above it, never behind it.
  if (trayEl.offsetHeight) document.documentElement.style.setProperty("--tray-h", `${trayEl.offsetHeight}px`);
};
new ResizeObserver(fitBars).observe(bottomBar);
new ResizeObserver(fitBars).observe(topBar);
new ResizeObserver(fitBars).observe(trayEl);
fitBars();
sync();

// ---- the dev overlay's numbers: E3 (times) and E5 (frame time while drawing) ----
const frames = { all: [], drawing: [], idle: [] };
/** The last ten seconds of frames, behind the Tools panel's FPS chart and its frame rows. */
const frameLog = new FrameLog();
const lf = (window.__lf = { workers, style: "classic", light: "day", palette: DEFAULT_PALETTE, look: look(), readyMs: null, firstScreenMs: null, allSetMs: null, firstNames: 0, drawn: 0, missing: "", busyMax: 0 });
lf.styleSettled = () => pool.settled();
// Read-only helpers for the scripted run (never a way to build): where a tile is on the screen, whether the sim would take a
// tool there (`Park::test`), and what the ground there is. A run's taps go through the page's own buttons and pointer events.
lf.screenOf = (tx, ty) => {
  const s = scale();
  const view = camera.view(canvas.width, canvas.height, pixelRatio());
  const dpr = canvas.width / innerWidth;
  return { x: ((32 * (tx - ty) - view.x) * s) / dpr, y: ((16 * (tx + ty) - view.y) * s) / dpr };
};
lf.screenOfArt = (ax, ay) => {
  const view = camera.view(canvas.width, canvas.height, pixelRatio());
  return { x: ((ax - view.x) * scale()) / dprNow(), y: ((ay - view.y) * scale()) / dprNow() };
};
lf.asks = (tool, x, y, turn = 0) => api.toolTest(tool, x, y, turn);
lf.groundAt = (x, y) => api.ground(x, y, 1, 1)[0];
lf.rows = () => [api.moneyRow(), api.guestsRow()];
lf.sales = () => api.sales();
lf.tick = () => api.tick();
lf.camera = () => ({ ...camera.center, zoom: camera.zoom });
// The sprites of every ride the park draws, each with its anchor in art pixels (read-only, Task 24): a scripted run waits on the
// train's car and its riders by name (`car_family_h2_p1`, `guest_ride_s0_h2_p1_hold`) and where they are, then looks.
lf.rideNames = () => {
  const rec = api.drawList({ x: -4000, y: -1000, w: 8000, h: 4000 });
  const out = [];
  for (let o = 0; o + RECORD <= rec.length; o += RECORD) if (rec[o + 11] >= 0) out.push({ name: table.entries[rec[o]].name, x: rec[o + 1], y: rec[o + 2] });
  return out;
};
// Read-only, for the shots' aim (Task 27): the art-pixel anchors of the draw list's sprites whose names start with `prefix`.
lf.items = (prefix) => {
  const rec = api.drawList({ x: -4000, y: -1000, w: 8000, h: 4000 });
  const out = [];
  for (let o = 0; o + RECORD <= rec.length; o += RECORD) if (table.entries[rec[o]].name.startsWith(prefix)) out.push({ name: table.entries[rec[o]].name, x: rec[o + 1], y: rec[o + 2], ride: rec[o + 11] });
  return out;
};
// Read-only, for the turned-ride run (item 9): the names the ghost of tool `tool` on tile (x, y) turned `turn` quarters draws.
lf.ghostNames = (tool, x, y, turn = 0) => {
  const rec = api.ghost(tool, x, y, turn, { x: -4000, y: -1000, w: 8000, h: 4000 });
  const out = [];
  for (let o = 0; o + RECORD <= rec.length; o += RECORD) out.push(table.entries[rec[o]].name);
  return out;
};
lf.heldTurn = () => hands.turn;
// Read-only, for the waiting-ghost shot: the ghost on its tile, or null once the tick has built it.
lf.wait = () => (hands.wait ? { tool: hands.wait.tool, x: hands.wait.x, y: hands.wait.y, turn: hands.wait.turn } : null);
lf.ghostTag = () => { const t = document.querySelector("#ghost .tag"); return t && !document.getElementById("ghost").classList.contains("gone") ? t.textContent : ""; };
lf.chips = () => [...document.querySelectorAll("#ghost:not(.gone) [aria-label]")].filter((e) => !e.hidden).map((e) => e.getAttribute("aria-label"));
lf.tip = () => (tip.classList.contains("gone") ? "" : tip.textContent);
lf.turnGrey = () => { const b = document.querySelector('#ghost:not(.gone) [aria-label="Turn"]'); return !!(b && !b.hidden && b.classList.contains("grey")); };
lf.detail = () => detail;
// Read-only, for the first screen's time (Task 32): how many of its names each family holds.
lf.firstFamilies = () => { const n = {}; for (const name of scene.first ?? []) { const f = table.entries.find((e) => e.name === name)?.family; n[f] = (n[f] || 0) + 1; } return Object.entries(n).map(([f, c]) => `${f}: ${c}`).join(", "); };
// Read-only: the Workers panel's words, whole, in order (null while it is shut).
lf.workersPanel = () => (workersPanel.isOpen ? workersPanel.words() : null);
// Read-only: the sprites the last frame drew, and how many of them at a step under the Detail row's (stand-ins and sketches).
lf.cache = () => ({ bytes: sprites.bytes, cap, fineBytes: sprites.fineBytes, held: sprites.mem.size, blocked: sprites.blockedCount() });
lf.explain = (name, d) => sprites.explain(name, d);
lf.pool = () => ({ queued: order.waiting(), working: pool.working });
// Read-only, for the speed runs (`perf-run.mjs`): the last ten seconds of frames, the pool's counts, and the drawing the last frame did.
lf.perf = () => ({ frames: frameLog.frames.slice(), drawn: pool.stats.drawn, finished: pool.finished, rebuilds: order.rebuilds, queued: order.waiting(), working: pool.working, tiles: scene.stats.tiles, blits: scene.stats.groundBlits, groundRebuilds: scene.ground?.rebuilds ?? 0, groundBytes: scene.ground?.bytes ?? 0, items: scene.stats.items });
lf.sharp = () => ({ onScreen: scene.stats.items, below: scene.stats.below, belowNames: scene.stats.belowNames });
lf.settled = () => pool.settled();
// Read-only: what the cache's fine pictures hold, people (the ones with a mask) against the rest, and what the last frame touched.
lf.fineHeld = () => { const o = { peopleN: 0, peopleMB: 0, otherN: 0, otherMB: 0, shownN: 0, shownMB: 0, wornMB: 0 }; for (const e of sprites.mem.values()) { if (e.density <= 1) continue; const k = e.codes ? "people" : "other"; o[k + "N"]++; o[k + "MB"] += e.held / 1048576; if (sprites.shown.has(e.key)) { o.shownN++; o.shownMB += e.held / 1048576; } } for (const w of sprites.worn.values()) o.wornMB += w.bytes / 1048576; for (const k of Object.keys(o)) if (k.endsWith("MB")) o[k] = Math.round(o[k]); return o; };
lf.traceGuests = (on) => scene.traceGuests(on);
if (q.has("traceGuests")) scene.traceGuests(true);
lf.split = () => ({ ...split, bytes: sprites.bytes, cap, inflight: sprites.inflight, fineBytes: sprites.fineBytes, worn: sprites.worn.size, drops: sprites.drops, cached: sprites.mem.size,
  guests: scene.guestTrace ? { last: scene.guestTrace.last, totals: scene.guestTrace.totals, longest: scene.guestTrace.longest,
    longestWithoutPose: scene.guestTrace.longestWithoutPose, longestAllMissing: scene.guestTrace.longestAllMissing, minPlaced: scene.guestTrace.minPlaced, longestEmpty: scene.guestTrace.longestEmpty } : null });
lf.cost = () => sprites.cost();
// "busy" while pictures the view wants are still on their way, "" once the last has landed (the shot scripts wait on it).
lf.bar = () => (sprites.progress().of - sprites.blockedCount() > sprites.progress().have ? "busy" : "");
lf.clock = () => clock.seconds(nowS());
lf.panel = () => [...panelEl.querySelectorAll(".rowlabel, .btn, .stat")].map((e) => e.textContent);
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const worst = (a) => (a.length ? Math.max(...a) : 0);
const p95 = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)] : 0);

function overlay(t) {
  const [have, of] = scene.firstProgress();
  const rows = [
    `Time: ${t.toFixed(1)} s`,
    `First screen: ${lf.firstScreenMs === null ? `${have} of ${of}` : `${(lf.firstScreenMs / 1000).toFixed(2)} s`}`,
    `All set: ${lf.allSetMs === null ? "no" : `${(lf.allSetMs / 1000).toFixed(2)} s`}`,
    `Queued: ${order.waiting()}`,
    `Workers busy: ${pool.working}`,
    `Failed: ${pool.stats.failed}`,
    spritesDrawnRow(pool.stats.drawn),
    spritesCachedRow(sprites.mem.size),
    onScreenRow(scene.stats.items),
    wasmMemoryRow(api.memoryBytes()),
    jsHeapRow(jsHeapBytes(performance)),
    spriteCacheRow(sprites.bytes, cap),
    `Sprite ms: ${(pool.stats.ms / Math.max(1, pool.stats.drawn)).toFixed(1)}`,
    `Workers: ${pool.size}`,
    ...prepRows(order.prep),
    fpsRow(frames.all),
    `Frame ms: ${mean(frames.all).toFixed(1)} (95th ${p95(frames.all).toFixed(1)}, worst ${worst(frames.all).toFixed(1)})`,
    `Frame ms drawing: ${mean(frames.drawing).toFixed(1)} (95th ${p95(frames.drawing).toFixed(1)}, worst ${worst(frames.drawing).toFixed(1)}, ${frames.drawing.length} frames)`,
    `Sim tick: ${api.tick()}`,
  ];
  statsEl.textContent = rows.filter((r) => r !== null).join("\n");
}

// ---- a guest's card (note 14): her name, the game's stat rows, her latest thought, her picture at 4x following her ----
let cardId = -1;
let cardAt = -Infinity;
const cardEl = document.getElementById("card");
const card = makeCard(document, cardEl, { onClose: () => closeCard() });
const portraitCtx = card.portrait.getContext("2d");
/** The card of what a tap found: a guest's, or a stall's (stalls that serve Task 21). */
function openTapped(t) {
  if (t.guest !== undefined) openCard(t.guest);
  else if (t.stall !== undefined) openStall(t.stall);
}
function openCard(id) {
  if (id < 0) return;
  closeStall();
  cardId = id;
  cardAt = -Infinity;
  cardEl.classList.remove("gone");
  frameCard(nowS());
}
function closeCard() {
  cardId = -1;
  cardEl.classList.add("gone");
}
/** The card's lines four times a second, her portrait every frame; she leaves the park and the card goes. */
function frameCard(t) {
  if (cardId < 0) return;
  if (t - cardAt > 0.25) {
    cardAt = t;
    const lines = api.guestLines(cardId);
    if (!lines.length) return closeCard();
    card.setLines(lines);
  }
  drawPortrait(portraitCtx, card.portrait, api.guestList(cardId), {
    dpr: devicePixelRatio,
    entry: (i) => table.entries[i],
    draw: (req, x, y, now) => sprites.draw(portraitCtx, req, x, y, now),
    density: (name) => densityFor(table.boxes[name], detail, PORTRAIT_ZOOM),
    now: t,
  });
}
// ---- a stall's card (stalls that serve Task 21): its name, level, one bar a machine, the sales and the crowd, and Upgrade ----
let stallId = -1;
let stallAt = -Infinity;
const stallEl = document.getElementById("stall");
const stallCard = makeStallCard(document, stallEl, {
  onClose: () => closeStall(),
  onUpgrade: () => {
    const v = api.upgradeStall(stallId);
    flash = { line: v.line || "Upgraded", until: performance.now() + 1600, ok: v.ok };
    stallAt = -Infinity;
    frameStall(nowS());
  },
  onGrey: (why) => stallCard.say(why),
});
function openStall(id) {
  if (id < 0) return;
  closeCard();
  stallId = id;
  stallAt = -Infinity;
  stallEl.classList.remove("gone");
  frameStall(nowS());
}
function closeStall() {
  stallId = -1;
  stallEl.classList.add("gone");
}
/** The card's lines and its button four times a second, its bars every frame (they move with the clock); a stall that is removed shuts its card. */
function frameStall(t) {
  if (stallId < 0) return;
  if (t - stallAt > 0.25) {
    stallAt = t;
    const lines = api.stallLines(stallId);
    if (!lines.length) return closeStall();
    stallCard.setLines(lines);
    stallCard.setUpgrade(api.stallUpgrade(stallId));
  }
  stallCard.setBars(api.stallBars(stallId));
}
/** What a tap on art pixel (ax, ay) would find, for the shot scripts' aim: the guest, the stall (-1 for none). */
lf.tapFinds = (ax, ay) => ({ guest: api.guestAt(ax, ay), stall: api.stallAt(ax, ay), taken: api.tapAt(ax, ay) });
lf.stall = () => ({ open: stallId >= 0, id: stallId, words: stallId >= 0 ? stallCard.words() : [], bars: stallId >= 0 ? api.stallBars(stallId) : [] });
/** Every stall in the park: its sprite's name, where it stands (art pixels), how many wait at its counter and its machines' fills: a read for the shot scripts' aim, never a way to build. */
lf.stalls = () => {
  const rec = api.drawList({ x: -4000, y: -1000, w: 8000, h: 4000 });
  const out = [];
  for (let o = 0; o + RECORD <= rec.length; o += RECORD) {
    if (!/^stall_/.test(table.entries[rec[o]].name)) continue;
    const id = api.stallAt(rec[o + 1], rec[o + 2] - 20);
    const waiting = Number(api.stallLines(id).find((l) => l.startsWith("Waiting: "))?.slice(9));
    out.push({ name: table.entries[rec[o]].name, x: rec[o + 1], y: rec[o + 2], id, waiting, bars: api.stallBars(id) });
  }
  return out;
};
lf.popups = () => api.popups();
lf.card = () => ({ open: cardId >= 0, id: cardId, words: cardId >= 0 ? card.words() : [] });
lf.guestOnScreen = () => {
  const rec = api.drawList(camera.view(canvas.width, canvas.height, pixelRatio()));
  const out = [];
  for (let o = 0; o + RECORD <= rec.length; o += RECORD) if (/^guest_/.test(table.entries[rec[o]].name) && rec[o + 11] < 0) out.push({ name: table.entries[rec[o]].name, x: rec[o + 1], y: rec[o + 2] });
  return out;
};

// ---- the ghost: the tile the held tool is over, its picture half see-through, and the price or the sim's refusal ----
const prefetch = new Prefetch(api.barNames(), table.entries);
const GHOST_OK = "rgba(255, 255, 255, 0.28)";
const GHOST_NO = "rgba(214, 60, 60, 0.38)";
/** The chip tip under a finger, cleared when the finger lifts. A grey tap's reason stays in `chipWhy`. */
let chipTip = null;
let chipWhy = null;
const chips = makeChips(document, {
  build: () => { if (hands.wait) commitBuild({ x: hands.wait.x, y: hands.wait.y, turn: hands.wait.turn }); },
  turn: () => turnGhost(),
  back: () => { hands.takeBack(); chipWhy = null; flash = null; },
  grey: (why) => { chipWhy = why; },
});
document.body.append(chips.el);
for (const b of chips.buttons) {
  b.addEventListener("pointerdown", () => { chipTip = b.greyed || b.getAttribute("aria-label"); });
  const clearTip = () => { chipTip = null; };
  b.addEventListener("pointerup", clearTip);
  b.addEventListener("pointercancel", clearTip);
}
function drawGhost(ctx, view) {
  const g = hands.wait;
  if (!g || g.tool !== hands.tool) {
    chips.hide();
    chipWhy = null;
    return null;
  }
  const offer = canTurn(g.tool);
  const answer = turnAnswer(g.turn, offer ? api.nextTurn(g.tool, g.x, g.y, g.turn) : g.turn);
  if (answer.live) chipWhy = null;
  const lift = bob(performance.now());
  const { verdict: v, rec } = api.held(g.tool, g.x, g.y, g.turn, view);
  const d = diamond(g.x, g.y);
  ctx.save();
  ctx.beginPath();
  d.forEach(([px, py], i) => (i ? ctx.lineTo(px, py + lift) : ctx.moveTo(px, py + lift)));
  ctx.closePath();
  ctx.fillStyle = v.ok ? GHOST_OK : GHOST_NO;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = v.ok ? "#f4efe6" : "#d63c3c";
  ctx.stroke();
  ctx.restore();
  if (v.ok) {
    for (let o = 0; o + RECORD <= rec.length; o += RECORD) {
      const e = table.entries[rec[o]];
      sprites.ghost(ctx, { name: e.name, family: e.family, x: rec[o + 1], y: rec[o + 2] }, rec[o + 1], rec[o + 2] + lift);
    }
  }
  const root = getComputedStyle(document.documentElement);
  const top = parseFloat(root.getPropertyValue("--top-h")) || 48;
  const bottom = parseFloat(root.getPropertyValue("--bottom-h")) || 58;
  const trayH = trayEl.classList.contains("gone") ? 0 : parseFloat(root.getPropertyValue("--tray-h")) || 0;
  chips.place(lf.screenOf(g.x, g.y), v, performance.now() - g.at, offer, answer.live, { width: innerWidth, height: innerHeight, top, bottom: bottom + trayH });
  return null;
}

/**
 * The In marker, while Ride queue is held: a green outline on each ride's In tile, breathing, with a ring that spreads off it
 * (the In hut's green). Drawn in the overlay with the ghost; it never moves the view.
 */
function drawInMarks(ctx, t) {
  if (hands.tool === null) return;
  const tiles = inMarkers(hands.tool, api.inTiles());
  if (!tiles.length) return;
  const { ring, glow } = inPulse(t);
  ctx.save();
  ctx.lineJoin = "round";
  for (const { x, y } of tiles) {
    const c = diamond(x, y);
    const path = (k) => {
      const m = [(c[0][0] + c[2][0]) / 2, (c[1][1] + c[3][1]) / 2];
      ctx.beginPath();
      c.forEach(([px, py], i) => {
        const qx = m[0] + (px - m[0]) * k, qy = m[1] + (py - m[1]) * k;
        i ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy);
      });
      ctx.closePath();
    };
    const stroke = (k, alpha, w) => {
      path(k);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = w + 3; // a dark casing, so the green reads on green grass
      ctx.strokeStyle = IN_CASING;
      ctx.stroke();
      ctx.lineWidth = w;
      ctx.strokeStyle = IN_GREEN;
      ctx.stroke();
    };
    path(1);
    ctx.globalAlpha = 0.18 + 0.2 * glow;
    ctx.fillStyle = IN_GREEN;
    ctx.fill();
    stroke(1, 0.75 + 0.25 * glow, 4);
    stroke(1 + 0.7 * ring, 0.9 * (1 - ring), 3);
  }
  ctx.restore();
}

/** The panel's clock: "Time to draw" waits for every picture the view wants at any step (the first screen's, a look's). */
function showSharpening(t) {
  clock.frame(t, sprites.waiting());
}

// ---- the two bars under the top bar's text, both from the pool's own counts: a segment for every finished job (flashing when
// the fill is full), and the backlog's share of its peak ----
const tickEl = document.getElementById("tick");
const backlogFill = document.querySelector("#backlog i");
for (let i = 0; i < 20; i++) tickEl.append(document.createElement("b"));
const tickCells = [...tickEl.children];
const backlog = new Backlog();
let lastFinished = 0;
let batchPeak = 0; // the most queued in the latest batch, kept after it drains so the fill keeps its size
let wasEmpty = true;
let flashUntil = 0;
let shownTick = "";
let shownBacklog = -1;
function showBars(nowMs) {
  const width = backlog.read(pool.burst.have, pool.burst.of);
  if (pool.waiting > 0) {
    if (wasEmpty) batchPeak = 0;
    batchPeak = Math.max(batchPeak, pool.waiting);
    wasEmpty = false;
  } else wasEmpty = true;
  const segs = tickSegments(batchPeak || 20);
  const done = pool.finished;
  // A fill that has just filled flashes once, then starts again.
  if (done > lastFinished && done % segs === 0) flashUntil = nowMs + 150;
  lastFinished = done;
  const lit = nowMs < flashUntil ? segs : tickFilled(done, segs);
  const key = `${segs}:${lit}:${nowMs < flashUntil}`;
  if (key !== shownTick) {
    shownTick = key;
    tickCells.forEach((c, i) => {
      c.style.display = i < segs ? "" : "none";
      c.classList.toggle("on", i < lit);
    });
    tickEl.classList.toggle("flash", nowMs < flashUntil);
  }
  if (width !== shownBacklog) backlogFill.style.width = `${width * 100}%`, shownBacklog = width;
}

let shownMoney = "";
let shownGuests = "";
let shownQueue = "";
function showRows(verdict) {
  const m = api.moneyRow(), g = api.guestsRow();
  if (m !== shownMoney) moneyEl.textContent = shownMoney = m;
  if (g !== shownGuests) guestsEl.textContent = shownGuests = g;
  const l = queueRow(pool.waiting);
  if (l !== shownQueue) loadEl.textContent = shownQueue = l;
  let words = "";
  if (chipTip) words = chipTip;
  else if (hands.wait && chipWhy) words = chipWhy;
  else if (!hands.wait && flash && performance.now() < flash.until) words = flash.line;
  tip.textContent = words;
  tip.classList.toggle("gone", !words);
  tip.classList.toggle("no", false);
}

await pool.ready;
lf.readyMs = Math.round(nowS() * 1000);

// ---- the loop: sixty sim steps a second, a draw each frame ----
let last = performance.now();
let owed = 0;
let lastLog = 0;
let panelAt = 0;
function loop() {
  const tNow = performance.now();
  const dt = tNow - last;
  last = tNow;
  owed = Math.min(owed + dt / (1000 / 60), 12); // a long stall owes at most twelve steps, so it never spirals
  const steps = Math.floor(owed);
  let simMs = 0;
  if (steps) {
    if (speed) {
      const simAt = performance.now();
      api.step(steps * speed);
      simMs = performance.now() - simAt;
    }
    owed -= steps;
  }
  const view = camera.view(canvas.width, canvas.height, pixelRatio());
  pool.setView(view);
  const s = scale();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#14201a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(s, 0, 0, s, -view.x * s, -view.y * s);
  ctx.imageSmoothingEnabled = false;
  const t = nowS();
  const sceneAt = performance.now();
  scene.frame(ctx, view, t, { zoom: screenZoom(camera.zoom, devicePixelRatio), detail });
  split.sceneMs += performance.now() - sceneAt;
  split.frames++;
  drawPopups(ctx, api.popups());
  frameCard(t);
  frameStall(t);
  showSharpening(t);
  showBars(performance.now());
  workersPanel.frame(t);
  if (tray.open === TOOLS && t - panelAt > 0.25) {
    panelAt = t;
    panel.setStats({ ...sprites.cost(), wait: clock.seconds(t), busy: pool.working, total: pool.size });
    panel.setPerf(perfRows(frameLog.now()), chartPoints(frameLog, CHART_W, CHART_H));
  }
  drawInMarks(ctx, t);
  // Undo is grey (and its tap says why) while the sim holds nothing to take back.
  buildBar.undo.grey(api.undoReason());
  const verdict = drawGhost(ctx, view);
  showRows(verdict);
  if (scene.firstDoneAt !== null && !q.has("noprefetch")) for (const r of prefetch.take(true, view)) pool.request(r);

  if (frameLog.frames.length || dt < 1000) frameLog.push({ at: t, dt, sim: simMs, list: scene.stats.listMs, ground: scene.stats.groundMs, sprites: scene.stats.items, work: performance.now() - tNow });
  const busy = order.waiting() > 0 || pool.working > 0;
  if (frames.all.length || dt < 1000) {
    frames.all.push(dt);
    (busy ? frames.drawing : frames.idle).push(dt);
    for (const a of Object.values(frames)) if (a.length > 600) a.shift();
  }
  if (lf.firstScreenMs === null) lf.busyMax = Math.max(lf.busyMax, pool.working); // the most workers busy at once while the first screen draws
  if (lf.firstScreenMs === null && scene.firstDoneAt !== null) {
    lf.firstScreenMs = Math.round(scene.firstDoneAt * 1000);
    lf.firstNames = scene.first.length;
    console.log(`lf-first-screen ${lf.firstScreenMs} ms, ${lf.firstNames} names, ${pool.stats.drawn} drawn on ${workers} workers`);
  }
  if (lf.allSetMs === null && lf.firstScreenMs !== null && pool.settled()) {
    lf.allSetMs = Math.round(t * 1000);
    console.log(`lf-all-set ${lf.allSetMs} ms, ${pool.stats.drawn} drawn`);
  }
  lf.drawn = pool.stats.drawn;
  lf.missing = api.missing();
  if (showStats) overlay(t);
  if (showStats && t - lastLog > 2) {
    lastLog = t;
    console.log(`lf-stats ${JSON.stringify({ t: +t.toFixed(1), first: lf.firstScreenMs, allSet: lf.allSetMs, queued: order.waiting(), sketched: [...scene.sketched].map((n) => `${n}=${order.state(n)}`), drawn: pool.stats.drawn, cached: sprites.mem.size, spriteMs: +(pool.stats.ms / Math.max(1, pool.stats.drawn)).toFixed(1), frameMs: +mean(frames.all).toFixed(1), frameP95: +p95(frames.all).toFixed(1), frameWorst: +worst(frames.all).toFixed(1), drawingMs: +mean(frames.drawing).toFixed(1), drawingP95: +p95(frames.drawing).toFixed(1), drawingFrames: frames.drawing.length, tick: api.tick() })}`);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
