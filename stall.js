// A stall's card on a tap (plan 2026-11-27-stalls-that-serve, Task 21; Blaine, 2026-11-28: "I would love for the demo to have the wait times, upgradables and
// queue previews for the stalls"). With no tool held, a tap on a stall opens it: the stall's name as its title, its level, one bar for each machine
// (Grill, then Grill 2 after the upgrade) filling over its order's time and starting again with the next, how much it sold of what its windows can
// serve, who is waiting at its counter, and the Upgrade button. The words come from the park (`park/src/stall_card.rs`, the game's own); this module builds
// the card and moves the bars. The look of a bar is the Workers panel's (`.wbar` and `.wfill`), the game's stall window's own bar. The Upgrade button acts
// once, so it has no lamp (`onceButton`), and it greys, never vanishes, with the sim's reason on a tap (CLAUDE.md, "One look per kind of button").
// Only DOM calls the node tests' small fake document gives.
import { onceButton } from "./bar.js";

/** The card's button that shuts it: it acts once, so it has no lamp. */
export const CLOSE = "Close";
/** The word over a bar whose machine has nothing on it (the game's shared status). */
export const IDLE = "Idle";

/** A bar's fill as a style width, whole percent of its well: nothing for a machine with nothing on it. */
export const barWidth = (fill) => `${Math.round(Math.max(0, Math.min(1, fill ?? 0)) * 100)}%`;

const labelOf = (button) => button.firstChild ?? button.children?.[0];

/** Builds the card in `parent` (hidden until shown). `onClose()` is a tap on Close, `onUpgrade()` a tap on Upgrade, `onGrey(reason)` a tap on it while it is grey. */
export function makeStallCard(doc, parent, { onClose, onUpgrade, onGrey = () => {} }) {
  const div = (cls) => {
    const d = doc.createElement("div");
    d.className = cls;
    return d;
  };
  const title = div("cardtitle");
  const level = div("stat");
  const barsEl = div("wlist");
  const rest = div("cardrows");
  const done = div("stat thought");
  const upgrade = onceButton(doc, "Upgrade", () => onUpgrade(), (why) => onGrey(why));
  const tip = div("stat tipline");
  const close = onceButton(doc, CLOSE, () => onClose());
  const buttons = div("row actions");
  buttons.append(upgrade, close);
  parent.append(title, level, barsEl, rest, done, buttons, tip);
  let bars = [];
  let divs = [];
  let hasLevel = true;
  const set = (el, text) => {
    if (el.textContent !== text) el.textContent = text;
  };
  return {
    upgrade,
    close,
    /** Its lines (`stall_card.rs`): its name, its level when it has one, then the rows after the bars. Rewrites only what changed. */
    setLines(lines) {
      const [name = "", ...more] = lines;
      set(title, name);
      const top = more.length && /^Level: /.test(more[0]) ? more[0] : null;
      hasLevel = top !== null;
      set(level, top ?? "");
      const others = top === null ? more : more.slice(1);
      if (others.length !== divs.length) {
        divs = others.map((t) => {
          const d = div("stat");
          d.textContent = t;
          return d;
        });
        rest.replaceChildren(...divs);
        return;
      }
      others.forEach((t, i) => set(divs[i], t));
    },
    /** The machines' bars, `{name, fill}` each (`fill` 0 to 1, null for Idle), called every frame so a bar moves with the clock. */
    setBars(list) {
      if (list.length !== bars.length || list.some((b, i) => b.name !== bars[i].name)) {
        bars = list.map((b) => {
          const name = div("wname");
          name.textContent = b.name;
          const fill = div("wfill");
          if (!fill.style) fill.style = {}; // the tests' small fake document has none
          const well = div("wbar");
          well.append(fill);
          const idle = div("widle");
          const row = div("wrow");
          row.append(name, well, idle);
          return { name: b.name, row, fill, idle };
        });
        barsEl.replaceChildren(...bars.map((b) => b.row));
      }
      list.forEach((b, i) => {
        const w = barWidth(b.fill);
        if (bars[i].fill.style.width !== w) bars[i].fill.style.width = w;
        set(bars[i].idle, b.fill === null ? IDLE : "");
      });
    },
    /**
     * The upgrade (`stallUpgrade`): a button with its words, its tip under it (what it adds and what it costs), grey with the sim's reason; or, once both are
     * bought, the sentence of what the stall is now in the button's place; or nothing for a stall that has no levels.
     */
    setUpgrade(u) {
      const has = !!u && u.label !== undefined;
      upgrade.classList.toggle("gone", !has);
      done.classList.toggle("gone", !(u && u.done));
      set(done, u?.done ?? "");
      if (has) {
        set(labelOf(upgrade), u.label);
        upgrade.grey(u.grey);
        set(tip, u.tip);
      } else {
        set(tip, "");
      }
    },
    /** A sentence in the tip's place for a moment: why a grey Upgrade did not act. */
    say(text) {
      set(tip, text);
    },
    /** Every line the card shows, in order (title first, the bars' names among them), for the tests and the shot scripts. */
    words() {
      const out = [title.textContent];
      if (hasLevel) out.push(level.textContent);
      bars.forEach((b) => out.push(b.name + (b.idle.textContent ? ` ${b.idle.textContent}` : "")));
      out.push(...divs.map((d) => d.textContent));
      if (done.textContent) out.push(done.textContent);
      if (tip.textContent) out.push(tip.textContent);
      return out;
    },
  };
}
