'use strict';
// What a race was like, kept after it for the Races page: every lap of yours, where you started and finished,
// and the result of your class. Taken from what the engine works out for the overlays anyway.
const fs = require('fs');
const path = require('path');
const { stamp } = require('./recorder');

const VERSION = 1;
const SUFFIX = '.race.json';
const RACING = 4; // SessionState
const WAIT = 3; // seconds in which the sim gives the time of a lap after its end
const EVERY = 2; // seconds between two looks at the standings
const SETTLED = 5; // seconds after your finish in which the places behind you fill in

const safe = (s) => String(s).replace(/[^\w-]+/g, '_').slice(0, 60);

class RaceLog {
  /** `onReport`: called with the report of a race when you have finished it, and again when it is over for good. */
  constructor(onReport) {
    this.onReport = onReport;
    this.race = null;
  }

  /** The sim has closed, or the program does: what there is of the race is all there will be. */
  restart() {
    this.close();
  }

  close() {
    const { race } = this;
    this.race = null;
    if (race && race.laps.length && race.told !== race.laps.length + race.seen) this.onReport(this.report(race));
  }

  /** After every frame the engine was given. `now`: the clock of the PC. */
  update(engine, now = Date.now()) {
    if (!engine.ready) return;
    const { t } = engine;
    if (this.race && (t.SessionNum !== this.race.num || t.SessionTime < this.race.time - 1)) this.close();
    if (!engine.isRace || !(t.SessionState >= RACING) || t.IsReplayPlaying) return;
    const { me } = engine.field();
    if (!me) return;
    const first = !this.race;
    const start = (engine.grid ? engine.grid.places : engine.info.qualified).get(me.idx);
    const r = this.race ||= {
      num: t.SessionNum, at: now, time: t.SessionTime, laps: [], lap: null, fuel: null, incidents: t.PlayerCarMyIncidentCount || 0, pit: false,
      pending: null, last: t.LapLastLapTime, start: start > 0 ? start : null, doneAt: null, told: -1, seen: 0, looked: -Infinity, facts: null,
    };
    r.time = t.SessionTime;

    if (r.pending && t.LapLastLapTime !== r.pending.before) { // the time of the lap that ended a moment ago
      r.pending.lap.time = t.LapLastLapTime > 0 ? +t.LapLastLapTime.toFixed(4) : null;
      r.pending = null;
    } else if (r.pending && t.SessionTime > r.pending.until) r.pending = null;

    if (t.IsOnTrack && t.Lap >= 0) {
      if (t.OnPitRoad) r.pit = true;
      if (r.lap !== null && t.Lap === r.lap + 1) {
        if (r.lap >= 1) { // lap 0 is the way from the grid to the line
          const used = r.fuel !== null && t.FuelLevel !== undefined ? r.fuel - t.FuelLevel : null;
          const lap = {
            n: r.lap, time: null, pos: me.classPos, fuel: used !== null && used > 0 && !r.pit ? +used.toFixed(3) : null,
            incidents: Math.max(0, (t.PlayerCarMyIncidentCount || 0) - r.incidents), pit: r.pit,
          };
          r.laps.push(lap);
          r.pending = { lap, before: r.last, until: t.SessionTime + WAIT };
        }
        Object.assign(r, { fuel: t.FuelLevel ?? null, incidents: t.PlayerCarMyIncidentCount || 0, pit: !!t.OnPitRoad });
      } else if (r.lap === null || t.Lap !== r.lap) Object.assign(r, { fuel: t.FuelLevel ?? null }); // got in, or was moved
      r.lap = t.Lap;
    }
    r.last = t.LapLastLapTime;

    // The standings are looked at while the race is still the one the engine knows.
    if (first || t.SessionTime - r.looked >= EVERY) {
      r.looked = t.SessionTime;
      r.facts = this.look(engine, me);
    }
    if (engine.finish.has(me.idx)) r.doneAt ??= t.SessionTime;
    if (r.doneAt !== null && t.SessionTime - r.doneAt >= SETTLED && r.told < 0 && !r.pending) {
      r.facts = this.look(engine, me);
      r.seen = 1; // told once at the finish; again at the end only if more laps came
      r.told = r.laps.length + r.seen;
      this.onReport(this.report(r));
    }
  }

