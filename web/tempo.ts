import type { Chart } from './chart';
const { abs, min, max, log } = Math;
export const unit = 0.95 ** 2;
const entry = 12.5,
  travelWeight = 6.25,
  timeWeight = 200 / 3,
  driftBeat = 5 / 3,
  jump = 40,
  rampStep = 1 / 30;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const highest = (xs: number[]) => xs.reduce((a, b) => max(a, b), -Infinity);
const lowest = (xs: number[]) => xs.reduce((a, b) => min(a, b), Infinity);

export function* runs<T>(xs: T[]): Generator<[number, number, T]> {
  let first = 0;
  for (let i = 1; i <= xs.length; i++)
    if (i === xs.length || xs[i] !== xs[first]) {
      yield [first, i, xs[first]];
      first = i;
    }
}

type Section = { start: number; end: number; bpm: number };
type Edge = { a: number; b: number; i: number };
function tempoMap(chart: Chart) {
  const duration = chart.end,
    sections: Section[] = [];
  const ticks = new Map<number, number>();
  for (const [i, { tick, time: start, bpm }] of chart.tempos.entries()) {
    const next = chart.tempos[i + 1];
    const length = min(next?.tick ?? chart.endTick, chart.endTick) - tick;
    if (length > 0) ticks.set(bpm, (ticks.get(bpm) ?? 0) + length);
    const end = min(next?.time ?? duration, duration);
    if (end <= start) continue;
    const prev = sections.at(-1);
    if (prev?.bpm === bpm) prev.end = end;
    else sections.push({ start, end, bpm });
  }
  // Compare time by cross multiplication, breaking ties toward the faster tempo.
  let major = 0,
    longest = 0;
  for (const [bpm, n] of ticks) {
    if (n * major > longest * bpm || (n * major === longest * bpm && bpm > major)) {
      major = bpm;
      longest = n;
    }
  }
  const order = sections.map((s) => s.bpm),
    steps = order.length - 1,
    first = order[0],
    last = order[steps];
  const edges = order.slice(1).map((b, i) => ({ i: i + 1, a: order[i], b }));
  const ramps = [...runs(edges.map(({ a, b }) => a < b))];
  const before = sections.slice(0, -1);
  const drift =
    sum(before.map(({ start, end, bpm }) => (end - start) * abs(1 - bpm / major))) / duration;
  return {
    major,
    duration,
    sections,
    before,
    order,
    edges,
    steps,
    first,
    last,
    ramps,
    drift,
    exposure: 625 * drift,
    low: lowest(order),
    high: highest(order),
  };
}
type TempoMap = ReturnType<typeof tempoMap>;

export function tempoScore(chart: Chart) {
  if (chart.constant) return 0;
  const t = tempoMap(chart);
  const { sections, major, steps, first, last, ramps, duration } = t;
  const stops = chart.tempos.filter((s) => s.stop && s.time <= duration).length;
  // The stop charge is fitted only for constant, monotone and intro-only maps.
  const cost = unit * entry * stops;
  if (steps < 1) return stops ? cost + unit * 0.5 : 0;
  if (ramps.length === 1) return monotone(t) + cost;
  if (!stops) {
    const result = motion(t);
    if (result !== undefined) return result;
  }
  if (steps === 2 && first === major && last === major) {
    const { start, end, bpm } = sections[1];
    return loneRun(end - start, bpm, major, duration);
  }
  const [intro, lead] = introduction(t);
  if (lead === steps) return intro + cost;
  let [value, octaves] = sequence(t);
  if (lead) value = max(1, value - 1);
  let lag = 0;
  for (const [begin, stop] of ramps) {
    let total = 0;
    for (let i = begin + 1; i < stop; i++) {
      const { start, end, bpm } = sections[i],
        prev = sections[i - 1].bpm;
      total += (end - start) * (1 - min(prev, bpm) / max(prev, bpm));
    }
    lag = max(lag, total);
  }
  return mixed(t, max(lag ? 3 * lag + unit * 0.5 : 0, value + intro), octaves);
}

const depth = (bpm: number, major: number) => min(1, max(0, abs(bpm - major) / 25 - 1));
const weighted = (d: number, bpm: number, major: number) =>
  d * depth(bpm, major) * min(1, (d * bpm) / 120) ** 2;
const gradual = (edges: Edge[], major: number) =>
  edges.filter(({ a, b }) => 6 * abs(b - a) <= major).length;

function monotone({ before, major, last, edges, duration }: TempoMap) {
  const travel = sum(edges.map(({ a, b }) => abs(b - a) / min(a, b)));
  const { start, end, bpm: previous } = before.at(-1)!;
  let base, weight;
  if (last > major) {
    const beats = sum(before.map(({ start, end, bpm }) => ((end - start) * abs(bpm - major)) / 60));
    base = 50 + driftBeat * Math.floor(beats + 1e-9);
    weight = min(1, ((end - start) * abs(previous - major)) / 60);
  } else {
    const share = sum(before.map(({ start, end, bpm }) => weighted(end - start, bpm, major)));
    base = (last === major ? entry : 0) + (timeWeight * share) / duration;
    weight = min(1, ((end - start) * previous) / 120);
  }
  return unit * (travelWeight * travel + base + 0.5 * weight);
}

