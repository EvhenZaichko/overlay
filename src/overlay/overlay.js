import { mount } from './mount.js';

const id = new URLSearchParams(location.search).get('id');
const root = document.getElementById('root');
const frame = document.getElementById('frame');
let widget = null;

window.apex.onConfig(async ({ settings, size, title, edit }) => {
  document.body.classList.toggle('edit', edit);
  document.getElementById('label').textContent = title;
  widget = await mount(root, id, { settings, size, edit });
});
window.apex.onData((data) => { if (widget) widget.draw(data); });

frame.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  frame.setPointerCapture(e.pointerId);
  window.apex.startDrag(e.target.id === 'grip' ? 'scale' : 'move');
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  frame.addEventListener(type, () => window.apex.endDrag());
}
