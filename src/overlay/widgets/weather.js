import { el, svg, text } from '../dom.js';

const WET = ['', 'DRY', 'MOSTLY DRY', 'VERY LIGHTLY WET', 'LIGHTLY WET', 'MODERATELY WET', 'VERY WET', 'EXTREMELY WET'];
const UNITS = { kph: ['KPH', 3.6], mph: ['MPH', 2.23694], ms: ['m/s', 1] };
const CALM = 0.3; // m/s

const degrees = (v) => (v === null ? '-' : `${Math.round(v)}°`);

export function create(root, { settings: s }) {
  root.classList.add('panel');
  const lower = s.showWind || s.showTemps || s.showHumidity;
  const name = el('b');
  const trend = el('span');
  const steps = Array.from({ length: 6 }, () => el('i'));
  const rain = el('small');
  const allowed = el('em', '', 'WET TIRES ALLOWED');
  if (s.showWet || !lower) {
    root.append(el('div', 'wet', [el('div', '', [name, trend]), el('div', 'steps', steps), el('div', '', [rain, allowed])]));
  }

  // Your car from above; the arrow comes from where the wind does.
  const arrow = svg('g', {}, [svg('path', { d: 'M28 2v13M21.5 9.5L28 16l6.5-6.5', class: 'arrow' })]);
  const dial = svg('svg', { viewBox: '0 0 56 56' }, [
    svg('circle', { cx: 28, cy: 28, r: 25 }),
    svg('path', { d: 'M26 20h4l1.3 5v9l-1.3 2.5h-4l-1.3-2.5v-9zM22 22.5h2v4h-2zM32 22.5h2v4h-2zM22 31.5h2v4h-2zM32 31.5h2v4h-2z', class: 'car' }), arrow,
  ]);
  const speed = el('b');
  const [unit, factor] = UNITS[s.windUnit];
  const cell = (label) => {
    const value = el('b');
    return { value, node: el('div', 'cell', [value, el('small', '', label)]) };
  };
  const track = cell('Track');
  const air = cell('Air');
  const humidity = cell('Humidity');
  if (lower) {
    root.append(el('div', 'rest', [
      ...(s.showWind ? [el('div', 'wind', [dial, el('div', 'cell', [speed, el('small', '', unit)])])] : []),
      ...(s.showTemps ? [track.node, air.node] : []),
      ...(s.showHumidity ? [humidity.node] : []),
    ]));
  }

  return (d) => {
    if (!d) return;
    text(name, d.wetness === null ? '-' : WET[d.wetness]);
    text(trend, d.trend > 0 ? 'WETTER' : d.trend < 0 ? 'DRYING' : '');
    trend.className = d.trend > 0 ? 'wetter' : 'drier';
    steps.forEach((x, i) => { x.className = d.wetness !== null && i < d.wetness - 1 ? 'on' : ''; });
    const percent = Math.round((d.rain || 0) * 100);
    text(rain, d.rain > 0 ? `Rain ${Math.max(1, percent)}%` : 'No rain');
    rain.className = d.rain > 0 ? 'raining' : '';
    allowed.style.display = d.wetTires ? '' : 'none';

    const { wind } = d;
    const blows = !!wind && wind.speed >= CALM;
    text(speed, wind ? Math.round(wind.speed * factor) : '-');
    arrow.style.display = blows && wind.from !== null ? '' : 'none';
    if (blows && wind.from !== null) arrow.setAttribute('transform', `rotate(${((wind.from * 180) / Math.PI).toFixed(0)} 28 28)`);
    text(track.value, degrees(d.track));
    text(air.value, degrees(d.air));
    text(humidity.value, d.humidity === null ? '-' : `${Math.round(d.humidity * 100)}%`);
  };
}
