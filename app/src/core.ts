// The flight core. It runs in its own thread so that a long flight never holds up drawing.
import type { Ahead, MapPlanet, SkyBody, Trip,
  Build, Command, Effect, DroneLook, DroneOrder, DroneReport, Estimate, FlyMode, Goal, LaunchRequest, Loading, Look, Made, Outcome, Path, Report, Sketch, Slot, Solid, Spread, Sticks, Weights,
} from './contract.ts';
import wasmUrl from '@core-wasm?url';
import { startEngine } from './engine.ts';
import { terrain } from './terrain.ts';

async function program(): Promise<ArrayBuffer> {
  const file = await fetch(new URL(wasmUrl, document.baseURI));
  if (!file.ok) throw new Error(`the flight core did not load (${file.status})`);
  return file.arrayBuffer();
}

type Send = (question: string) => Promise<string>;

function inThread(core: ArrayBuffer): Promise<[Send, () => void]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const waiting = new Map<number, (answer: string) => void>();
    let next = 0;
    worker.postMessage(core);
    worker.onerror = e => reject(new Error(e.message || 'no worker'));
    worker.onmessage = (m: MessageEvent<'ready' | { failed: string } | [number, string]>) => {
      if (Array.isArray(m.data)) {
        waiting.get(m.data[0])?.(m.data[1]);
        waiting.delete(m.data[0]);
      } else if (m.data === 'ready') {
        resolve([q => new Promise(done => { waiting.set(++next, done); worker.postMessage([next, q]); }), () => worker.terminate()]);
      } else reject(new Error(m.data.failed));
    };
  });
}

/** A refusal rejects with an Error in plain words. */
export class Core {
  private readonly send: Send;
  /** Ends its thread. Null when it runs in the page itself. */
  readonly stop: (() => void) | null;
  constructor(send: Send, stop: (() => void) | null = null) { this.send = send; this.stop = stop; }

  static async start(): Promise<Core> {
    const core = await program();
    try {
      return new Core(...await inThread(core));
    } catch {
      // Some browsers refuse threads inside a frame. Slower, but it works.
      const ask = await startEngine(core);
      return new Core(async q => ask(q));
    }
  }

  /** The land of real places, handed to the core before the first question about them. */
  private readonly maps = new Map<string, Promise<void>>();
  private map(id: string) {
    let m = this.maps.get(id);
    if (!m) { m = terrain(id).then(async t => { await this.ask<null>({ ask: 'terrain', id, ...t }); }); m.catch(() => this.maps.delete(id)); this.maps.set(id, m); }
    return m;
  }

  private async ask<T>(question: object): Promise<T> {
    const real = (question as { site?: { terrain?: string } }).site?.terrain;
    if (real) await this.map(real);
    const a = JSON.parse(await this.send(JSON.stringify(question))) as { ok: T } | { error: string };
    if ('error' in a) throw new Error(a.error);
    return a.ok;
  }

  weights = () => this.ask<Weights>({ ask: 'weights' });
  setDensity = (material: string, kg_m3: number | null) => this.ask<null>({ ask: 'set_density', material, kg_m3 });
  /** Work out a part that is being drawn. */
  sketch = (sketch: Sketch) => this.ask<Made>({ ask: 'sketch', sketch });
  /** Give the core all of the player's own parts. They replace those from before. */
  ownParts = (sketches: Sketch[]) => this.ask<(Made | { error: string })[]>({ ask: 'own_parts', sketches });
  /** What each part does to the whole rocket at a Mach number, in the order of the core's own list. */
  effects = (build: Build, mach: number) => this.ask<Effect[]>({ ask: 'effects', build, mach });
  report = (build: Build) => this.ask<Report>({ ask: 'report', build });
  estimate = (q: Pick<LaunchRequest, 'build' | 'site' | 'limit_g' | 'azimuth_deg'> & { goal: Goal }) =>
    this.ask<Estimate>({ ask: 'estimate', ...q });
  /** The smooth line through the points, exactly as it is flown: 40 pieces between each pair. */
  curve = (path: Path) => this.ask<[number, number][]>({ ask: 'curve', path });
  /** Height of the land at places so far east and south of the site, m. */
  land = (site: LaunchRequest['site'], at: [number, number][]) => this.ask<number[]>({ ask: 'land', site, at });
  launch = (slot: Slot, q: LaunchRequest) => this.ask<Look>({ ask: 'launch', slot, ...q });
  /** Flights `from` up to `from + count` of many with small differences. */
  spread = (q: LaunchRequest & { spreads: Spread[]; seed: number; total: number; from: number; count: number }) => this.ask<Outcome[]>({ ask: 'spread', ...q });
  /** Fly on by this much, at most 300 s a call. */
  run = (slot: Slot, seconds: number) => this.ask<Look>({ ask: 'run', slot, seconds });
  /** Compass heading for a flight to the Moon. */
  moonHeading = (site: LaunchRequest['site']) => this.ask<number | null>({ ask: 'moon_heading', site });
  moonTrip = (slot: Slot) => this.ask<Trip | null>({ ask: 'moon_trip', slot });
  moonStay = (slot: Slot) => this.ask<Trip | null>({ ask: 'moon_stay', slot });
  /** The Sun and the planets from the rocket. */
  sky = (slot: Slot) => this.ask<SkyBody[] | null>({ ask: 'sky', slot });
  /** The planets so many days after 20 March 2025. */
  solarSystem = (days: number) => this.ask<MapPlanet[]>({ ask: 'solar_system', days });
  onMap = (slot: Slot) => this.ask<{ x: number; y: number; z: number } | null>({ ask: 'on_map', slot });
  ahead = (slot: Slot, longest_s: number) => this.ask<Ahead | null>({ ask: 'ahead', slot, longest_s });
  droneReport = (loading: Loading, site: LaunchRequest['site']) => this.ask<DroneReport>({ ask: 'drone_report', loading, site });
  /** A drone on the ground with a full battery. */
  droneReady = (loading: Loading, site: LaunchRequest['site'], solids: Solid[] = []) => this.ask<DroneLook>({ ask: 'drone_ready', loading, site, solids });
  droneOrder = (order: DroneOrder) => this.ask<null>({ ask: 'drone_order', order });
  droneFly = (seconds: number, sticks: Sticks, mode: FlyMode) => this.ask<DroneLook>({ ask: 'drone_fly', seconds, sticks, mode });
  command = (slot: Slot, command: Command) => this.ask<null>({ ask: 'command', slot, command });
}
