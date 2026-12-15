import { vox } from './chart';
import { kson, readKsh } from './kson';
import { radar } from './radar';

export function analyze(name: string, bytes: Uint8Array) {
  const ext = name.split('.').pop()?.toLowerCase();
  const text = new TextDecoder(ext === 'vox' ? 'latin1' : 'utf-8').decode(bytes);
  const chart = ext === 'vox' ? vox(text) : kson(ext === 'ksh' ? readKsh(text) : JSON.parse(text));
  const duration = chart.end;
  if (!(duration > 0 && Number.isFinite(duration))) throw Error('Invalid chart duration');
  const bpm = [Infinity, 0];
  for (const t of chart.tempos) {
    bpm[0] = Math.min(bpm[0], t.bpm);
    bpm[1] = Math.max(bpm[1], t.bpm);
  }
  const scores = radar(chart);
  if (!Object.values(scores).every(Number.isFinite)) throw Error('Invalid scores');
  return { scores, duration, bpm };
}
