'use strict';
// The next pit stop as it is ordered in the sim, and whether the fuel in it is enough.

const TIRES = [0x1, 0x2, 0x4, 0x8]; // left front, right front, left rear, right rear
const FUEL = 0x10;
const TEAROFF = 0x20;
const REPAIR = 0x40;
const WORKING = 1; // PlayerCarPitSvStatus
const DONE = 2;
const TROUBLE = { // what to do, and why the crew does not start
  100: ['Move right', 'too far left'], 101: ['Move left', 'too far right'], 102: ['Move back', 'too far forward'], 103: ['Move forward', 'too far back'],
  104: ['Straighten up', 'bad angle'], 105: ["Can't fix that", 'beyond repair'],
};
const SETTLES = 3; // seconds in which the sim itself fills in the order: on getting in, and after a stop
const CHECKERED = 5; // SessionState

const has = (mask, bit) => (mask & bit) !== 0;

/**
 * Enough fuel? Litres everywhere, laps from now. `toPit`: how far the box is, `reserve`: laps to have left at the end.
 * kind: none (no stop needed), much (more than needed), ok, tight (eats into the reserve), short,
 * more (a full tank does not reach the finish either), open (no finish to reach). Null while consumption is unknown.
 */
function fuelCheck({ level, usage, toGo, reserve, order, tank, toPit = 0 }) {
  if (!usage) return null;
  const atStop = Math.max(0, level - toPit * usage);
  if (toGo === null) return { kind: 'open', need: 0, lasts: Math.min(tank || Infinity, atStop + order) / usage };
  const total = Math.max(0, toGo - toPit) * usage;
  const margin = reserve * usage;
  const after = Math.min(tank || Infinity, atStop + order);
  const need = Math.max(0, total + margin - atStop);
  const spare = (after - total) / usage; // laps left at the finish, or missing
  const out = { need, lasts: after / usage, spare, lack: Math.max(0, total + margin - after) };
  if (need < 0.05) return { ...out, kind: order > 0.05 ? 'much' : 'none' };
  if (tank && total > tank) {
    const stops = (fuel) => Math.ceil((total - fuel) / tank - 1e-6);
    out.stops = stops(after);
    if (out.stops <= stops(tank)) return { ...out, kind: 'more' };
    return { ...out, kind: 'short' };
  }
  if (out.lack < 0.05 || after === tank) return { ...out, kind: after - total - margin > 2 * usage ? 'much' : 'ok' };
  return { ...out, kind: spare >= 0 ? 'tight' : 'short' };
}

class PitOrder {
  constructor() {
    this.restart();
  }

  restart() {
    this.key = null;
    this.changedAt = null;
    this.quiet = null; // until then a change is not yours
    this.served = null; // { flags, fuel, level }, all that was ordered, from the first work on the car to the pit exit
  }

  /** The sim empties the order while it is carried out, and restores it once the car is out of the pits. */
  update(t) {
    if (t.PitSvFlags === undefined) return;
    if (!t.IsOnTrack) {
      this.restart(); // all zeros without a driver
      return;
    }
    const { served } = this;
    if (!t.OnPitRoad) this.served = null;
    else if (t.PlayerCarPitSvStatus === WORKING) {
      this.served = {
        flags: t.PitSvFlags | (served ? served.flags : 0), fuel: Math.max(t.PitSvFuel || 0, served ? served.fuel : 0), level: served ? served.level : t.FuelLevel,
      };
    }
    if (t.OnPitRoad || this.key === null) this.quiet = t.SessionTime + SETTLES;

    const auto = !!t.dpFuelAutoFillActive; // the sim reckons the amount itself, so it is no change of yours
    const key = [
      auto ? t.PitSvFlags & ~FUEL : t.PitSvFlags, auto ? 'auto' : t.PitSvFuel, t.PitSvTireCompound, t.PitSvLFP, t.PitSvRFP, t.PitSvLRP, t.PitSvRRP,
    ].join();
    if (key !== this.key && t.SessionTime >= this.quiet && t.SessionState < CHECKERED) this.changedAt = t.SessionTime;
    this.key = key;
  }

  view(t) {
    const { served } = this;
    const flags = t.PitSvFlags;
    const state = (bit) => (has(flags, bit) ? 'on' : served && has(served.flags, bit) ? 'done' : '');
    const status = t.PlayerCarPitSvStatus;
    const repairs = (t.PitRepairLeft || 0) > 0;
    return {
      tires: TIRES.map(state), tearoff: state(TEAROFF), repair: state(REPAIR),
      fuel: served ? (has(served.flags, FUEL) ? served.fuel : 0) : has(flags, FUEL) || t.dpFuelAutoFillActive ? t.PitSvFuel || 0 : 0,
      fuelDone: state(FUEL) === 'done',
      auto: !!t.dpFuelAutoFillActive,
      trouble: TROUBLE[status] || null,
      status: status === DONE || (served && !flags && !repairs && status !== WORKING) ? 'done' : status === WORKING ? 'working' : null,
      changed: this.changedAt === null ? null : t.SessionTime - this.changedAt,
    };
  }
}

module.exports = { PitOrder, fuelCheck };
