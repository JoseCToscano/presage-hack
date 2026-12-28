// Hit rate by breathing state on a real recording, assuming the right target is selected.
// Usage: node hit-rates.mjs out/hold-<time>.jsonl
import { readFileSync } from 'node:fs';
import { calibrate, createSway, pushSample, isSteady, tremor, offset } from '../app/renderer/sway.js';
const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(JSON.parse);
const S = rows.filter((r) => r.v !== undefined), h0 = rows.find((r) => r.hold).t, c0 = rows.find((r) => r.cue).t;
for (const [stage, radius] of [[1, 1], [2, 0.85], [3, 0.7]]) {
  const st = createSway(calibrate(S.filter((s) => s.t > c0 && s.t < h0)));
  const n = { any: [0, 0], pause: [0, 0], moving: [0, 0], shaking: [0, 0] };
  for (const s of S) {
    pushSample(st, s);
    if (s.t < h0) continue;
    for (let p = 0; p < 20; p++) {
      const o = offset(st, s.t + p * 1777), hit = Math.hypot(o.x, o.y) <= radius;
      for (const k of ['any', tremor(st) > 0 ? 'shaking' : isSteady(st) ? 'pause' : 'moving']) { n[k][0] += hit; n[k][1]++; }
    }
  }
  console.log(`stage ${stage}:`, Object.entries(n).map(([k, [h, c]]) => `${k} ${(100 * h / c).toFixed(0)}% (${(100 * c / n.any[1]).toFixed(0)}% of time)`).join(', '));
}
