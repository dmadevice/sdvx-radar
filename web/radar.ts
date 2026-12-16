import { Chart, type Point, byTick, f, numeric } from './chart';
import { tempoScore, unit, runs } from './tempo';
const { min, max, abs, floor } = Math;
const bend = (x: number, knee: number, slope: number) => (x <= knee ? x : knee + slope * (x - knee));
const scale = (x: number, full: number, multiplier = 200) => f(f(x * multiplier) / f(full));
const sides = [0, 0, 1, 1, 0, 1];

type Press = { tick: number; release: number; side: number };
function presses(chart: Chart) {
  const out: Press[] = [];
  for (const [i, lane] of chart.lanes.entries()) {
    let last: Press | undefined;
    for (const { tick, length } of lane) {
      if (length && last && last.release > last.tick && last.release === tick) last.release += length;
      else {
        last = { tick, release: tick + length, side: sides[i] };
        out.push(last);
      }
    }
  }
  return out.sort(byTick);
}

function* chords<T extends { tick: number }>(items: T[]) {
  for (let i = 0; i < items.length;) {
    let j = i + 1;
    while (j < items.length && items[j].tick === items[i].tick) j++;
    yield items.slice(i, j);
    i = j;
  }
}

function notes(chart: Chart, duration: number) {
  let chips = 0,
    held = 0;
  for (const lane of chart.lanes)
    for (const { tick, length } of lane) {
      if (length) held = f(held + f(chart.clock(tick + length) - chart.clock(tick)));
      else chips++;
    }
  const raw = scale(f(f(chips + held) / duration), 12);
  return floor(raw > 150 ? f(150 + f(f(raw - 150) / f(0.84))) : raw);
}

function peak(chart: Chart, buttons: Press[]) {
  let releases: number[] = [];
  const events = [];
  for (const group of chords(buttons)) {
    const tick = group[0].tick;
    releases = releases.filter((end) => end >= tick);
    const held = releases.length;
    const bonus = f(0.075 * min(held, 2) + 0.1 * max(0, held - 2));
    for (const n of group) if (n.release > tick) releases.push(n.release);
    events.push({ time: chart.clock(tick), weight: 1 + 0.25 * (group.length - 1), bonus });
  }
  let best = 0,
    stop = 0;
  for (const [first, event] of events.entries()) {
    const before = stop;
    while (stop < events.length && f(events[stop].time - event.time) <= 1.25) stop++;
    if (stop === before) continue;
    // Re-sum in press then hold order. Subtracting old events changes rounding.
    let sum = 0;
    for (let i = first; i < stop; i++) sum = f(f(sum + events[i].weight) + events[i].bonus);
    best = max(best, sum);
  }
  return floor(scale(best, 0.8, 5));
}

type Path = { points: Point[]; values: number[]; directions: number[] };
function paths(chart: Chart, lane: Point[]) {
  const out: Path[] = [];
  let start = -1;
  for (const [i, p] of lane.entries()) {
    if (p.kind === 1) start = i;
    if (p.kind !== 2 || start < 0) continue;
    const points = lane.slice(start, i + 1),
      values = [f(points[0].value)],
      directions: number[] = [];
    for (let j = 1; j < points.length; j++) {
      const a = points[j - 1],
        b = points[j],
        last = values[j - 1];
      let value = f(b.value);
      const snap =
        chart.version < 12 || (!a.curve && !b.curve && abs(b.tick - a.tick) > 3 * chart.pulses);
      if (snap && f(abs(value - last)) <= f(0.02068504)) value = last;
      values.push(value);
      directions.push(Math.sign(value - last));
    }
    out.push({ points, values, directions });
    start = -1;
  }
  return out;
}

function tsumami(chart: Chart, lasers: Path[], duration: number) {
  let still = 0,
    moving = 0,
    slams = 0;
  for (const { points, directions } of lasers)
    for (const [i, dir] of directions.entries()) {
      const a = points[i].tick,
        b = points[i + 1].tick;
      if (a === b) {
        if (dir) slams++;
        continue;
      }
      const dt = f(chart.clock(b) - chart.clock(a));
      if (dir) moving = f(moving + dt);
      else still = f(still + dt);
    }
  const time = f(still + f(4 * moving));
  return floor(scale(f(f(time / duration) + f((slams * min(slams, 400)) / 120000)), 4.56));
}

