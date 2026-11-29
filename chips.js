// The waiting ghost's chips (live forge Task 34). The rule is the game's, read from
// `crates/app/src/build/confirm.rs` and written again here (decision 0020): three chips stand clear of the finger,
// the tick builds even inside the guard, Turn is offered for what turns, and the x takes the ghost back.
// Turn's picture is that file's block with an arrow over its corner, so it does not read as the view's turn.
// The tick and the x are this page's own pictures. Each chip acts once, so it has no lamp.

/** Tips the game already uses for these three chips. */
export const BUILD_TIP = "Build it";
export const TURN_TIP = "Turn";
export const BACK_TIP = "Take back";
/** A stall whose only path is the one it faces: Turn greys, and a tap says this (the game's shared status). */
export const NO_PATH = "No path";

/**
 * What a tap on Turn does. `next` is the quarter `turn_ghost` left the ghost facing. The same quarter means it
 * returned false: Turn cannot act now, so it greys and the tap says "No path".
 */
export function turnAnswer(now, next) {
  if (next === now) return { live: false, line: NO_PATH };
  return { live: true, line: null };
}

/** Four frames at 60 Hz, the game's chip ease. */
export const EASE_MS = 67;
/** The ghost breathes one art pixel over this span. */
export const BOB_MS = 1200;

/** Turn's picture: a block with an arrow over its corner (`confirm.rs` TURN). */
export const TURN = ["..#####..", ".#.....#.", "#.....###", "#......#.", "####.....", "####.....", "####....."];

/** The tick. Drawn here, not taken from the game's check. */
const TICK = [".........", "......#..", ".....##..", "#...##...", "##.##....", ".###.....", "..#......"];

/** The x. Drawn here. */
const X = [".........", ".#.....#.", "..#...#..", "...#.#...", "....#....", "...#.#...", "..#...#.."];

/** A stall or a ride. A bench, a path, a tree, Remove and the queue do not turn, so they are offered no Turn chip. */
const TURNS = new Set([1, 2, 6, 7, 8, 10, 11, 12]);

export function canTurn(tool) {
  return TURNS.has(tool);
}

/** 0 for the first half of the breath, -1 (one art pixel up) for the second. */
export function bob(nowMs) {
  const t = ((nowMs % BOB_MS) + BOB_MS) % BOB_MS;
  return t >= BOB_MS / 2 ? -1 : 0;
}

/**
 * How far the chips still sit from their place, in screen pixels. They ease in from the ghost's side:
 * from below when the row stands above it, from above when the top bar puts the row below it.
 */
export function easeOffset(ageMs, below) {
  const left = 1 - Math.min(1, Math.max(0, ageMs) / EASE_MS);
  const px = Math.round(left * 16);
  return below ? -px : px;
}

/**
 * Where the chip stack sits, in screen pixels. Above the tile, clear of the finger. Below it when that
 * would land under the top bar. `x` stays on the screen.
 */
export function chipAnchor(tile, { width, height, top = 48, bottom = 58 }) {
  const stack = 74;
  const gap = 28;
  const x = Math.min(width - 72, Math.max(72, tile.x));
  if (tile.y - gap - stack >= top) return { x, y: tile.y - gap, below: false };
  return { x, y: Math.min(height - bottom - stack, tile.y + gap), below: true };
}

function paint(canvas, rows) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const h = rows.length;
  const w = rows[0].length;
  canvas.width = w * 3;
  canvas.height = h * 3;
  ctx.fillStyle = "#f4efe6";
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rows[y][x] === "#") ctx.fillRect(x * 3, y * 3, 3, 3);
}

/** A chip that acts once: a picture, a tip, no lamp. Grey stays tappable and says why (`onGrey`) instead of acting. */
function pictureButton(doc, tip, rows, onTap, onGrey) {
  const b = doc.createElement("button");
  b.type = "button";
  b.className = "btn once";
  b.title = tip;
  b.picture = rows;
  b.greyed = null;
  b.setAttribute("aria-label", tip);
  const c = doc.createElement("canvas");
  c.className = "pic";
  b.append(c);
  if (typeof c.getContext === "function") paint(c, rows);
  b.grey = (why) => {
    b.greyed = why || null;
    b.classList.toggle("grey", b.greyed !== null);
    if (b.greyed) b.setAttribute("aria-disabled", "true");
    else if (typeof b.removeAttribute === "function") b.removeAttribute("aria-disabled");
  };
  b.addEventListener("click", (e) => {
    if (e && typeof e.stopPropagation === "function") e.stopPropagation();
    if (b.greyed) onGrey(b.greyed);
    else onTap();
  });
  return b;
}

/**
 * The three chips and the tag under them. `place` shows them over a screen point; `hide` takes them off.
 * `showTurn(false)` drops Turn (a path, a tree, Remove, the queue).
 */
export function makeChips(doc, taps) {
  const say = taps.grey || (() => {});
  const build = pictureButton(doc, BUILD_TIP, TICK, taps.build, say);
  const turn = pictureButton(doc, TURN_TIP, TURN, taps.turn, say);
  const back = pictureButton(doc, BACK_TIP, X, taps.back, say);
  const buttons = [build, turn, back];
  const row = doc.createElement("div");
  row.className = "row";
  row.append(...buttons);
  const tag = doc.createElement("div");
  tag.className = "tag";
  const el = doc.createElement("div");
  el.id = "ghost";
  el.className = "gone";
  el.append(row, tag);
  // `.btn` sets `display: flex`, which beats the `hidden` attribute, so a chip that is not offered also takes `.gone`.
  const showTurn = (on) => {
    turn.hidden = !on;
    const names = String(turn.className).split(/\s+/).filter((n) => n && n !== "gone");
    if (!on) names.push("gone");
    turn.className = names.join(" ");
  };
  const setTurn = (live) => { showTurn(true); turn.grey(live ? null : NO_PATH); };
  const setTag = (line, ok) => {
    tag.textContent = line || "";
    tag.className = ok ? "tag" : "tag no";
  };
  return {
    el,
    buttons,
    tag,
    showTurn,
    setTurn,
    setTag,
    place(screen, verdict, ageMs, offerTurn, turnLive, box) {
      const at = chipAnchor(screen, box);
      const shift = easeOffset(ageMs, at.below);
      el.classList.remove("gone");
      el.style.left = `${at.x}px`;
      el.style.top = `${at.y}px`;
      el.style.transform = `translate(-50%, ${at.below ? "0" : "-100%"}) translateY(${shift}px)`;
      showTurn(offerTurn);
      turn.grey(offerTurn && !turnLive ? NO_PATH : null);
      setTag(verdict.line, verdict.ok);
      build.grey(verdict.ok ? null : "no");
    },
    hide() {
      el.classList.add("gone");
    },
  };
}
