// Turns something that goes up and down (loudness, or how far the jaw drops) into a
// mouth that is closed (0), talking (1) or shouting (2) without fluttering.

const SHUT = 50; // milliseconds a closed mouth shows at least
const SOFTLY = 60; // a shout ends through a smaller mouth for this long

export class Mouth {
  constructor() {
    this.reset();
  }

  reset() {
    this.level = 0;
    this.heldUntil = 0;
    this.changedAt = -1e9;
    this.openFrom = this.loudFrom = null; // since when the value is high enough
  }

  // `slack`: how far below a mark the value may fall and still count.
  // `hold`: how long a mouth stays open after that, in milliseconds.
  // `talkWait`, `loudWait`: how long the value has to stay up before it counts, so
  // that a click is no word and a wide vowel is no shout.
  next(now, value, talkAt, loudAt, { slack, hold, talkWait = 0, loudWait = 45 }) {
    const since = (from, mark) => (value > mark ? from ?? now : value > mark - slack ? from : null);
    this.openFrom = since(this.openFrom, talkAt);
    this.loudFrom = since(this.loudFrom, loudAt);
    const lasts = (from, wait) => from !== null && now - from >= wait;
    const wanted = lasts(this.loudFrom, loudWait) ? 2 : lasts(this.openFrom, talkWait) ? 1 : 0;

    if (wanted >= this.level) {
      if (wanted > this.level) {
        if (!this.level && now - this.changedAt < SHUT) return 0;
        this.level = wanted;
        this.changedAt = now;
      }
      this.heldUntil = now + hold * (wanted === 2 ? 1.6 : 1);
    } else if (now > this.heldUntil) {
      const softly = this.level === 2 && !wanted;
      this.level = softly ? 1 : wanted;
      this.changedAt = now;
      this.heldUntil = now + (softly ? SOFTLY : hold);
    }
    return this.level;
  }
}