  /** What the engine knows of the race right now. */
  look(engine, me) {
    const { t, info } = engine;
    const { classes } = engine.field();
    const mine = classes.find((g) => g.id === me.classId);
    const deltas = engine.iRatingDeltas();
    const { sof } = engine.meta();
    return {
      track: { id: String(info.trackId), name: info.trackName }, car: me.car, className: me.className,
      finished: engine.finish.has(me.idx), place: me.classPos, cars: mine.cars.length, sof, iRating: me.iRating, forecast: deltas.get(me.idx) ?? null,
      incidents: (info.teamRacing ? t.PlayerCarTeamIncidentCount : t.PlayerCarMyIncidentCount) || 0, incidentLimit: info.incidentLimit,
      field: mine.cars.map((c, i) => ({
        pos: i + 1, name: c.name, number: c.number, iRating: c.iRating, best: c.best ? +c.best.toFixed(4) : null, me: c === me, forecast: deltas.get(c.idx) ?? null,
        laps: Math.max(0, Math.floor((engine.raced(c.idx) ?? 1) - 1)), out: c.pct === null,
      })),
    };
  }

  report(r) {
    const { facts } = r;
    const times = r.laps.map((l) => l.time).filter((v) => v > 0);
    const clean = r.laps.filter((l) => l.time > 0 && !l.pit && l.n > 1).map((l) => l.time); // the first lap is timed from the green light
    const fuel = r.laps.map((l) => l.fuel).filter((v) => v > 0);
    const mean = (list) => (list.length ? +(list.reduce((a, b) => a + b, 0) / list.length).toFixed(4) : null);
    return {
      version: VERSION, at: Math.round(r.at), ...facts, start: r.start, laps: r.laps.map((l) => ({ ...l })),
      best: times.length ? Math.min(...times) : null, average: mean(clean), fuelPerLap: mean(fuel),
      stops: r.laps.filter((l, i) => l.pit && !(i && r.laps[i - 1].pit)).length, // the lap out of the pits is the same stop
    };
  }
}

/** The reports on disk: a small file each. */
class RaceStore {
  constructor(dir) {
    this.dir = dir;
    this.known = null; // id -> report
  }

  static idOf(report) {
    return `${stamp(new Date(report.at))} ${safe(report.track.name || report.track.id)}${SUFFIX}`;
  }

  /** Written again under the same name when the race gives more to tell. Resolves to the report as in the list. */
  async save(report) {
    const id = RaceStore.idOf(report);
    await fs.promises.mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, id);
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(report));
    await fs.promises.rename(`${file}.tmp`, file);
    if (this.known) this.known.set(id, report);
    return { id, ...report };
  }

  /** The program is closing: no time to wait. */
  saveNow(report) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, RaceStore.idOf(report)), JSON.stringify(report));
  }

  /** All races, the newest first. */
  async list() {
    if (!this.known) {
      const known = new Map();
      const names = (await fs.promises.readdir(this.dir).catch(() => [])).filter((x) => x.endsWith(SUFFIX));
      await Promise.all(names.map(async (id) => {
        try {
          const report = JSON.parse(await fs.promises.readFile(path.join(this.dir, id), 'utf8'));
          if (report && report.version === VERSION && Array.isArray(report.laps) && Array.isArray(report.field) && report.track) known.set(id, report);
        } catch { /* a file that cannot be read is left alone */ }
      }));
      this.known ||= known;
    }
    return [...this.known].map(([id, report]) => ({ id, ...report })).sort((x, y) => y.at - x.at);
  }

  /** Takes a report off the disk with `trash`, a function of the path. Resolves to whether it is gone. */
  async remove(id, trash) {
    await this.list();
    if (!this.known.has(id)) return false;
    await trash(path.join(this.dir, id));
    this.known.delete(id);
    return true;
  }
}

module.exports = { RaceLog, RaceStore, SUFFIX };
