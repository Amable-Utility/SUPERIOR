// Small helpers for the page: elements, numbers in words, icons.
type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** Make an element. `on…` props are listeners, `class` is the class, everything else an attribute or property. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') e.className = String(v);
    else if (k === 'value') (e as HTMLInputElement).value = String(v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.flat().filter((c): c is Node | string | number => c !== null && c !== undefined && c !== false).map(c => typeof c === 'number' ? String(c) : c));
  return e;
}

export const num = (x: number, digits = 0) => x.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
/** Three figures or so: 5.2, 48, 1,240. */
export const short = (x: number) => num(x, Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2);
export const mass = (kg: number) => kg >= 10_000 ? `${short(kg / 1000)} t` : kg >= 1 ? `${short(kg)} kg` : `${num(kg * 1000)} g`;
/** Exact, as joints need it: 304.8 mm, 1.78 m. */
export const exact = (m: number) => m < 1 ? `${Number((m * 1000).toFixed(3))} mm` : `${Number(m.toFixed(6))} m`;
export const far = (m: number) => Math.abs(m) >= 10_000 ? `${short(m / 1000)} km` : `${num(m)} m`;
export const volume = (m3: number) => m3 >= 0.1 ? `${short(m3)} m³` : `${short(m3 * 1000)} L`;
export function clock(s: number, sign = true) {
  const a = Math.abs(s), t = Math.floor(a + 1e-6), hh = Math.floor(t / 3600), p = (n: number) => String(n).padStart(2, '0');
  return `${sign ? (s < 0 ? 'T−' : 'T+') : ''}${hh ? hh + ':' : ''}${p(Math.floor(t / 60) % 60)}:${p(t % 60)}`;
}

const icons: Record<string, string> = {
  undo: 'M7 5 3 9l4 4M3 9h8a5 5 0 0 1 0 10H8', redo: 'M13 5l4 4-4 4M17 9H9a5 5 0 0 0 0 10h3', up: 'M10 16V4M5 9l5-5 5 5', down: 'M10 4v12M5 11l5 5 5-5',
  bin: 'M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11', cut: 'M10 2v16M10 3a4 6 0 0 1 4 6v8h-4M7 4.5C5 6 5 8 5 9v8', look: 'M4 7V4h3M13 4h3v3M16 13v3h-3M7 16H4v-3', plus: 'M10 4v12M4 10h12',
  check: 'M4 10.5l4 4 8-9', before: 'M15 5l-8 5 8 5zM5 5v10', after: 'M5 5l8 5-8 5zM15 5v10', play: 'M6 4l10 6-10 6z', pause: 'M7 4v12M13 4v12', sound: 'M3 8v4h3l4 3V5L6 8zM13 7a4 4 0 0 1 0 6', mute: 'M3 8v4h3l4 3V5L6 8zM13 8l4 4M17 8l-4 4', out: 'M4 10h12', close: 'M5 5l10 10M15 5L5 15', zoom: 'M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM13 13l4 4', good: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM7 10l2.2 2.2L13.4 8', warn: 'M10 3l7.5 13.5h-15zM10 8.5v3.5M10 14.4v.1', camera: 'M3 6h3l1.5-2h5L14 6h3v10H3zM10 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', copy: 'M7 7V3h10v10h-4M3 7h10v10H3z', open: 'M3 5h5l2 2h7v9H3z',
};
export function icon(name: string): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI!, 'path') as SVGPathElement;
  s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', icons[name] ?? ''); s.append(p);
  return s as SVGSVGElement;
}
export const iconButton = (name: string, label: string, onclick: () => void, extra: Props = {}) =>
  h('button', { class: 'icon', type: 'button', 'aria-label': label, title: label, onclick, ...extra }, icon(name) as unknown as Node);

/** A quiet label over a value with its unit. The page is only touched when they change. */
export const cell = (label: string, big = false) => {
  const v = h('b', {}, '–'), u = h('small'), k = h('span', {}, label), el = h('div', { class: big ? 'big' : undefined }, k, h('p', {}, v, u));
  return { el, set(a: string, b: string, name?: string) { if (v.textContent !== a) v.textContent = a; if (u.textContent !== b) u.textContent = b; if (name && k.textContent !== name) k.textContent = name; } };
};
/** Small upright marks with a pointer, 0 at the foot and 1 at the top. With `middle`, zero is halfway. */
export function gauge(middle = false) {
  const i = h('i'); let was = -1;
  return { el: h('span', { class: middle ? 'gauge middle' : 'gauge', 'aria-hidden': 'true' }, i), set(k: number) { const y = Math.round(Math.min(1, Math.max(0, k)) * 80); if (y !== was) { was = y; i.style.transform = `translateY(${-y / 2}px)`; } } };
}

/** A row of choices, one of them on. */
export function choice<T extends string | number>(label: string, options: [T, string][], pick: (v: T) => void) {
  const buttons = options.map(([v, text]) => h('button', { type: 'button', onclick: () => pick(v) }, text));
  const el = h('div', { class: 'choice', role: 'group', 'aria-label': label }, buttons);
  return { el, set(v: T | null) { buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i]![0] === v))); } };
}

/** Text of a file or a line of code to somewhere the player can keep it. */
export async function toClipboard(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