type Stretch = {
  start: number;
  end: number;
  opens: boolean;
  slam: boolean;
  bounds: number[];
  tick: number;
};
function stretches(chart: Chart, paths: Path[]) {
  const out: Stretch[] = [];
  for (const { points, directions } of paths) {
    const times = points.map((p) => chart.clock(p.tick));
    const cuts: number[] = [];
    function finish(stop: number) {
      if (!cuts.length) return;
      const first = cuts[0];
      cuts.push(stop);
      const bounds = cuts.map((i) => times[i]);
      if (!first) bounds[0] = f(bounds[0] - f(0.1));
      if (stop === directions.length) bounds[bounds.length - 1] = f(bounds.at(-1)! + f(0.1));
      out.push({
        start: bounds[0],
        end: bounds.at(-1)!,
        opens: first === 0,
        slam: points[first].tick === points[first + 1].tick,
        bounds,
        tick: points[0].tick,
      });
      cuts.length = 0;
    }
    for (const [first, stop, dir] of runs(directions)) {
      if (dir || (stop - first < directions.length && f(times[stop] - times[first]) <= 0.25))
        cuts.push(first);
      else finish(first);
    }
    finish(directions.length);
  }
  return out.sort((a, b) => a.start - b.start);
}

type Contact = Press & { start: number; end: number; touch: number[]; active: boolean };
function contacts(chart: Chart, buttons: Press[], spans: Stretch[][]): Contact[] {
  const first = [0, 0];
  return buttons.map((n) => {
    const start = chart.clock(n.tick),
      end = chart.clock(n.release),
      touch: number[] = [];
    let active = false;
    for (const [side, lane] of spans.entries()) {
      while (first[side] < lane.length && lane[first[side]].end < start) first[side]++;
      for (let i = first[side]; i < lane.length && lane[i].start <= end; i++) {
        if (lane[i].end < start) continue;
        active = true;
        if (side === n.side) touch.push(i);
      }
    }
    return { ...n, start, end, touch, active };
  });
}

function onehand(hits: Contact[], duration: number) {
  let count = 0;
  for (const n of hits) if (n.active) count = f(count + f(1 + f(n.end - n.start)));
  return floor(scale(f(count / duration), 4.15));
}

// Moving sections starting on the same tick share one distance test.
function farStarts(paths: Path[], side: number) {
  const far = new Set<number>();
  let previous = -1;
  for (const { points, values, directions } of paths) {
    const tick = points[0].tick;
    for (const [i, dir] of directions.entries()) {
      if (!dir) continue;
      if (tick !== previous && abs(values[i] - side) >= f(0.9)) far.add(tick);
      if (abs(values[i + 1] - side) < 0.5) far.delete(tick);
      previous = tick;
    }
  }
  return far;
}

