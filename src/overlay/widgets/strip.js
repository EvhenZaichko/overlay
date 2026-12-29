// The sim's own delta bar, redrawn: length is the gap to the reference lap, colour is what is happening to it now.
import { el, text, mix, isLight, paceColor } from '../dom.js';

const W = 460;
const CHIP = 66;
const FULL_COLOR = 0.1; // seconds won or lost per second that make the colour pure

/** -1 (slower, all the way left) to 1 (faster, all the way right). */
export const reach = (delta, span) => Math.max(-1, Math.min(1, -delta / span)) || 0;

/** Plain while the gap holds, greener while it shrinks, redder while it grows. */
export function tint(rate, { plain, go, stop }) {
  return mix(plain, rate < 0 ? go : stop, Math.min(1, Math.abs(rate) / FULL_COLOR) ** 0.7);
}

export function create(root, { settings: s }) {
  const colors = {
    plain: mix(s.colorBg, s.colorText, 0.85),
    ...(isLight(s.colorBg) ? { go: '#0d8a25', stop: '#cf1414' } : { go: '#12e02e', stop: '#ff2a2a' }),
  };
  colors.go = paceColor(s.colorGood, s.colorBg) || colors.go;
  colors.stop = paceColor(s.colorBad, s.colorBg) || colors.stop;
  const fill = el('i', 'fill');
  const ticks = [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].map((at) => {
    const tick = el('i', at % 0.5 ? 'tick' : 'tick half');
    tick.style.left = `${50 + at * 50}%`;
    return tick;
  });
  const chip = el('div', 'chip');
  root.append(el('div', 'track', [...ticks, fill, el('i', 'zero')]), chip);

  let rate = 0;
  return (d) => {
    if (!d) return;
    const { delta } = d;
    const at = delta === null ? 0 : reach(delta, d.span);
    rate = delta === null ? 0 : rate + (d.rate - rate) * 0.25; // without the flicker of a single frame
    root.style.setProperty('--c', tint(rate, colors));
    fill.className = `fill ${at < 0 ? 'left' : 'right'}`;
    fill.style.width = `${Math.abs(at) * (W / 2 - 5)}px`;
    const room = (W - CHIP) / 2;
    chip.style.transform = `translateX(${s.follow ? Math.max(-room, Math.min(room, at * (W / 2 - 5))) : 0}px)`;
    chip.className = `chip ${delta === null ? '' : delta > 0 ? 'behind' : 'ahead'}`;
    text(chip, delta === null ? '-.--' : `${delta > 0 ? '+' : '-'}${Math.abs(delta).toFixed(2)}`);
  };
}
