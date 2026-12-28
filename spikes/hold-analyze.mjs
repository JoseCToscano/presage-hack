// For each cued hold: how fast does the chest trace go flat, does it stay flat, and are there false holds while breathing?
// Usage: node hold-analyze.mjs out/hold-<time>.jsonl
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

// "Flat" = range of the trace over the last WIN seconds is below THRESH × the person's normal breath range.
const WIN = 0.6, THRESH = 0.25;

export function flatFlags(samples, breathRange) {
  const out = []; let j = 0;
  for (let i = 0; i < samples.length; i++) {
    while (samples[i].t - samples[j].t > WIN * 1000) j++;
    let lo = Infinity, hi = -Infinity;
    for (let k = j; k <= i; k++) { lo = Math.min(lo, samples[k].v); hi = Math.max(hi, samples[k].v); }
    out.push(samples[i].t - samples[j].t >= WIN * 900 && hi - lo < THRESH * breathRange);
  }
  return out;
}

// self-check: a sine with a flat middle is flagged flat only in the middle
{
  const s = Array.from({ length: 300 }, (_, i) => ({ t: i * 33, v: i > 100 && i < 200 ? 0 : 3 * Math.sin(i / 15) }));
  const f = flatFlags(s, 6);
  assert(f[180] && !f[60] && !f[260], 'flatFlags self-check');
}

if (process.argv[2]) {
  const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(JSON.parse);
  const samples = rows.filter((r) => r.v !== undefined);
  const holds = rows.filter((r) => r.hold);
  const firstHold = holds[0]?.t ?? Infinity;
  const base = samples.filter((s) => s.t < firstHold).map((s) => s.v);
  const sorted = [...base].sort((a, b) => a - b);
  const breathRange = sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.05)];
  console.log(`samples ${samples.length}, baseline breath range (p5–p95) ${breathRange.toFixed(2)}`);
  const flat = flatFlags(samples, breathRange);

  for (const h of holds.filter((r) => r.hold === 'start')) {
    const end = holds.find((r) => r.hold === 'end' && r.i === h.i).t;
    const idx = samples.map((s, i) => i).filter((i) => samples[i].t >= h.t && samples[i].t <= end);
    const firstFlat = idx.find((i) => flat[i]);
    const share = idx.filter((i) => flat[i]).length / idx.length;
    const vals = idx.map((i) => samples[i].v);
    console.log(`hold ${h.i + 1} (${h.secs}s): flat after ${firstFlat === undefined ? 'NEVER' : ((samples[firstFlat].t - h.t) / 1000).toFixed(2) + 's'}, ` +
      `flat ${(share * 100).toFixed(0)}% of hold, range ${(Math.max(...vals) - Math.min(...vals)).toFixed(2)}`);
  }
  // false holds: flat stretches ≥0.5 s during breathing (≥3 s away from any hold)
  const inHoldZone = (t) => holds.some((h) => h.hold === 'start' &&
    t >= h.t - 1000 && t <= holds.find((e) => e.hold === 'end' && e.i === h.i).t + 3000);
  let falseHolds = 0, run = 0;
  for (let i = 0; i < samples.length; i++) {
    if (flat[i] && !inHoldZone(samples[i].t) && samples[i].t > (rows.find((r) => r.cue)?.t ?? 0) + 3000) run++;
    else { if (run * 33 >= 500) falseHolds++; run = 0; }
  }
  console.log(`false holds while breathing normally: ${falseHolds}`);
  console.log(`blinks logged: ${rows.filter((r) => r.blink === true).length}`);
}
