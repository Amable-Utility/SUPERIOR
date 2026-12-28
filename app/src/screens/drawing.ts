// A drawing with sizes: the rocket from the side and from behind, as on paper.
import type { Layout } from '../contract.ts';
import type { App } from '../main.ts';
import { ownShapes } from '../kit.ts';
import { fileName, saveFile } from '../save.ts';
import { exact, h, iconButton, mass, short } from '../ui.ts';
import { finPoints } from '../view/own.ts';

/** Legs and brakes are held outside too, but have no fin to draw. */
const finned = (p: Layout['parts'][0]['part']) => { const s = ownShapes.get(p.model)?.sketch; return !!p.fins && (!s || !!s.fins || !!p.fins.tube); };
const INK = '#1f2a33', THIN = '#75828c', clean = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const W = 1200, H = 520;

export function drawingWindow(app: App) {
  const { store, core } = app; let box = [0, 0, W, H], roll = 45, at: { cg: number; cp: number } | null = null;
  const page = h('div', {}), turn = h('input', { type: 'range', min: 0, max: 360, step: 1, value: roll, oninput: () => { roll = turn.valueAsNumber; draw(); } });
  const d = h('dialog', { class: 'paper', 'aria-label': 'Drawing with sizes' }, h('div', { class: 'row' }, h('h2', {}, 'Drawing with sizes'), h('label', { class: 'inline' }, 'Turn', turn), h('button', { type: 'button', onclick: () => { box = [0, 0, W, H]; draw(); } }, 'Whole page'),
    h('div', { class: 'row ends' }, h('button', { type: 'button', onclick: async () => { app.say(await saveFile(fileName(`${store.design.name} drawing`, 'svg'), sheet([0, 0, W, H], true))); } }, 'Save the drawing (SVG)'), iconButton('close', 'Close', () => d.close()))), page, h('p', { class: 'hint' }, 'Scroll to zoom, drag to move.'));
  document.body.append(d);

  function sheet(view: number[], alone = false): string {
    const l = store.facts.layout, w = store.facts.weights.parts, items = store.items, bodies = l.parts.filter(p => !p.surface), sides = l.parts.filter(p => p.surface && finned(p.part)), long = l.length_m;
    const spanOf = (p: typeof sides[number]) => p.part.diameter_m / 2 + (p.out_m ?? 0) + p.part.fins!.span_m, outOf = (q: Layout) => Math.max(q.diameter_m / 2, ...q.parts.filter(p => p.surface && finned(p.part)).map(spanOf)), out = Math.max(outOf(l), ...l.sides.map(s => outOf(s.layout) + Math.hypot(s.places[0]!.at.x, s.places[0]!.at.z)));
    const k = Math.min(840 / long, 170 / (2 * out)), x0 = 50, mid = 195, X = (m: number) => (x0 + m * k).toFixed(2), Y = (m: number) => (mid - m * k).toFixed(2), rad = Math.PI / 180, o: string[] = [];
    const line = (x1: number | string, y1: number | string, x2: number | string, y2: number | string, c = THIN, more = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width=".8" ${more}/>`, text = (x: number | string, y: number | string, t: string, how = 'middle', more = '') => `<text x="${x}" y="${y}" text-anchor="${how}" ${more}>${clean(t)}</text>`;
    /** A size between two marks. */
    const size = (a: number, b: number, y: number, t: string) => { const xa = Number(X(a)), xb = Number(X(b)); return line(xa, y - 5, xa, y + 5) + line(xb, y - 5, xb, y + 5) + line(xa, y, xb, y, INK) + `<path d="M${xa + 7} ${y - 3}L${xa} ${y}l7 3M${xb - 7} ${y - 3}L${xb} ${y}l-7 3" fill="none" stroke="${INK}" stroke-width=".8"/>` + text((xa + xb) / 2, y - 6, t); };
    // ---- fins, those behind first ----
    const finsOf = (l: Layout, roll: number, lift = 0, long = l.length_m) => l.parts.filter(p => p.surface && finned(p.part)).flatMap(p => { const f = p.part.fins as typeof p.part.fins & { tube?: boolean }, n = f!.count, own = ownShapes.get(p.part.model)?.sketch, r = p.part.diameter_m / 2 + (p.out_m ?? 0), top = long - p.base_m - p.part.length_m, pts = own && !f!.tube ? finPoints(own) : f!.tube ? [[0, 0], [0, f!.span_m], [p.part.length_m, f!.span_m], [p.part.length_m, 0]] : [[0, 0], [f!.sweep_length_m ?? 0, f!.span_m], [(f!.sweep_length_m ?? 0) + f!.tip_chord_m, f!.span_m], [p.part.length_m, 0]];
      return Array.from({ length: n }, (_, i) => { const a = (roll + 360 * i / n) * rad; return { a, r, f: f!, tube: !!f!.tube, near: Math.sin(a), d: f!.tube ? (() => { const y = lift + (r + f!.span_m / 2) * Math.cos(a), q = f!.span_m / 2; return `M${X(top)} ${Y(y - q)}L${X(top)} ${Y(y + q)}L${X(top + p.part.length_m)} ${Y(y + q)}L${X(top + p.part.length_m)} ${Y(y - q)}Z`; })() : `M${pts.map(([u, v]) => `${X(top + u!)} ${Y(lift + (r + v!) * Math.cos(a))}`).join('L')}Z` }; }); }).sort((a, b) => a.near - b.near), fins = finsOf(l, roll);
    const shape = (path: string, fill = '#fff') => `<path d="${path}" fill="${fill}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`;
    // ---- boosters beside it, those behind first ----
    const beside = l.sides.flatMap((s, k) => s.places.map((p, i) => { const deg = roll + (store.design.build.sides?.[k]?.turn_deg ?? 0) + 360 * i / s.places.length, a = deg * rad, off = Math.hypot(p.at.x, p.at.z); return { l: s.layout, up: p.at.y, a, off, near: Math.sin(a), fins: finsOf(s.layout, deg, off * Math.cos(a), long - p.at.y) }; })).sort((a, b) => a.near - b.near);
    const booster = (b: typeof beside[number]) => { const y = b.off * Math.cos(b.a), end = long - b.up;
      o.push(...b.fins.filter(f => f.near < -1e-6).map(f => shape(f.d, '#e6e9ea')));
      for (const p of b.l.parts) { if (p.surface) continue; const top = end - p.base_m - p.part.length_m, edge = p.part.outline_m ?? [[0, p.part.diameter_m / 2], [p.part.length_m, p.part.diameter_m / 2]]; o.push(shape(`M${[...edge.map(([u, r]) => `${X(top + u)} ${Y(y + r)}`), ...[...edge].reverse().map(([u, r]) => `${X(top + u)} ${Y(y - r)}`)].join('L')}Z`, b.near < -1e-6 ? '#eef0f0' : '#fff')); }
      o.push(...b.fins.filter(f => f.near >= -1e-6).map(f => shape(f.d))); };
    beside.filter(b => b.near < -1e-6).forEach(booster);
    o.push(...fins.filter(f => f.near < -1e-6).map(f => shape(f.d, '#e6e9ea')));
    const spots: { n: number; x: number }[] = [];
    bodies.forEach((p, i) => {
      const top = long - p.base_m - p.part.length_m, line2 = p.part.outline_m ?? [[0, p.part.diameter_m / 2], [p.part.length_m, p.part.diameter_m / 2]];
      const over = p.part.overhang_m ?? 0, mouth = l.engines.find(e => e.part === p.part && e.stage === p.stage); if (over > 0 && mouth) for (const m of mouth.mouths) o.push(shape(`M${X(top + p.part.length_m)} ${Y(m.x + mouth.mouth_radius_m * 0.5)}L${X(top + p.part.length_m + over)} ${Y(m.x + mouth.mouth_radius_m)}L${X(top + p.part.length_m + over)} ${Y(m.x - mouth.mouth_radius_m)}L${X(top + p.part.length_m)} ${Y(m.x - mouth.mouth_radius_m * 0.5)}Z`, '#d6dadc'));
      o.push(shape(`M${[...line2.map(([u, r]) => `${X(top + u)} ${Y(r)}`), ...[...line2].reverse().map(([u, r]) => `${X(top + u)} ${Y(-r)}`)].join('L')}Z`)); spots.push({ n: i + 1, x: Number(X(top + p.part.length_m / 2)) });
    });
    o.push(...fins.filter(f => f.near >= -1e-6).map(f => shape(f.d))); beside.filter(b => b.near >= -1e-6).forEach(booster);
    o.push(line(x0 - 14, mid, Number(X(long)) + 14, mid, THIN, 'stroke-dasharray="14 4 3 4"'));
    if (at) { const c = (m: number, name: string, dot: string, y: number, how: string, dx: number) => line(X(m), mid, X(m), y - 11, INK) + dot + text(Number(X(m)) + dx, y, `${name}, ${short(m)} m`, how); const before = at.cg < at.cp, low = mid + out * k + 26;
      o.push(c(at.cg, 'balance point', `<circle cx="${X(at.cg)}" cy="${mid}" r="5" fill="${INK}"/>`, low, before ? 'end' : 'start', before ? 4 : -4), c(at.cp, 'air pushes here', `<circle cx="${X(at.cp)}" cy="${mid}" r="6" fill="#fff" stroke="${INK}" stroke-width="1.6"/>`, low, before ? 'start' : 'end', before ? -4 : 4)); }
    // ---- numbers of the parts, on two rows where they are close ----
    let last = [-99, -99, -99]; const high = mid - out * k - 14; for (const s of spots) { const row = Math.max(0, last.findIndex(x => s.x - x > 20)); last[row] = s.x; const y = high - row * 20; o.push(line(s.x, mid, s.x, y + 8, THIN, 'stroke-dasharray="2 3"'), `<circle cx="${s.x}" cy="${y}" r="8.5" fill="#f3f4f1" stroke="${INK}" stroke-width=".9"/>`, text(s.x, y + 4, String(s.n))); }
    o.push(size(0, long, mid + out * k + 58, exact(long)));
    // ---- from behind ----
    const cx = 1050, k2 = 105 / out; let ox = 0, oy = 0; const C = (x: number, y: number) => [(cx + (ox + x) * k2).toFixed(2), (mid - (oy + y) * k2).toFixed(2)];
    const finEnds = (list: typeof fins) => { for (const f of list) { const c = Math.cos(f.a), s = Math.sin(f.a), t = Math.max((f.f.thickness_m ?? 0) / 2, 0.6 / k2); if (f.tube) { const [x, y] = C(s * (f.r + f.f.span_m / 2), c * (f.r + f.f.span_m / 2)); o.push(`<circle cx="${x}" cy="${y}" r="${f.f.span_m / 2 * k2}" fill="#fff" stroke="${INK}" stroke-width="1.2"/>`); continue; }
      o.push(shape(`M${[[f.r, -t], [f.r + f.f.span_m, -t], [f.r + f.f.span_m, t], [f.r, t]].map(([u, v]) => C(s * u! + c * v!, c * u! - s * v!).join(' ')).join('L')}Z`)); } };
    for (const b of beside) { ox = b.off * Math.sin(b.a); oy = b.off * Math.cos(b.a); finEnds(b.fins); const [x, y] = C(0, 0); o.push(`<circle cx="${x}" cy="${y}" r="${b.l.diameter_m / 2 * k2}" fill="#fff" stroke="${INK}" stroke-width="1.2"/>`); } ox = oy = 0; finEnds(fins);
    o.push(`<circle cx="${cx}" cy="${mid}" r="${l.diameter_m / 2 * k2}" fill="#fff" stroke="${INK}" stroke-width="1.2"/>`); const tail = l.engines.at(-1); if (tail) { const a = roll * rad; for (const m of tail.mouths) { const [x, y] = C(m.x * Math.cos(a) + m.z * Math.sin(a), m.z * Math.cos(a) - m.x * Math.sin(a)); o.push(`<circle cx="${x}" cy="${y}" r="${tail.mouth_radius_m * k2}" fill="#d6dadc" stroke="${INK}"/>`); } }
    o.push(text(cx, 60, 'From behind'), text(cx, mid + 130, `widest body ${exact(l.diameter_m)}`), ...(sides.length || beside.length ? [text(cx, mid + 148, `${beside.length ? 'everything within' : 'fin tips on'} a circle of ${exact(2 * out)}`)] : []));
    // ---- the list ----
    const rows = bodies.map((p, i) => [String(i + 1), p.part.display, exact(p.part.length_m), exact(p.part.diameter_m), mass(items[i]?.dry_kg ?? w[p.part.id]?.[0] ?? 0), (items[i]?.surface ?? []).map(s => l.parts.find(x => x.part.id === s.part)?.part.display ?? '').join(', ')]);
    l.sides.forEach((s, k) => { const b = store.facts.report?.sides[k]; rows.push(['', `${s.places.length} beside it, each`, exact(s.layout.length_m), exact(s.layout.diameter_m), mass(b?.dry_kg ?? 0), '']); });
    const per = Math.ceil(rows.length / 2), y0 = 392, step = Math.min(17, 118 / Math.max(per, 1)), small = `style="font-size:${Math.min(11.5, step * 0.78)}px"`;
    rows.forEach((r, i) => { const col = i < per ? 0 : 1, x = 50 + col * 560, y = y0 + (i % per) * step; o.push([0, 22, 270, 350, 430].map((dx, j) => text(x + dx, y, (r[j] ?? '').slice(0, 42), 'start', small)).join(''), ...(r[5] ? [text(x + 490, y, r[5].slice(0, 26), 'start', small)] : [])); });
    for (const x of rows.length > 1 ? [50, 610] : [50]) o.push([[0, 'No.'], [22, 'Part'], [270, 'Length'], [350, 'Width'], [430, 'Empty']].map(([dx, t]) => text(x + (dx as number), y0 - 18, t as string, 'start', `fill="${THIN}"`)).join('')); 
    const name = `<text x="50" y="36" style="font-size:18px">${clean(store.design.name)}</text>` + text(50, 54, `${mass(store.facts.report?.volume?.total_kg ?? 0)} on the pad, scale of the page 1 to ${short(1000 / (k * 0.2646))}`, 'start');
    return `<svg xmlns="http://www.w3.org/2000/svg" class="page" viewBox="${view.join(' ')}" ${alone ? `width="${W}" height="${H}" ` : ''}font-family="Barlow, sans-serif" fill="${INK}"><style>.page text{font-size:12px}</style>${alone ? '<rect width="100%" height="100%" fill="#fff"/>' : ''}${name}${o.join('')}</svg>`;
  }
  function draw() { page.innerHTML = sheet(box); }
  page.addEventListener('wheel', e => { e.preventDefault(); const r = page.getBoundingClientRect(), k = Math.min(r.width / box[2]!, r.height / box[3]!), x = box[0]! + box[2]! / 2 + (e.clientX - r.left - r.width / 2) / k, y = box[1]! + box[3]! / 2 + (e.clientY - r.top - r.height / 2) / k, z = Math.min(1 / (box[2]! / W), Math.max(0.02 / (box[2]! / W), Math.exp(e.deltaY * 0.0015))); box = [x + (box[0]! - x) * z, y + (box[1]! - y) * z, box[2]! * z, box[3]! * z]; draw(); }, { passive: false });
  let held: [number, number] | null = null;
  page.addEventListener('pointerdown', e => { held = [e.clientX, e.clientY]; page.setPointerCapture(e.pointerId); });
  page.addEventListener('pointermove', e => { if (!held) return; const r = page.getBoundingClientRect(), k = Math.min(r.width / box[2]!, r.height / box[3]!); box = [box[0]! - (e.clientX - held[0]) / k, box[1]! - (e.clientY - held[1]) / k, box[2]!, box[3]!]; held = [e.clientX, e.clientY]; draw(); });
  page.addEventListener('pointerup', () => { held = null; });
  return {
    async open() {
      if (!store.items.length) { app.say('Nothing on the base yet.'); return; }
      at = null; box = [0, 0, W, H];
      if (store.facts.report) { const e = await core.effects(store.design.build, 0.3).catch(() => []), kg = e.reduce((a, x) => a + x.mass_kg, 0), lift = e.reduce((a, x) => a + x.lift, 0); if (kg) at = { cg: e.reduce((a, x) => a + x.mass_kg * x.balance_m, 0) / kg, cp: e.reduce((a, x) => a + x.lift * (x.pressure_m ?? 0), 0) / lift }; }
      d.showModal(); draw();
    },
  };
}
