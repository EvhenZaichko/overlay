'use strict';
// Whether a window of ours is wholly behind another program's, such as the sim: then nobody sees what it draws.
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const dwmapi = koffi.load('dwmapi.dll');
const GetWindow = user32.func('uintptr_t __stdcall GetWindow(uintptr_t h, uint32_t which)');
const GetWindowLongW = user32.func('int32_t __stdcall GetWindowLongW(uintptr_t h, int index)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(uintptr_t h, void *rect)');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t h, void *pid)');
const DwmGetWindowAttribute = dwmapi.func('int32_t __stdcall DwmGetWindowAttribute(uintptr_t h, uint32_t what, void *out, uint32_t size)');

const ABOVE = 3; // GW_HWNDPREV
const STYLE = -16;
const EX_STYLE = -20;
const VISIBLE = 0x10000000;
const MINIMIZED = 0x20000000;
const SEE_THROUGH = 0x80000 | 0x20; // layered, or lets the mouse through: something may show behind it
const CLOAKED = 14; // on another virtual desktop, or a store app put to sleep
const EDGE = 12; // a maximized window reaches 8 px beyond the screen, one without a frame does not

/** `a` hides all of `b`; both [left, top, right, bottom]. */
const hides = (a, b) => a[0] <= b[0] + EDGE && a[1] <= b[1] + EDGE && a[2] >= b[2] - EDGE && a[3] >= b[3] - EDGE;

const out = Buffer.alloc(16);
const rectOf = (h) => (GetWindowRect(h, out) ? [0, 4, 8, 12].map((i) => out.readInt32LE(i)) : null);

/** `handle` as BrowserWindow.getNativeWindowHandle() gives it. */
function covered(handle) {
  const own = Number(handle.readBigUInt64LE());
  const rect = rectOf(own);
  if (!rect) return false;
  let h = own;
  for (let i = 0; i < 1000; i++) { // windows may change places while we look
    h = Number(GetWindow(h, ABOVE));
    if (!h) return false;
    const style = GetWindowLongW(h, STYLE);
    if (!(style & VISIBLE) || style & MINIMIZED || GetWindowLongW(h, EX_STYLE) & SEE_THROUGH) continue;
    const r = rectOf(h);
    if (!r || !hides(r, rect)) continue;
    GetWindowThreadProcessId(h, out);
    if (out.readUInt32LE() === process.pid) continue;
    if (DwmGetWindowAttribute(h, CLOAKED, out, 4) === 0 && out.readUInt32LE()) continue;
    return true;
  }
  return false;
}

module.exports = { covered, hides };
