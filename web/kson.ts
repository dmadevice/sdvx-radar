import { Chart, type Point } from './chart';
type Pair = [number, number];
type Graph = [number, number | Pair, number[]?][];
type Spin = [number, number, number, { count?: number }?];
type Kson = {
  beat: { bpm: Pair[]; time_sig?: [number, Pair][]; stop?: Pair[] };
  note?: { bt?: (number | Pair)[][]; fx?: (number | Pair)[][]; laser?: [number, Graph, number?][][] };
  camera?: {
    cam?: {
      body?: Record<string, Graph>;
      pattern?: { laser?: { slam_event?: Record<string, Spin[]> } };
    };
  };
};
const positions = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmno';
const pair = (v: number | Pair): Pair => (Array.isArray(v) ? v : [v, v]);

// Adjacent positions up to a 32nd apart form slams. Chained slams share a point.
function laserGraph(points: Pair[], curves: Map<number, number[]>) {
  const graph: Graph = [];
  for (let i = 0; i < points.length; i++) {
    const [t, x] = points[i],
      next = points[i + 1],
      after = points[i + 2];
    let value: number | Pair = x;
    if (next && next[0] - t <= 30 && x !== next[1]) {
      value = [x, next[1]];
      if (!after || after[0] - next[0] > 30 || after[1] === next[1]) i++;
    }
    graph.push([t - points[0][0], value, curves.get(t)]);
  }
  return graph;
}

export function readKsh(text: string): Kson {
  const [header, ...blocks] = text.split(/^[ \t]*--[ \t]*\r?$/m);
  const meta = new Map(
    header.split('\n').map((line) => line.trim().split('=', 2) as [string, string]),
  );
  let meter = meta.get('beat') ?? '4/4',
    start = 0;
  const bpm = new Map([[0, Number((meta.get('t') ?? '120').split('-')[0])]]);
  const buttons: (number | Pair)[][] = Array.from({ length: 6 }, () => []);
  const holds = Array<number | null>(6).fill(null);
  const points: Pair[][] = [[], []],
    lasers: [number, Graph, number][][] = [[], []];
  const wide = [false, false],
    curves = [new Map<number, number[]>(), new Map<number, number[]>()];
  const meters: [number, Pair][] = [],
    stops: Pair[] = [],
    body: Record<string, Graph> = {},
    spins: Record<string, Spin[]> = {};
  function finish(side: number) {
    const lane = points[side];
    if (lane.length > 1)
      lasers[side].push([lane[0][0], laserGraph(lane, curves[side]), wide[side] ? 2 : 1]);
    lane.length = 0;
    wide[side] = false;
  }
  for (const [measure, block] of blocks.entries()) {
    const lines = block
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#') && !s.startsWith('//'));
    if (!lines.length && measure === blocks.length - 1) break;
    const rows = lines.filter((l) => !l.includes('=') && l.includes('|')).length;
    meter = lines.find((l) => l.startsWith('beat='))?.slice(5) ?? meter;
    const [num, den] = meter.split('/').map(Number);
    if (meters.at(-1)?.[1].join('/') !== meter) meters.push([measure, [num, den]]);
    const length = Math.floor((960 * num) / den);
    let row = 0;
    for (const line of lines) {
      const t = start + Math.trunc(row * (length / Math.max(1, rows)));
      if (line.includes('=')) {
        const [key, v] = line.split('=', 2);
        if (key === 't') bpm.set(t, +v);
        else if (key === 'stop' && +v > 0) stops.push([t, +v * 5]);
        else if (key === 'zoom_bottom' || key === 'zoom_top') {
          const graph = (body[key] ??= []),
            last = graph.at(-1);
          if (last && last[0] === t) last[1] = [pair(last[1])[0], +v];
          else graph.push([t, +v]);
        } else if (key === 'laserrange_l' || key === 'laserrange_r')
          wide[+key.endsWith('r')] = v === '2x';
        else if (key === 'laser_l_curve' || key === 'laser_r_curve')
          curves[+(key === 'laser_r_curve')].set(t, v.split(';').map(Number));
        continue;
      }
      if (!line.includes('|')) continue;
      const [bt, fx, knobs] = line.split('|');
      if (bt.length !== 4 || fx.length !== 2 || knobs.length < 2) throw Error('Invalid KSH row');
      row++;
      for (const [lane, c] of [...(bt + fx)].entries()) {
        const chip = c === (lane < 4 ? '1' : '2'),
          held = holds[lane];
        if (c === '0' || chip) {
          if (held !== null) buttons[lane].push([held, t - held]);
          holds[lane] = null;
          if (chip) buttons[lane].push(t);
        } else if (held === null) holds[lane] = t;
      }
      for (const side of [0, 1]) {
        const c = knobs[side];
        if (c === '-') finish(side);
        else if (c !== ':') {
          const x = positions.indexOf(c) / 50;
          if (x < 0) throw Error('Invalid laser');
          points[side].push([t, wide[side] && c === 'C' ? 0.25 : wide[side] && c === 'b' ? 0.75 : x]);
        }
      }
      if (knobs.length === 2) continue;
      const code = knobs.slice(2, 4);
      const kind = ['@(', '@)'].includes(code)
        ? 'spin'
        : ['@<', '@>'].includes(code)
          ? 'half_spin'
          : ['S<', 'S>'].includes(code)
            ? 'swing'
            : null;
      if (kind) {
        const [duration, count] = knobs.slice(4).split(';');
        const events = (spins[kind] ??= []);
        events.push([t, '(<'.includes(code[1]) ? -1 : 1, +duration * 5, { count: +count }]);
      }
    }
    start += length;
  }
  holds.forEach((t, i) => {
    if (t !== null) buttons[i].push([t, start - t]);
  });
  finish(0);
  finish(1);
  return {
    beat: { bpm: [...bpm], time_sig: meters, stop: stops },
    note: { bt: buttons.slice(0, 4), fx: buttons.slice(4), laser: lasers },
    camera: { cam: { body, pattern: { laser: { slam_event: spins } } } },
  };
}

