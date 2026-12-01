// Shows and hides an element (its `hidden` attribute) with an animation: it fades while the space
// it takes eases open or shut, gap and all, so what's around it moves smoothly instead of jumping.
// With reduced motion, or where it can't be seen anyway, it shows and hides at once.

const DURATION = 260; // ms
const EASE = 'cubic-bezier(0.2, 0.7, 0.2, 1)'; // --ease in base.css

/**
 * The direction the element takes space in: 'block' for a row of a column (the default),
 * 'inline' for an item in a row, which then needs a box of its own (not `display: inline`).
 */
export type Axis = 'block' | 'inline';

const SIDES: Record<Axis, { size: 'height' | 'width'; start: string; end: string; gap: 'rowGap' | 'columnGap' }> = {
  block: { size: 'height', start: 'Top', end: 'Bottom', gap: 'rowGap' },
  inline: { size: 'width', start: 'Left', end: 'Right', gap: 'columnGap' },
};

const running = new WeakMap<HTMLElement, { animation: Animation; shown: boolean; overflow: string }>();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export function reveal(el: HTMLElement, shown: boolean, axis: Axis = 'block'): void {
  const current = running.get(el);
  if ((current ? current.shown : !el.hidden) === shown) return;
  // Mid-way, it carries on from where it has got to.
  const from = current ? frame(el, axis) : null;
  const overflow = current?.overflow ?? el.style.overflow;
  current?.animation.cancel();
  running.delete(el);
  const parent = el.parentElement;
  if (reducedMotion.matches || !parent || parent.getClientRects().length === 0) {
    el.style.overflow = overflow;
    el.hidden = !shown;
    return;
  }

  el.hidden = false;
  const open = frame(el, axis);
  const shut = shutFrame(el, axis, open);
  el.style.overflow = 'hidden';
  const animation = el.animate([from ?? (shown ? shut : open), shown ? open : shut], { duration: DURATION, easing: EASE, fill: 'forwards' });
  running.set(el, { animation, shown, overflow });
  animation.onfinish = () => {
    running.delete(el);
    el.hidden = !shown;
    el.style.overflow = overflow;
    animation.cancel();
  };
}

/** Its size, padding, border, leading margin and opacity along `axis`, as laid out now. */
function frame(el: HTMLElement, axis: Axis): Keyframe {
  const { size, start, end } = SIDES[axis];
  const style = getComputedStyle(el);
  const keyframe: Keyframe = { [size]: style[size], opacity: style.opacity, [`margin${start}`]: style.getPropertyValue(`margin-${start.toLowerCase()}`) };
  for (const side of [start, end]) {
    keyframe[`padding${side}`] = style.getPropertyValue(`padding-${side.toLowerCase()}`);
    keyframe[`border${side}Width`] = style.getPropertyValue(`border-${side.toLowerCase()}-width`);
  }
  return keyframe;
}

/** Taking no space: no size, padding or border, and a margin that takes back the parent's gap. */
function shutFrame(el: HTMLElement, axis: Axis, open: Keyframe): Keyframe {
  const { size, start, end, gap } = SIDES[axis];
  const parent = getComputedStyle(el.parentElement!);
  const spaced = /flex|grid/.test(parent.display) ? parseFloat(parent[gap]) || 0 : 0;
  const keyframe: Keyframe = { ...open, [size]: '0px', opacity: 0, [`margin${start}`]: `${-spaced}px` };
  for (const side of [start, end]) keyframe[`padding${side}`] = keyframe[`border${side}Width`] = '0px';
  return keyframe;
}