function handtrip(hits: Contact[], spans: Stretch[][], paths: Path[][], duration: number) {
  const far = paths.map(farStarts),
    seen = [new Set<number>(), new Set<number>()];
  const held: (Contact | undefined)[] = [],
    ends = new Map<number, Set<number>>();
  let previous = -Infinity,
    previousSides = new Set<number>();
  let count = 0,
    bonus = 0,
    extra = 0;
  for (const group of chords(hits)) {
    const { tick, start, side } = group[0];
    const releases = ends.get(tick) ?? new Set<number>();
    ends.delete(tick);
    const eligible = new Set(releases);
    if (f(start - previous) <= 1) for (const s of previousSides) eligible.add(s);
    previous = start;
    previousSides = releases;
    for (const n of group) if (n.release === tick) previousSides.add(n.side);

    // The second longest hold covers pieces shared by at least two presses.
    const multiple = group.length > 1;
    if (group.every((n) => n.side === side) && (multiple || far[side].size)) {
      const note = multiple ? [...group].sort((a, b) => a.release - b.release).at(-2)! : group[0];
      for (const k of note.touch) {
        const { bounds, tick: section } = spans[side][k];
        let pieces = 0;
        for (let i = 1; i < bounds.length; i++)
          if (bounds[i - 1] <= note.end && start <= bounds[i]) pieces++;
        if (multiple) bonus += pieces;
        if (far[side].has(section)) {
          const prior = held[side];
          extra += (multiple ? 3 : 4) * pieces;
          if (prior && prior.release > tick && prior.touch.includes(k)) extra++;
        }
      }
    }
    for (const s of [0, 1])
      for (const n of group) {
        if (n.side !== s) continue;
        for (const k of n.touch) {
          if (seen[s].has(k)) continue;
          seen[s].add(k);
          const span = spans[s][k];
          if (eligible.has(s) && span.opens && start <= span.bounds[1]) bonus += span.slam ? 0.8 : 0.3;
        }
      }
    for (const n of group) {
      if (n.touch.length) count = f(count + f(1 + 0.5 * f(n.end - n.start)));
      if (n.release > tick) {
        if (!ends.has(n.release)) ends.set(n.release, new Set());
        ends.get(n.release)!.add(n.side);
        const prior = held[n.side];
        if (!prior || n.release > prior.release) held[n.side] = n;
      }
    }
  }
  const value = scale(f(f(count + bonus + extra) / duration), 1.56);
  return floor(bend(bend(value, 100, 0.78), 150, 0.5625));
}

function cameraValue(token: string) {
  if (token.startsWith('d')) {
    const degrees = f(Number(token.slice(1)));
    return f(f(degrees * f(Math.PI)) * f(1 / 180));
  }
  if (token.startsWith('f')) return f(numeric(token));
  return numeric(token);
}

function cameraRange(
  chart: Chart,
  kind: string,
  index: string,
  center: number,
  left: number,
  right: number,
) {
  let c = (right - left) / 2,
    b = left + c,
    low = 0,
    high = 0;
  const curve = (x: number) => b * x * x + c * x;
  function include(value: number) {
    low = min(low, value);
    high = max(high, value);
  }
  for (const row of chart.controllers) {
    if (row[0] === 'Realize' && row[1] === index) {
      const [l, mid, r] = row.slice(3, 6).map(cameraValue);
      center = mid;
      c = (r - l) / 2;
      b = l - center + c;
    } else if (row[0] === kind) {
      // f (direct) and d (degrees) are absolute endpoints, not curve inputs.
      const inputs: number[] = [];
      for (const token of row.slice(3, 5)) {
        const value = cameraValue(token);
        if (/^[fd]/.test(token)) include(value - center);
        else {
          inputs.push(value);
          include(curve(value));
        }
      }
      if (inputs.length === 2 && b) {
        const vertex = -c / (2 * b);
        if (min(...inputs) < vertex && vertex < max(...inputs)) include(curve(vertex));
      }
    }
  }
  return high - low;
}

