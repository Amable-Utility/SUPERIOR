// Formulas a player writes over the values of a flight, such as `rate(speed)` or `mass / first(mass)`.

export type Series = number[];
type Node = (get: (name: string) => Series, time: Series) => Series;
const each = (f: (...x: number[]) => number) => (...s: Series[]): Series => s[0]!.map((_, i) => f(...s.map(v => v[i]!)));
const deg = Math.PI / 180, solid = (v: Series) => v.filter(Number.isFinite);

/** One value from one value. Angles are in degrees. */
const plain: Record<string, [number, (...x: number[]) => number]> = {
  sqrt: [1, Math.sqrt], abs: [1, Math.abs], exp: [1, Math.exp], ln: [1, Math.log], log: [1, Math.log10], sin: [1, x => Math.sin(x * deg)], cos: [1, x => Math.cos(x * deg)], tan: [1, x => Math.tan(x * deg)],
  asin: [1, x => Math.asin(x) / deg], acos: [1, x => Math.acos(x) / deg], atan: [1, x => Math.atan(x) / deg], round: [1, Math.round], min: [2, Math.min], max: [2, Math.max], above: [2, (a, b) => a > b ? 1 : 0], below: [2, (a, b) => a < b ? 1 : 0],
};
/** The value at a time, on a straight line between rows. Nothing outside the flight. */
function at(v: Series, time: Series, t: number): number {
  if (!(t >= time[0]! && t <= time.at(-1)!)) return NaN;
  let a = 0, b = time.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (time[m]! <= t) a = m; else b = m; }
  return b === a ? v[a]! : v[a]! + (v[b]! - v[a]!) * (t - time[a]!) / (time[b]! - time[a]!);
}
const same = (v: Series, x: number) => v.map(() => x);
/** Values that look at the whole flight. */
const wide: Record<string, [number, (time: Series, ...s: Series[]) => Series]> = {
  rate: [1, (t, v) => v.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(v.length - 1, i + 1); return t[b]! > t[a]! ? (v[b]! - v[a]!) / (t[b]! - t[a]!) : 0; })],
  total: [1, (t, v) => { let sum = 0; return v.map((x, i) => { if (i) { const d = (x + v[i - 1]!) / 2 * (t[i]! - t[i - 1]!); if (Number.isFinite(d)) sum += d; } return sum; }); }],
  highest: [1, (_, v) => same(v, solid(v).reduce((a, b) => Math.max(a, b), -Infinity))], lowest: [1, (_, v) => same(v, solid(v).reduce((a, b) => Math.min(a, b), Infinity))],
  mean: [1, (_, v) => same(v, solid(v).reduce((a, b) => a + b, 0) / solid(v).length)], first: [1, (_, v) => same(v, solid(v)[0] ?? NaN)], last: [1, (_, v) => same(v, solid(v).at(-1) ?? NaN)],
  at: [2, (t, v, when) => when.map(w => at(v, t, w))], ago: [2, (t, v, s) => t.map((now, i) => at(v, t, now - s[i]!))],
  smooth: [2, (t, v, s) => { // The average over so many seconds around each moment.
    let a = 0, b = 0, sum = 0, n = 0; const w = Math.max(0, s[0] ?? 0) / 2;
    return t.map(now => { while (b < v.length && t[b]! <= now + w) { if (Number.isFinite(v[b])) { sum += v[b]!; n++; } b++; } while (t[a]! < now - w) { if (Number.isFinite(v[a])) { sum -= v[a]!; n--; } a++; } return n ? sum / n : NaN; });
  }],
};
export const words = [...Object.keys(plain), ...Object.keys(wide)];

/** Turn text into something that can be worked out. Throws in plain words. */
export function formula(text: string, known: string[]): Node {
  const tokens = text.match(/\d+\.?\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?|[a-z_]\w*|\S/gi) ?? []; let i = 0;
  if (!tokens.length) throw new Error('Write a formula first.'); if (text.length > 500) throw new Error('That formula is too long.');
  const want = (t: string) => { if (tokens[i++] !== t) throw new Error(`Something is missing: "${t}"${tokens[i - 1] ? ` before "${tokens[i - 1]}"` : ' at the end'}.`); };
  const two = (a: Node, b: Node, f: (x: number, y: number) => number): Node => (g, t) => each(f)(a(g, t), b(g, t));
  const sum = (): Node => { let a = product(); for (;;) { const o = tokens[i]; if (o !== '+' && o !== '-') return a; i++; a = two(a, product(), o === '+' ? (x, y) => x + y : (x, y) => x - y); } };
  const product = (): Node => { let a = sign(); for (;;) { const o = tokens[i]; if (o !== '*' && o !== '/') return a; i++; a = two(a, sign(), o === '*' ? (x, y) => x * y : (x, y) => x / y); } };
  const sign = (): Node => { if (tokens[i] === '-') { i++; const a = sign(); return (g, t) => a(g, t).map(x => -x); } if (tokens[i] === '+') { i++; return sign(); } const a = atom(); if (tokens[i] !== '^') return a; i++; return two(a, sign(), Math.pow); };
  const atom = (): Node => {
    const t = tokens[i++]; if (t === undefined) throw new Error('The formula ends too early.');
    if (t === '(') { const a = sum(); want(')'); return a; }
    if (/^[\d.]/.test(t) && Number.isFinite(Number(t))) { const x = Number(t); return (_, time) => same(time, x); }
    if (!/^[a-z_]/i.test(t)) throw new Error(`"${t}" does not belong there.`);
    const name = t.toLowerCase();
    if (tokens[i] === '(') {
      const f = Object.hasOwn(plain, name) ? plain[name]! : null, w = Object.hasOwn(wide, name) ? wide[name]! : null; if (!f && !w) throw new Error(`There is no function called "${t}".`);
      i++; const args = [sum()]; while (tokens[i] === ',') { i++; args.push(sum()); } want(')');
      const n = (f ?? w)![0]; if (args.length !== n) throw new Error(`${name} needs ${n === 1 ? 'one value' : `${n} values`}.`);
      return (g, time) => { const got = args.map(a => a(g, time)); return f ? each(f[1])(...got) : w![1](time, ...got); };
    }
    if (name === 'pi') return (_, time) => same(time, Math.PI);
    if (!known.includes(name)) throw new Error(`Nothing is called "${t}".`);
    return g => g(name);
  };
  const all = sum(); if (i < tokens.length) throw new Error(`"${tokens[i]}" does not belong there.`);
  return all;
}

export interface Own { id: string; name: string; unit: string; text: string }
const KEY = 'superior.formulas.v1';
export function loadOwn(): Own[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Own[]; return Array.isArray(v) ? v.filter(o => [o?.id, o?.name, o?.unit, o?.text].every(x => typeof x === 'string')).slice(0, 50) : []; } catch { return []; } }
export function saveOwn(v: Own[]) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private windows may refuse */ } }