function measureEnd(beat: Kson['beat'], pulse: number) {
  let start = 0,
    index = 0,
    length = 960;
  for (const [measure, [n, d]] of beat.time_sig ?? []) {
    const change = start + (measure - index) * length;
    if (pulse <= change) break;
    start = change;
    index = measure;
    length = Math.floor((960 * n) / d);
  }
  return start + Math.ceil((pulse - start) / length) * length;
}

export function kson({ beat, note = {}, camera }: Kson) {
  const chart = new Chart();
  chart.pulses = 5;
  let end = 0;
  for (let i = 0; i < 6; i++) {
    const lane = i < 4 ? note.bt?.[i] : note.fx?.[i - 4];
    for (const e of lane ?? []) {
      const [tick, length] = typeof e === 'number' ? [e, 0] : e;
      chart.lanes[i].push({ tick, length });
      end = Math.max(end, tick + Math.max(1, length));
    }
  }
  const cam = camera?.cam,
    patterns = cam?.pattern?.laser?.slam_event;
  const spins = new Map<string, Pair>();
  for (const [name, kind] of Object.entries({ spin: 1, half_spin: 3, swing: 5 })) {
    for (const [t, dir, duration, opt] of patterns?.[name] ?? []) {
      spins.set(t + ':' + dir, [kind === 1 && opt?.count === 3 ? 4 : kind, duration / 240]);
    }
  }
  for (const side of [0, 1]) {
    for (const [origin, graph] of note.laser?.[side] ?? []) {
      const points: Point[] = [];
      for (const [offset, value, c] of graph) {
        const tick = origin + offset,
          [left, right] = pair(value),
          curve = Number(c?.some(Boolean) ?? false);
        if (left !== right) {
          const key = tick + ':' + Math.sign(right - left);
          const [spin, length] = spins.get(key) ?? [0, 0];
          spins.delete(key);
          points.push({ tick, value: left, kind: 0, curve, spin, length });
        }
        points.push({ tick, value: right, kind: 0, curve, spin: 0, length: 0 });
        end = Math.max(end, tick + Number(left !== right));
      }
      if (points.length >= 2) {
        points[0].kind = 1;
        points[points.length - 1].kind = 2;
        for (const p of points) chart.lasers[side].push(p);
      }
    }
  }
  if (!end) throw Error('No notes');
  chart.endTick = measureEnd(beat, end);
  const changes = new Map(beat.bpm),
    stops = new Set((beat.stop ?? []).filter(([, len]) => len > 0).map(([t]) => t));
  let bpm = changes.get(0);
  if (bpm === undefined) throw Error('Missing tempo');
  for (const tick of [...new Set([...changes.keys(), ...stops])].sort((a, b) => a - b)) {
    bpm = changes.get(tick) ?? bpm;
    chart.addTempo(tick, bpm, stops.has(tick));
  }
  for (const [key, control] of Object.entries({ zoom_top: 'CAM_RotX', zoom_bottom: 'CAM_Radi' })) {
    let previous: number | undefined;
    for (const [, value] of cam?.body?.[key] ?? []) {
      const [a, b] = pair(value);
      chart.controllers.push([control, '0', '0', String((previous ?? a) / 100), String(a / 100)]);
      if (a !== b) chart.controllers.push([control, '0', '0', String(b / 100), String(b / 100)]);
      previous = b;
    }
  }
  return chart;
}