function motion(t: TempoMap) {
  const { order, major, steps, ramps, first, last, low, high, edges, exposure } = t;
  const [, turn, rising] = ramps[0],
    reversal = turn === steps - 1;
  if (first === major && !(rising && reversal && turn > 1) && max(high - major, major - low) < jump) {
    const offset = sum(
      t.before.map(
        ({ start, end, bpm }) => ((bpm > major ? 200 : 120) * (end - start) * abs(bpm - major)) / bpm,
      ),
    );
    const travel = sum(ramps.map(([i, j]) => abs(log(order[j] / order[i]))));
    const points = steps + ramps.length + Number(last === major);
    const events = 0.15 * points + 0.25 * (order.filter((b) => b === major).length - 1);
    return offset / t.duration + 2.8 * travel + 0.95 * events;
  }
  if (steps < 3) return;
  const abrupt = edges.every(({ a, b }) => abs(b - a) >= jump);
  if (abrupt) {
    const events = jumps(t);
    if (events !== undefined) return exposure + events;
  }
  if (first !== major) return low === major ? (2 / 3) * exposure + 0.5 * steps : undefined;
  if (ramps.length === 2 && !rising && turn === 1 && last === major) {
    const recovery = highest(edges.map(({ a, b }) => b / a - 1));
    return 0.4 * exposure + 5 * (major / low - 1) + 13.5 * recovery + rampStep * steps;
  }
  if (!reversal) return;
  let reset;
  if (rising) reset = min(12 * (order[turn] / major - 1), 1.5 * turn);
  else {
    const peak = highest(edges.map(({ a, b }) => a / b - 1));
    if (order[steps - 1] < last && last < major) return (2 / 3) * exposure + 10 * peak;
    if (last !== major) return;
    if (t.before.slice(1).some((s) => s.end - s.start > 5))
      return abrupt ? exposure + 5.5 * steps : undefined;
    reset = 0.95 * 12 * peak;
  }
  return exposure + reset + rampStep * gradual(edges.slice(0, -1), major);
}

function jumps({ order, major, steps, first, last, edges, high }: TempoMap) {
  const paired = (n: number) => 0.95 * ((9 * n) / 2 - 1.5);
  const inner = edges.filter(({ a, b }) => a !== major && b !== major);
  if (inner.length) {
    if (first !== major || last !== major) return;
    if (inner.every(({ a, b }) => a > major && major > b))
      return paired(steps) + 9 * sum(inner.map(({ a, b }) => max(0, a / b - 4)));
    if (inner.every(({ a, b }) => a < major && major < b)) return 0.95 * (1.5 * 9 + steps - 3);
    if (!inner.every(({ a, b }) => a < b && b < major)) return;
  }
  const depths = order.map((b) => max(0, major / b - 2)),
    deepest = highest(depths);
  if (high > major && !deepest) return unit;
  let events = paired(steps - inner.length);
  if (first !== last) events -= 0.95;
  const primary = 12 * 0.95,
    secondary = (primary * 0.95) / 2;
  const extra = primary * deepest + secondary * (sum(depths) - deepest);
  events += max(extra, ((0.95 * 9) / 3) * inner.length);
  return max(12 * (1 + deepest), events) + secondary * Number(last > major);
}

function loneRun(d: number, bpm: number, major: number, duration: number) {
  const gap = abs(bpm - major),
    share = weighted(d, bpm, major) / duration;
  const travel = 1 + (2 * travelWeight * gap) / min(bpm, major) + timeWeight * share;
  const time = (((500 * d) / duration) * gap) / max(bpm, major);
  const sustained = 1 + time + (10 * gap) / major;
  const cost = time / 2 + 11.5 * abs(log(bpm / major)) * (Math.sqrt(d) - 1);
  return unit * max(travel, sustained, cost);
}

function introduction({ first, major, sections, duration, steps }: TempoMap) {
  if (first >= major) return [120 * (first / major - 1), 0];
  let peak = first,
    total = 0,
    beforeDip = 0,
    largest = 0,
    dips = 0,
    lead = 0;
  for (const { start, end, bpm } of sections) {
    if (bpm >= major) break;
    const share = (end - start) / duration;
    total += depth(bpm, major) * share;
    peak = max(peak, bpm);
    const drop = peak / bpm - 1;
    largest = max(largest, drop);
    dips += drop * share;
    if (!largest) beforeDip = total;
    lead++;
  }
  let raw = entry + 0.5 + travelWeight * (major / first - 1);
  if (lead === steps) {
    raw += travelWeight * (peak / first - 1) + 10 * largest;
    raw += timeWeight * (0.9 * total + 0.5 * beforeDip + 7 * dips);
  } else raw += timeWeight * total;
  return [unit * raw, lead];
}

