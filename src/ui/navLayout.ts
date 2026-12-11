// The header: one card with the brand at the left of the top lane and the page links at the right
// of a second lane, under it. The project tabs start in the second lane, under the brand, and
// climb a curve into the top lane, where they run on over the links. Each tab turns with the curve
// where it sits. Where the tabs don't fit that way, the links go back up to the top lane and the
// tabs lie flat in the second lane, wrapping onto more rows as needed (the card loses `is-curved`).
//
// No box takes that shape, so the card is a path: its glass is clipped to it, and an SVG draws its
// outline and shadow. Everything is placed again whenever the card, a tab or the links change size.

/** Lane height (the top lane's, and each row of tabs'), px, from the card's `--lane`. */
const LANE_GAP = 48; // between the lanes' middles
const CLIMB = 260; // how far across the tabs take to rise from one lane to the other
const INSET = 16; // between the card's left edge and the brand or the first tab
const CLEAR = 16; // kept free between the tabs and the brand or the links
const GAP = 2; // between neighbouring tabs at least...
const MAX_GAP = 16; // ...and at most, when there's room to spread them over
const CORNER = 24;
const DROP = 96; // how far across the bottom edge takes to drop back down to the second lane for the links
const SHELF = 120; // kept, where there's room, between the top of the climb and that drop

export interface Placement { x: number; y: number; angle: number } // middle, and turn in radians

export interface NavLayout {
  placements: Placement[];
  /** Whether the tabs lie flat, with the links in the top lane. */
  flat: boolean;
  /** Where the bottom edge bends up, px across (null where it doesn't), and the edge itself, left to right. */
  climb: [number, number] | null;
  edge: string;
  /** Where the last tab ends, px across. */
  end: number;
  /** The card's outline, and its height. */
  path: string;
  height: number;
}

/**
 * Lays out items of `widths` in a card `width` wide, with the brand ending at `brandRight` and the
 * links starting at `linksLeft` (in the second lane on the curve, in the top lane when flat); `lane`
 * is the top lane's height.
 */
export function layoutNav(width: number, lane: number, brandRight: number, linksLeft: number, widths: number[]): NavLayout {
  if (!widths.length) return flat(width, lane, widths); // phones: no tabs, one lane
  const tight = curved(width, lane, brandRight, linksLeft, widths, GAP);
  if (!tight) return flat(width, lane, widths);
  // Spread the room left at the end of the top lane over the gaps between the tabs.
  const spare = width - INSET - tight.end;
  const gap = GAP + Math.min(MAX_GAP - GAP, spare / Math.max(1, widths.length - 1));
  return curved(width, lane, brandRight, linksLeft, widths, gap) ?? tight;
}

const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

function curved(width: number, lane: number, brandRight: number, linksLeft: number, widths: number[], gap: number): NavLayout | null {
  const top = lane / 2;
  const low = top + LANE_GAP;
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  // The climb sits in the middle of the row, but late enough that the tabs reach the top lane
  // clear of the brand, and early enough that they're up before the links, a shelf short of them
  // where there's room.
  const dropStart = linksLeft - CLEAR - DROP;
  const centred = INSET + total / 2 - CLIMB / 2;
  const earliest = brandRight + CLEAR - 0.75 * CLIMB;
  const latest = linksLeft - CLEAR - CLIMB;
  if (earliest > latest) return null;
  const start = Math.min(latest, Math.max(earliest, Math.min(centred, dropStart - SHELF - CLIMB)));
  const y = (x: number) => low + (top - low) * smooth((x - start) / CLIMB);

  // Distance along the curve at each whole x, to set the tabs out by length along it.
  const along = [0];
  for (let x = 1; x <= width; x++) along.push(along[x - 1] + Math.hypot(1, y(INSET + x) - y(INSET + x - 1)));
  const xAt = (s: number) => {
    let i = along.findIndex((d) => d >= s);
    if (i < 0) return null; // runs off the card
    if (i === 0) return INSET;
    return INSET + i - 1 + (s - along[i - 1]) / (along[i] - along[i - 1]);
  };

  const placements: Placement[] = [];
  let s = 0;
  let last = INSET;
  for (const w of widths) {
    const x = xAt(s + w / 2);
    const end = xAt(s + w);
    if (x === null || end === null || end > width - INSET) return null;
    placements.push({ x, y: y(x), angle: Math.atan2(y(x + 1) - y(x - 1), 2) });
    last = end;
    s += w + gap;
  }

  // The bottom edge runs half a lane under the tabs' curve, and never above the top lane's bottom,
  // then drops back down to take in the links.
  const deep = low + lane / 2;
  const drop = (x: number) => lane + (deep - lane) * smooth((x - dropStart) / DROP);
  const bottom = (x: number) => Math.max(lane, y(x) + lane / 2, drop(x));
  const x0 = 0, x1 = width, R = CORNER;
  const f = (n: number) => n.toFixed(1);
  let path = `M${R} 0H${f(x1 - R)}A${R} ${R} 0 0 1 ${f(x1)} ${R}V${f(deep - R)}A${R} ${R} 0 0 1 ${f(x1 - R)} ${f(deep)}`;
  const edge: [number, string][] = [];
  for (let x = x1 - R; x > x0 + R; x -= 4) edge.push([x, `${f(x)} ${f(bottom(x))}`]);
  const left = bottom(x0);
  path += edge.map(([, p]) => `L${p}`).join('') + `L${R} ${f(left)}A${R} ${R} 0 0 1 0 ${f(left - R)}V${R}A${R} ${R} 0 0 1 ${R} 0Z`;
  return {
    placements, flat: false, end: last, path, height: deep,
    climb: [start, start + CLIMB],
    // The accent's edge stops where the edge drops for the links.
    edge: `M${R} ${f(left)}` + edge.reverse().filter(([x]) => x < dropStart).map(([, p]) => `L${p}`).join(''),
  };
}

