// Shared by overlay windows and the manager preview.
import { isLight, readable, standOut, paceColor } from './dom.js';

const modules = new Map();

export async function mount(root, id, { settings, size, edit = false, scale = settings.scale }) {
  if (!modules.has(id)) modules.set(id, import(`./widgets/${id}.js`));
  const { create } = await modules.get(id);
  root.className = `widget w-${id} ${settings.colorBg && isLight(settings.colorBg) ? 'light' : ''} ${settings.border === false ? 'rimless' : ''} ${settings.stripes ? 'stripes' : ''}`;
  root.style.setProperty('--bg-a', settings.background);
  // An empty value removes the property: the manager reuses one root for every overlay.
  root.style.setProperty('--bg', settings.colorBg || '');
  root.style.setProperty('--ink', settings.colorText || '');
  root.style.setProperty('--me', settings.colorMe || '');
  root.style.setProperty('--accent', settings.colorMe ? standOut(settings.colorMe, settings.colorBg) : '');
  const meInk = settings.colorMe ? readable(settings.colorText, settings.colorMe) : '';
  root.style.setProperty('--me-ink', meInk);
  root.style.setProperty('--me-name', settings.colorName || '');
  const flat = settings.shadow === false;
  // Dark digits on a light ground blur sooner than bright ones on a dark ground.
  const glow = (ground) => (flat ? '0%' : ground ? (isLight(ground) ? '35%' : '75%') : '');
  root.style.setProperty('--glow-a', glow(settings.colorBg));
  root.style.setProperty('--me-glow-a', glow(settings.colorMe));
  root.style.setProperty('--me-shade', flat || (meInk && !isLight(meInk)) ? 'transparent' : '');
  root.style.setProperty('--shade', flat || (settings.colorText && !isLight(settings.colorText)) ? 'transparent' : '');
  const good = paceColor(settings.colorGood, settings.colorBg);
  const bad = paceColor(settings.colorBad, settings.colorBg);
  for (const [name, value] of [['--go', good], ['--gain', good], ['--stop', bad], ['--loss', bad]]) root.style.setProperty(name, value);
  // The same signals on your row, whatever its colour.
  const onMine = (color) => (settings.colorMe ? standOut(color, settings.colorMe, 4) : '');
  root.style.setProperty('--me-gain', onMine(good || '#7bf06a'));
  root.style.setProperty('--me-loss', onMine(bad || '#ff6b63'));
  root.style.setProperty('--me-best', onMine('#d65cf0'));
  root.style.setProperty('--font', settings.font ? `'${settings.font}'` : '');
  root.style.setProperty('--fade', settings.opacity ?? '');
  root.style.setProperty('--r', settings.radius === undefined ? '' : `${settings.radius}px`);
  root.style.setProperty('--row', settings.rowHeight ? `${settings.rowHeight}px` : '');
  root.style.zoom = scale;
  root.style.width = `${size.w}px`;
  root.style.height = `${size.h}px`;
  root.replaceChildren();
  const draw = create(root, { settings, edit, scale });
  return { draw };
}
