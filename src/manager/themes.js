// Ready-made looks. A theme sets the keys below in every overlay; what it leaves out goes back to the default.
// "Your color", the pedal colours and the size stay as chosen.
const KEYS = ['colorBg', 'colorText', 'background', 'font', 'shadow', 'border', 'radius'];

export const THEMES = [
  ['Black', {}],
  ['Carbon', { colorBg: '#1b1c20', background: 0.95, radius: 2, font: 'Bahnschrift' }],
  ['Midnight', { colorBg: '#0a1533', colorText: '#e6edff', radius: 10 }],
  ['Racing green', { colorBg: '#0a2018', colorText: '#f4efdc', background: 0.95, radius: 4 }],
  ['Glass', { colorBg: '#101216', background: 0.45, border: false, radius: 14 }],
  ['Paper', { colorBg: '#eceef1', colorText: '#15161a', background: 0.95, shadow: false }],
  ['Terminal', { colorBg: '#000000', colorText: '#9dffb0', background: 1, font: 'Consolas', shadow: false, radius: 0 }],
];

/** The options of an overlay a theme decides on. The radar has no panel: its one colour is your car. */
const themed = (w) => (w.id === 'radar' ? [] : w.options.filter((o) => KEYS.includes(o.key)));

/** What `theme` sets in overlay `w`, within what the overlay allows. */
export function themeFor(w, theme) {
  return Object.fromEntries(themed(w).map((o) => {
    const v = theme[o.key] ?? o.value;
    return [o.key, o.type === 'range' ? Math.min(o.max, Math.max(o.min, v)) : v];
  }));
}

/** What the overlay has now, to go back to. */
export const themeNow = (w, settings) => Object.fromEntries(themed(w).map((o) => [o.key, settings[o.key]]));

/** The name of the theme all overlays follow, or null. */
export function activeTheme(catalogue, widgets) {
  const found = THEMES.find(([, t]) => catalogue.every((w) => Object.entries(themeFor(w, t)).every(([k, v]) => widgets[w.id][k] === v)));
  return found ? found[0] : null;
}