function flat(width: number, lane: number, widths: number[]): NavLayout {
  const placements: Placement[] = [];
  let x = INSET;
  let y = lane / 2 + LANE_GAP;
  let end = INSET;
  for (const w of widths) {
    if (x + w > width - INSET && x > INSET) {
      x = INSET;
      y += LANE_GAP - 8;
    }
    placements.push({ x: x + w / 2, y, angle: 0 });
    end = Math.max(end, x + w);
    x += w + GAP;
  }
  const height = widths.length ? y + lane / 2 : lane;
  const R = Math.min(CORNER, height / 2);
  const path = `M${R} 0H${width - R}A${R} ${R} 0 0 1 ${width} ${R}V${height - R}A${R} ${R} 0 0 1 ${width - R} ${height}`
    + `H${R}A${R} ${R} 0 0 1 0 ${height - R}V${R}A${R} ${R} 0 0 1 ${R} 0Z`;
  return { placements, flat: true, end, path, height, climb: null, edge: '' };
}

/** Keeps the header laid out (see the top of this file). The tabs hear `nav-layout` after each pass. */
export function trackNav(card: HTMLElement): void {
  const brand = card.querySelector<HTMLElement>('.nav__brand')!;
  const tabs = card.querySelector<HTMLElement>('.tabs')!;
  const tray = card.querySelector<HTMLElement>('.nav__tray')!;
  const glass = card.querySelector<HTMLElement>('.nav__glass')!;
  const paths = card.querySelectorAll<SVGPathElement>('.nav__shadow, .nav__outline');
  const accent = card.querySelector<SVGPathElement>('.nav__accent')!;
  const fade = card.querySelector<SVGLinearGradientElement>('#nav-accent-fade')!;
  let queued = false;
  // The tabs keep clear of the links at their widest, so they don't move as a link eases out of
  // the tray and back (see main.ts) or flip between the curve and the flat row.
  let widest = { width: 0, tray: 0 };
  const update = () => {
    queued = false;
    const width = card.clientWidth;
    if (widest.width !== width) widest = { width, tray: 0 };
    widest.tray = Math.max(widest.tray, tray.offsetWidth);
    const lane = parseFloat(getComputedStyle(card).getPropertyValue('--lane')) || 56;
    const items = [...tabs.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains('tabs__marker'));
    const shown = getComputedStyle(tabs).display !== 'none';
    const { placements, flat, path, height, climb, edge } = layoutNav(
      width, lane, brand.offsetLeft + brand.offsetWidth, tray.offsetLeft + tray.offsetWidth - widest.tray, shown ? items.map((el) => el.offsetWidth) : [],
    );
    placements.forEach(({ x, y, angle }, i) => {
      const el = items[i];
      el.style.transform = `translate(${(x - el.offsetWidth / 2).toFixed(1)}px, ${(y - el.offsetHeight / 2).toFixed(1)}px) rotate(${angle.toFixed(4)}rad)`;
    });
    card.classList.toggle('is-curved', !flat);
    card.style.height = `${height}px`;
    for (const p of paths) p.setAttribute('d', path);
    showAccent(accent, fade, edge, climb, width);
    glass.style.clipPath = `path('${path}')`;
    tabs.dispatchEvent(new Event('nav-layout'));
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };
  const observer = new ResizeObserver(queue);
  for (const el of [card, brand, tray, ...tabs.children]) observer.observe(el);
  new MutationObserver(() => {
    for (const el of tabs.children) observer.observe(el);
    queue();
  }).observe(tabs, { childList: true });
  update();
}

/** How far the accent tapers into the outline beyond each end of the climb, px. */
const ACCENT_TAPER = 110;

/** Lines the bottom edge in red along the climb, tapering out beyond it (none without a climb). */
function showAccent(accent: SVGPathElement, fade: SVGLinearGradientElement, edge: string, climb: [number, number] | null, width: number): void {
  accent.setAttribute('d', climb ? edge : '');
  if (!climb) return;
  fade.setAttribute('x2', String(width));
  const [from, to] = climb;
  const stops = [from - ACCENT_TAPER, from + 0.25 * (to - from), to - 0.25 * (to - from), to + ACCENT_TAPER];
  fade.querySelectorAll('stop').forEach((stop, i) => stop.setAttribute('offset', String(Math.min(1, Math.max(0, stops[i] / width)))));
}
