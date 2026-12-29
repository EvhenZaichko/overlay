import { svg } from '../overlay/dom.js';

const PATHS = {
  standings: 'M3 5h2M3 10h2M3 15h2M8 5h9M8 10h9M8 15h9',
  relative: 'M4 6h12M2 10h16M4 14h12M6 3v2M14 15v2',
  inputs: 'M3 17V9M8 17V4M13 17v-6M18 17V7',
  dash: 'M3 15a8 8 0 1 1 14 0M10 13l4-5',
  combo: 'M2 14a5 5 0 1 1 9 0M6.500 13l2-3M14 15V8M18 15V5',
  strip: 'M2 7h16v6H2ZM10 4v12M10 10h5',
  sectors: 'M2.500 6h4v8h-4ZM8 6h4v8h-4ZM13.500 6h4v8h-4Z',
  fuel: 'M4 17V4h7v13M3 17h9M6 7h3M11 9h2v5a1.500 1.500 0 0 0 3 0V7l-2-2',
  pit: 'M4 17h12M10 14V6M6 10l4 4l4-4M4 3h12',
  service: 'M12.5 3.5a4 4 0 0 0-3.7 5.5L3 14.8L5.2 17L11 11.2a4 4 0 0 0 5.5-3.7l-2.3 1.3l-2-2Z',
  weather: 'M6 12a3.5 3.5 0 1 1 .8-6.9a4.5 4.5 0 0 1 8.4 1.4a2.8 2.8 0 0 1-.2 5.5ZM7 14.5l-1 2.5M10.5 14.5l-1 2.5M14 14.5l-1 2.5',
  radar: 'M10 3v14M3 10h14M7.500 7h5v6h-5Z',
  flags: 'M5 18V3M5 4c4-2 6 2 11 0v8c-5 2-7-2-11 0',
  back: 'M12 4L6 10L12 16',
  overlays: 'M10 3L18 7.500L10 12L2 7.500ZM2.500 11.500L10 15.700L17.500 11.500',
  telemetry: 'M2.500 15l4-8l3.500 5l3-7l4.500 10M2.500 18h15',
  settings: 'M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4',
  search: 'M13 13l5 5M14.500 8.500a6 6 0 1 1-12 0a6 6 0 0 1 12 0Z',
  locked: 'M5 9h10v8H5ZM7 9V6a3 3 0 0 1 6 0v3',
  unlocked: 'M5 9h10v8H5ZM7 9V6a3 3 0 0 1 5.800-1',
  grip: 'M7.500 5v.01M12.500 5v.01M7.500 10v.01M12.500 10v.01M7.500 15v.01M12.500 15v.01',
  trash: 'M4 6h12M8 6V3.500h4V6M5.500 6l.8 11h7.400l.8-11M8.500 9v5M11.500 9v5',
  swap: 'M4 7h12l-3-3M16 13H4l3 3',
  play: 'M6 4L16 10L6 16Z',
  record: 'M17 10a7 7 0 1 1-14 0a7 7 0 0 1 14 0ZM12.500 10a2.500 2.500 0 1 1-5 0a2.500 2.500 0 0 1 5 0Z',
  eye: 'M2 10s3-5 8-5s8 5 8 5s-3 5-8 5s-8-5-8-5ZM12 10a2 2 0 1 1-4 0a2 2 0 0 1 4 0Z',
};

export function icon(name) {
  return svg('svg', { viewBox: '0 0 20 20', class: 'icon', 'aria-hidden': 'true' }, [svg('path', { d: PATHS[name] })]);
}
