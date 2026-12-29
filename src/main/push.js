'use strict';
// How long the Super Formula's overtake system recharges after each use: 100 or 110 seconds, depending on the
// track. The sim shows it on the dash but tells programs nothing, so it is learnt from who can push again, and when.

const SHORT = 100;
const LONG = 110;
const SOON = [SHORT - 1, LONG - 1.5]; // a wait this long is possible only with the short recharge
const LATE = [LONG - 1, LONG + 15]; // as soon as the long one allows
const ENOUGH = 4; // cars that pushed again late, and none soon, speak for the long one

const within = (v, [from, to]) => v >= from && v <= to;

class Recharge {
  /** `saved`: { seconds, sure } from an earlier race on this track. */
  constructor(saved = null) {
    this.seconds = saved ? saved.seconds : SHORT;
    this.sure = !!saved && saved.sure;
    this.soon = 0;
    this.late = 0;
  }

  /** A car pushes again `wait` seconds after its last push. Returns true when that teaches something. */
  again(wait, own) {
    if (this.sure) return false;
    if (within(wait, SOON)) {
      this.soon += own ? 2 : 1; // a rival's push is seen through the network: one alone may be a glitch
      if (this.soon < 2) return false;
      return this.learn(SHORT, true);
    }
    if (within(wait, LATE)) this.late++;
    return this.late >= ENOUGH && !this.soon && this.learn(LONG, false);
  }

  /** You pressed the button `wait` seconds after your last push and nothing happened. */
  refused(wait) {
    return !this.sure && wait > SHORT + 1 && wait < LONG - 1 && this.learn(LONG, false);
  }

  learn(seconds, sure) {
    const news = seconds !== this.seconds || sure !== this.sure;
    this.seconds = seconds;
    this.sure = sure; // only a push that came too soon for the long recharge is proof
    return news;
  }
}

module.exports = { Recharge, SHORT, LONG };
