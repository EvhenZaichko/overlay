// How a push-to-pass chip looks, wherever it is shown.
import { text } from '../dom.js';

export function pushState(p) {
  if (p.sec <= 0) return 'spent';
  if (p.on) return p.sec < 20 ? 'on low' : 'on';
  return p.ready < 1 ? 'wait' : '';
}

/** `box` gets the colours, `value` the seconds; they may be the same element. */
export function drawPush(box, value, p) {
  box.style.display = p ? '' : 'none';
  if (!p) return;
  box.className = `push ${pushState(p)} ${p.unlimited ? 'free' : ''}`;
  box.style.setProperty('--ready', `${(p.ready * 100).toFixed(1)}%`);
  text(value, p.unlimited ? '∞' : `${Math.ceil(p.sec)}s`);
}
