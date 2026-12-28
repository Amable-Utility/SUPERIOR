// How much is drawn: 0 little, 1 most, 2 all. Left alone it follows how fast this computer turned out to be.
const KEY = 'superior.picture.v1';
export type Picture = 'auto' | 'light' | 'full';

/** What drives the picture, in the words of its maker. */
export const softwareCard = (name: string) => /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
/** Cards that surely can draw everything. The rest begins in the middle and is tried out. */
export const strongCard = (name: string) => /geforce|\brtx\b|\bgtx\b|quadro|radeon (rx|pro)|apple m\d|\barc\b.*\b[ab]\d{3}/i.test(name) && !softwareCard(name);

/** Frames slower than this, ms, for this many in a row, are too slow. Between 28 and 50 a second nothing changes, so that a screen of 30 a second is left alone. */
const SLOW = 36, FAST = 20, TOO_MANY = 15, LONG = 150;

export class Pace {
  choice: Picture = 'auto'; step = 1;
  /** The most that has not proved too much. */
  private top = 2; private slow = 0; private quick = 0;
  private card: string;
  constructor(card: string, touch: boolean) {
    this.card = card;
    let s: Partial<{ choice: Picture; step: number; top: number }> = {}; try { s = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* not allowed here */ }
    const good = (x: unknown): x is number => x === 0 || x === 1 || x === 2;
    this.choice = s.choice === 'light' || s.choice === 'full' ? s.choice : 'auto'; if (good(s.top)) this.top = s.top;
    this.step = this.choice === 'light' ? 0 : this.choice === 'full' ? 2 : good(s.step) ? Math.min(s.step, this.top) : this.guess(touch);
  }
  private guess(touch = false) { return softwareCard(this.card) ? 0 : !touch && strongCard(this.card) ? 2 : 1; }
  private save() { try { localStorage.setItem(KEY, JSON.stringify({ choice: this.choice, step: this.step, top: this.top })); } catch { /* not allowed here */ } }
  /** The player decides. Automatic starts afresh. */
  choose(c: Picture) { this.choice = c; this.top = 2; this.slow = this.quick = 0; this.step = c === 'light' ? 0 : c === 'full' ? 2 : this.guess(); this.save(); }
  /** One frame took this long. True when the step has changed. More is drawn only where a short stop does no harm: `calm`. */
  frame(ms: number, calm: boolean): boolean {
    if (this.choice !== 'auto' || ms > 1500) return false;
    if (ms > SLOW) {
      this.quick = 0; if (++this.slow <= TOO_MANY || !this.step) return false;
      // The frames right after a change are slow by themselves.
      this.step--; this.top = this.step; this.slow = -TOO_MANY; this.save(); return true;
    }
    this.slow = this.slow > 0 ? Math.max(0, this.slow - 0.5) : Math.min(0, this.slow + 1);
    if (ms > FAST) { this.quick = Math.max(0, this.quick - 1); return false; }
    if (++this.quick < LONG || !calm || this.step >= this.top) return false;
    this.step++; this.quick = 0; this.slow = -TOO_MANY; this.save(); return true;
  }
}
