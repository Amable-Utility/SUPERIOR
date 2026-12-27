// A game controller as a drone transmitter. Left stick: up, down and turn. Right stick: forward, back and sideways.
// This is "mode 2", the layout most drones are sold with.
import type { Sticks } from './contract.ts';

/** Names as on a PlayStation controller. */
export type Button = 'cross' | 'circle' | 'square' | 'triangle' | 'options' | 'up' | 'down' | 'left' | 'right';
export interface Pad { name: string; sticks: Sticks; held: ReadonlySet<Button>; pressed: ReadonlySet<Button>; rumble(strength: number, ms: number): void }

const usual: [Button, number][] = [['cross', 0], ['circle', 1], ['square', 2], ['triangle', 3], ['options', 9], ['up', 12], ['down', 13], ['left', 14], ['right', 15]];
// Without the browser's standard layout, a PlayStation controller reports its own order.
const bareWindows: [Button, number][] = [['square', 0], ['cross', 1], ['circle', 2], ['triangle', 3], ['options', 9]];
const bareLinux: [Button, number][] = [['cross', 0], ['circle', 1], ['triangle', 2], ['square', 3], ['options', 9]];

/** Sticks never rest exactly in the middle. Ignore the first bit, then start from zero. */
export function centred(x: number, dead = 0.08): number {
  const a = Math.abs(x); if (!(a > dead)) return 0;
  return Math.sign(x) * Math.min(1, (a - dead) / (0.97 - dead));
}

export interface RawPad { id: string; mapping: string; axes: readonly number[]; buttons: readonly { pressed: boolean }[] }
export function read(p: RawPad): { sticks: Sticks; held: Set<Button> } {
  const bare = p.mapping !== 'standard' && /054c|sony|dualshock|wireless controller/i.test(p.id);
  const linux = bare && /linux/i.test(globalThis.navigator?.userAgent ?? '');
  const [lx, ly, rx, ry] = (bare ? linux ? [0, 1, 3, 4] : [0, 1, 2, 5] : [0, 1, 2, 3]).map(i => centred(p.axes[i] ?? 0)) as [number, number, number, number];
  const held = new Set((bare ? linux ? bareLinux : bareWindows : usual).filter(([, i]) => p.buttons[i]?.pressed).map(([b]) => b));
  // Pushing a stick away from you gives a negative number.
  return { sticks: { throttle: -ly || 0, yaw: lx, pitch: -ry || 0, roll: rx }, held };
}

export class Controller {
  private before = new Set<Button>();
  private known = '';
  /** Why no controller can be used on this page, if the browser says so. */
  blocked = false;
  poll(): Pad | null {
    let found: Gamepad | undefined;
    try { found = [...navigator.getGamepads()].find((p): p is Gamepad => !!p?.connected && p.axes.length >= 4); } catch { this.blocked = true; return null; }
    if (!found) { this.before.clear(); this.known = ''; return null; }
    const p = found, { sticks, held } = read(p), fresh = this.known !== p.id;
    // A button already down when the controller appears was only pressed to wake it.
    const pressed = new Set(fresh ? [] : [...held].filter(b => !this.before.has(b)));
    this.known = p.id; this.before = held;
    return { name: /054c|sony|dualshock|dualsense|wireless controller/i.test(p.id) ? 'PlayStation controller' : 'Controller', sticks, held, pressed,
      rumble(strength, ms) { try { void p.vibrationActuator?.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength }).catch(() => {}); } catch { /* it cannot */ } } };
  }
}