function spins(chart: Chart, paths: Path[]) {
  const starts = paths.map(({ points }) => ({
    time: chart.clock(points[0].tick),
    weight: points[0].tick === points[1].tick ? 2 : 1,
  }));
  type TimedNote = { tick: number; time: number };
  const timed = ({ tick }: { tick: number }) => ({ tick, time: chart.clock(tick) });
  let chips: TimedNote[] | undefined, turns: TimedNote[] | undefined;
  let total = 0;
  for (const lane of chart.lasers)
    for (let i = 0; i + 1 < lane.length; i++) {
      const { tick, spin, length } = lane[i];
      if (!spin || tick !== lane[i + 1].tick) continue;
      const base = spin === 6 ? 1 : spin === 7 ? 3 : spin;
      const beats = (spin === 6 || spin === 7 ? length / 10 : length) || [0, 7, 2, 3, 9, 3][base];
      if (!beats || base > 5) throw Error('Unknown spin');
      const start = chart.clock(tick),
        duration = f(f(60 / chart.tempoAt(tick).bpm) * beats),
        end = f(start + duration);
      chips ??= chart.lanes.flat().filter((n) => !n.length).map(timed);
      if (base === 5) {
        if (!turns) {
          turns = [];
          for (const path of paths)
            for (const [first] of runs(path.directions)) turns.push(timed(path.points[first]));
        }
        let count = 0;
        for (const chip of chips) if (chip.tick >= tick && chip.time <= end) count++;
        for (const turn of turns) if (turn.tick >= tick && turn.time <= end) count += 2;
        total += unit * count;
      } else if (base === 4 || duration <= 3) {
        const first = start + 0.1;
        for (const { time, weight } of starts)
          if (first < time && time < end + 0.25) total += (8 * unit * weight) / (time <= end ? 1 : 2);
        const last =
          base === 1 || base === 4 ? min(f(start + duration / 2), start + duration / 3 + 0.25) : end;
        let count = 0;
        for (const { time } of chips) if (first < time && time < last) count++;
        total += 8 * unit * count;
      }
    }
  return bend(total, 100 * unit, 0.275);
}

function jacks(chart: Chart) {
  const rank = new Map(
    [...new Set(chart.lanes.flat().map((n) => n.tick))]
      .sort((a, b) => a - b)
      .map((tick, i) => [tick, i]),
  );
  let longest = 0,
    fastest = 1,
    count = 0;
  for (const lane of chart.lanes) {
    const chips = lane.filter((n) => !n.length);
    let gaps = 0,
      span = 0;
    function finish() {
      longest = max(longest, gaps);
      if (gaps >= 4) {
        count++;
        fastest = max(fastest, gaps / span);
      }
      gaps = span = 0;
    }
    for (let i = 1; i < chips.length; i++) {
      const a = chips[i - 1].tick,
        b = chips[i].tick,
        gap = chart.clock(b) - chart.clock(a);
      if (rank.get(b) !== rank.get(a)! + 1 || gap >= 0.125) finish();
      else {
        gaps++;
        span += gap;
      }
    }
    finish();
  }
  return bend((longest * fastest * (10 + count)) / 12, 100 * unit, 0.6 * unit);
}

function inversion(chart: Chart) {
  if (chart.mode !== 3 || chart.strength <= 0 || chart.strength > 100) return 0;
  const labels = chart.labels.sort(([a, x], [b, y]) => a - b || (x < y ? -1 : x > y ? 1 : 0));
  let seconds = 0;
  for (let i = 1; i < labels.length; i++)
    if (labels[i][1] === labels[i - 1][1] + 'b') seconds += labels[i][0] - labels[i - 1][0];
  return (0.95 * 625 * ((chart.strength / 100) * seconds)) / chart.end;
}

function tricky(chart: Chart, lasers: Path[]) {
  const rad = Math.PI / 180;
  const camera =
    unit *
    (cameraRange(chart, 'CAM_Radi', '3', f(60.12), 43, 50) +
      cameraRange(chart, 'CAM_RotX', '4', f(41.28 * rad), 25 * rad, 48.5 * rad));
  const terms = [camera, jacks(chart), spins(chart, lasers), tempoScore(chart)];
  const largest = max(...terms);
  const value =
    largest +
    ((1 - 0.95) / (2 * unit)) * (terms.reduce((a, b) => a + b, 0) - largest) +
    inversion(chart);
  return floor(bend(value, 50, 1 + 2 / 13) + 1e-9);
}

export function radar(chart: Chart) {
  const duration = chart.clock(chart.endTick);
  const buttons = presses(chart),
    lanes = chart.lasers.map((lane) => paths(chart, lane)),
    lasers = lanes.flat();
  const spans = lanes.map((lane) => stretches(chart, lane)),
    hits = contacts(chart, buttons, spans);
  return {
    notes: notes(chart, duration),
    peak: peak(chart, buttons),
    tsumami: tsumami(chart, lasers, duration),
    onehand: onehand(hits, duration),
    tricky: tricky(chart, lasers),
    handtrip: handtrip(hits, spans, lanes, duration),
  };
}
