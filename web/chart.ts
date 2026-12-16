export type Button = { tick: number; length: number };
export type Point = {
  tick: number;
  value: number;
  kind: number;
  curve: number;
  spin: number;
  length: number;
};
export type Tempo = { tick: number; bpm: number; stop: boolean; time: number; ms: number };
export const f = Math.fround;
export const byTick = (a: { tick: number }, b: { tick: number }) => a.tick - b.tick;

export class Chart {
  version = 13;
  res = 48;
  // KSH and KSON keep integer pulses. Convert differences to VOX ticks before rounding.
  pulses = 1;
  tempos: Tempo[] = [];
  lanes: Button[][] = Array.from({ length: 6 }, () => []);
  lasers: Point[][] = [[], []];
  controllers: string[][] = [];
  labels: [number, string][] = [];
  mode = 0;
  strength = 0;
  constant = false;
  endTick = 0;
  get end() {
    return this.seconds(this.endTick);
  }

  tempoAt(tick: number, strict = false) {
    let lo = 0,
      hi = this.tempos.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1,
        t = this.tempos[mid].tick;
      if (t < tick || (!strict && t === tick)) lo = mid + 1;
      else hi = mid;
    }
    return this.tempos[Math.max(0, lo - 1)];
  }
  // TRICKY uses elapsed seconds, while the other clock rounds milliseconds
  // at each change and uses the last tempo strictly before a tick.
  seconds(tick: number) {
    const t = this.tempoAt(tick);
    return t.time + ((60 / t.bpm) * ((tick - t.tick) / this.pulses)) / this.res;
  }
  private ms(tick: number) {
    const t = this.tempoAt(tick, true);
    return f(t.ms + (60000 / t.bpm) * (f((tick - t.tick) / this.pulses) / this.res));
  }
  private times = new Map<number, number>();
  clock(tick: number) {
    let value = this.times.get(tick);
    if (value === undefined) {
      value = f(this.ms(tick) * f(0.001));
      this.times.set(tick, value);
    }
    return value;
  }
  addTempo(tick: number, bpm: number, stop: boolean) {
    const time = this.tempos.length ? this.seconds(tick) : 0;
    const ms = this.tempos.length ? this.ms(tick) : 0;
    this.tempos.push({ tick, bpm: f(bpm), time, ms, stop });
  }
}
export const numeric = (s: string) => Number(s.replace(/^f+|f+$/g, ''));

export function vox(text: string) {
  const chart = new Chart();
  const sections = new Map<string, string[]>();
  let rows: string[] | undefined;
  for (const raw of text.split(/[\r\n]/)) {
    const line = raw.split('//', 1)[0].trim();
    if (line === '#END') rows = undefined;
    else if (/^#[A-Z]/.test(line)) {
      const key = line === '#LOCKED_SPCONTROLER' ? '#SPCONTROLER' : line;
      rows = sections.get(key) ?? [];
      sections.set(key, rows);
    } else if (line && !line.startsWith('#')) rows?.push(line);
  }
  const lines = (key: string) => sections.get('#' + key) ?? [];
  chart.version = Number(lines('FORMAT VERSION').at(-1));
  if (![10, 11, 12, 13].includes(chart.version)) throw Error('VOX version');
  chart.res = Number(lines('BEAT RESOLUTION').at(-1) ?? 48);
  const meters = [{ m: 1, b: 1, t: 0, start: 0, num: 4, den: 4 }];
  function tick(position: string) {
    const [m, b, t] = position.split(',').map(Number);
    let i = meters.length - 1;
    while (i > 0) {
      const p = meters[i];
      if (p.m < m || (p.m === m && (p.b < b || (p.b === b && p.t <= t)))) break;
      i--;
    }
    const p = meters[i];
    return p.start + ((m - p.m) * p.num + b - p.b) * Math.floor((chart.res * 4) / p.den) + t - p.t;
  }
  for (const line of lines('BEAT INFO')) {
    const [pos, num, den] = line.split(/\s+/),
      [m, b, t] = pos.split(',').map(Number);
    meters.push({ m, b, t, start: tick(pos), num: +num, den: +den });
  }
  for (const line of lines('BPM INFO')) {
    const [pos, bpm, flag] = line.split(/\s+/);
    chart.addTempo(tick(pos), +bpm, flag.endsWith('-'));
  }
  chart.endTick = tick(lines('END POSITION').at(-1)!.split(/\s+/)[0]);
  chart.constant = lines('BPM OPTION').some((line) => {
    const row = line.split(/\s+/);
    return row.length === 2 && row[0] === 'ConstantScroll' && row[1] !== '0';
  });
  chart.controllers = lines('SPCONTROLER').map((line) => line.split(/\s+/).slice(1));
  for (const line of lines('POSTEFFECT')) {
    const row = line.split(/\s+/);
    if (row.length !== 9 || row[4] !== '1') continue;
    if (row[3] === 'ColorConversion') {
      if (row[6] === 'Mode') chart.mode = numeric(row[8]);
      if (row[6] === 'Strength') chart.strength = numeric(row[8]);
    } else if (row[3] === 'SetFrameLabel') chart.labels.push([chart.seconds(tick(row[0])), row[6]]);
  }
  chart.lanes = [3, 4, 5, 6, 2, 7].map((i) =>
    lines('TRACK' + i)
      .map((line) => {
        const [pos, length] = line.split(/\s+/, 2);
        return { tick: tick(pos), length: +length };
      })
      .sort(byTick),
  );
  chart.lasers = [1, 8].map((i) =>
    lines('TRACK' + i).map((line) => {
      const [pos, ...fields] = line.split(/\s+/),
        raw = +fields[0];
      const value = chart.version >= 12 ? f(raw) : raw === 63 || raw === 64 ? 0.5 : f(raw * f(1 / 127));
      return {
        tick: tick(pos),
        value,
        kind: +fields[1],
        spin: +fields[2],
        curve: Number(fields[6] ?? 0),
        length: Number(fields[chart.version >= 13 ? 8 : 7] ?? 0),
      };
    }),
  );
  return chart;
}