function sequence({ order, major, first, edges, before, drift, duration }: TempoMap) {
  const middle = order.slice(1, -1);
  const changes = edges.map(({ a, b }) => log(b / a)),
    octaves = sum(changes.map(abs)) / Math.LN2;
  if (
    first === major &&
    changes[0] * changes.at(-1)! < 0 &&
    (lowest(middle) > major || highest(middle) < major)
  ) {
    if (changes[0] > 0) return [5 * octaves + unit * 500 * drift, octaves];
    const time = sum(
      before.slice(1).map(({ start, end, bpm }) => max(0, end - start - 2) * (major / bpm - 1)),
    );
    return [5 * octaves + (200 * time) / duration, octaves];
  }
  let value = driftBeat * (order.filter((b) => b === major).length - 1);
  for (const [i, change] of changes.entries()) {
    const { start, end, bpm } = before[i],
      next = order[i + 1];
    const gap = (2 * abs(next - bpm)) / (next + bpm);
    value += 4 * gap + 6.5 * change ** 2;
    value += 2 * driftBeat * (end - start) * log(bpm / major) ** 2;
    if (change < 0) value += unit * 0.15;
  }
  return [value, octaves];
}

// Mixed tempo maps use fitted scoring rules.
function mixed(t: TempoMap, value: number, octaves: number) {
  const { order, major, steps, exposure, first, last, low, high, edges, duration, drift } = t;
  const jumps = edges.filter(({ a, b }) => abs(b - a) >= jump),
    n = jumps.length;
  if (!n) {
    if (steps >= 3 && first !== major && exposure >= unit * (entry + 0.5))
      return exposure + 0.5 * steps + 0.6 * Number((first - major) * (last - major) < 0);
    return value;
  }
  const firstMain = order.indexOf(major);
  const after = jumps.filter((e) => e.i > firstMain).map(({ a, b }) => abs(b - a));
  if (
    (first === major || last === major) &&
    after.length === 1 &&
    after[0] < 2 * jump &&
    drift * duration > 5
  )
    return 625 / duration + (2 / 3) * (exposure + 0.5 * steps + 1.5 * (n - 1));
  if (first < major && last === major && after.length) return exposure + 13.5 + (5.5 / 2) * (n - 1);
  const { i, a: before, b: landing } = jumps[0];
  if (n === 1 && i > 1 && i <= firstMain && before < major && major <= landing) {
    const rebound = 12 * (landing > major ? 1 : 0.95);
    return exposure + rebound + rampStep * i + 120 * max(0, first / major - 1);
  }
  const up = jumps.filter(({ a, b }) => a < b).length,
    down = n - up;
  if (first < major && major < last && down) {
    const bonus = 10 * n;
    if (down === 1)
      return max((2 / 3) * exposure + bonus, 9 * highest(jumps.map(({ a, b }) => b / a - 1)));
    return max(value, exposure + unit * min(bonus, 49.5));
  }
  const final = jumps.at(-1)!.i === steps;
  if (first === major && last !== major && steps > n) {
    const abrupt = final && (last < major || last === high);
    const slowTail = high === major && jumps.at(-1)!.b < major;
    if (up && down && (abrupt || slowTail)) {
      const charged = abrupt ? n - 1 + Number(order[steps - 1] > major) : up;
      const ramp = gradual(edges, major) + edges.filter(({ a, b }) => a > b).length;
      const events = 5 * charged + rampStep * ramp;
      return exposure + (abrupt ? max(6.75, events) : events);
    }
    if (high === major) return exposure + 0.95 * 12 * (major / low - 1) + 0.3 * n;
  }
  if (last === major && max(up, down) > 1) {
    if (high === major) value = min(value, exposure + 1.5 * octaves);
    const fine = sum(
      edges.filter(({ a, b }) => abs(a - b) < 10).map(({ a, b }) => 0.1 + 0.15 * Number(b < a)),
    );
    return max(value, exposure + fine);
  }
  if (min(up, down) > 1) return exposure + 4 * n + 0.2 * steps;
  if (high > major && (!up || !down)) {
    const cost = up ? 5.5 : (12 * highest(jumps.map(({ a, b }) => depth(a, b)))) / 2;
    return max(value, exposure + cost);
  }
  if (up && down && last !== major && !final) return exposure + 6.75 * n;
  const lost = sum(
    t.before.map(({ start, end, bpm }) => (end - start) * abs(1 - bpm / major) * depth(bpm, major)),
  );
  return max(value, ((2 / 3) * 625 * lost) / duration);
}
