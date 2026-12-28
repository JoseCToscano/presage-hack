import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calibrate, createSway, pushSample, isSteady, tremor, offset } from '../renderer/sway.js';

const HZ = 30;
const breathing = (secs, t0 = 0) => // 12 breaths/min, amplitude ±3, like the real trace
  Array.from({ length: secs * HZ }, (_, i) => ({ t: t0 + (i * 1000) / HZ, v: 3 * Math.sin((2 * Math.PI * i) / (5 * HZ)) }));
const hold = (secs, t0, v = -1) => // flat with a slow drift, as observed during real holds
  Array.from({ length: secs * HZ }, (_, i) => ({ t: t0 + (i * 1000) / HZ, v: v + 0.1 * (i / HZ) }));

test('calibration: breathing gives a positive baseline speed and range', () => {
  const cal = calibrate(breathing(15));
  assert.ok(cal.baselineSpeed > 1 && cal.baselineSpeed < 6, `speed ${cal.baselineSpeed}`);
  assert.ok(cal.range > 4 && cal.range < 7, `range ${cal.range}`);
});

test('breathing is not steady; a hold becomes steady within a second', () => {
  const cal = calibrate(breathing(15));
  const st = createSway(cal);
  breathing(10).forEach((s) => pushSample(st, s));
  assert.equal(isSteady(st), false);
  const h = hold(3, 10_000);
  let steadyAt = null;
  h.forEach((s) => { pushSample(st, s); if (steadyAt === null && isSteady(st)) steadyAt = s.t - 10_000; });
  assert.ok(steadyAt !== null && steadyAt < 1000, `steady after ${steadyAt} ms`);
});

test('tremor starts only after holding steady for more than 5 s', () => {
  const cal = calibrate(breathing(15));
  const st = createSway(cal);
  breathing(5).forEach((s) => pushSample(st, s));
  hold(4, 5000).forEach((s) => pushSample(st, s));
  assert.equal(tremor(st), 0);
  hold(6, 9000, -0.6).forEach((s) => pushSample(st, s));
  assert.ok(tremor(st) > 0.3, `tremor ${tremor(st)}`);
});

test('offset is smaller when steady than while breathing', () => {
  const cal = calibrate(breathing(15));
  const mag = (st) => { let m = 0; for (let t = 0; t < 4000; t += 50) { const o = offset(st, t); m = Math.max(m, Math.hypot(o.x, o.y)); } return m; };
  const b = createSway(cal); breathing(8).forEach((s) => pushSample(b, s));
  const h = createSway(cal); breathing(5).forEach((s) => pushSample(h, s)); hold(2, 5000, 0).forEach((s) => pushSample(h, s));
  assert.ok(mag(h) < mag(b) * 0.6, `steady ${mag(h)} vs breathing ${mag(b)}`);
});

test('breath decides the shot: pause hits, mid-breath and shaking mostly miss', () => {
  const st = createSway(calibrate(breathing(15)));
  const n = { pause: [0, 0], moving: [0, 0], shaking: [0, 0] };
  let t0 = 0;
  for (let cycle = 0; cycle < 6; cycle++) {
    for (const s of [...breathing(10, t0), ...hold(12, t0 + 10_000)]) {
      pushSample(st, s);
      const k = tremor(st) > 0 ? 'shaking' : isSteady(st) ? 'pause' : 'moving';
      for (let phase = 0; phase < 20; phase++) {
        const o = offset(st, s.t + phase * 1777);
        n[k][1]++; n[k][0] += Math.hypot(o.x, o.y) <= 1;
        if (k === 'pause') assert.ok(Math.hypot(o.x, o.y) <= 0.7, 'a steady scope must hit even the smallest target');
      }
    }
    t0 += 22_000;
  }
  const rate = (k) => n[k][0] / n[k][1];
  assert.ok(rate('pause') >= 0.9, `pause ${rate('pause')}`);
  assert.ok(rate('moving') <= 0.3, `moving ${rate('moving')}`);
  assert.ok(rate('shaking') <= 0.4, `shaking ${rate('shaking')}`);
});

test('holding on full lungs is not the pause: the scope stays partly unsettled', () => {
  const st = createSway(calibrate(breathing(15)));
  breathing(5).forEach((s) => pushSample(st, s));
  hold(3, 5000, 2.8).forEach((s) => pushSample(st, s)); // breath held at the top of an inhale
  assert.equal(isSteady(st), false);
  const worst = Math.max(...Array.from({ length: 80 }, (_, i) => { const o = offset(st, i * 50); return Math.hypot(o.x, o.y); }));
  assert.ok(worst > 1, `full-lung hold strays ${worst.toFixed(2)} radii`);
});

test('on real recorded breathing (the bundled demo), the pause hits and mid-breath mostly misses', () => {
  const rows = readFileSync(new URL('../demo/breathing-sample.jsonl', import.meta.url), 'utf8').trim().split('\n')
    .map((l) => JSON.parse(l)).filter((r) => r.v !== undefined).map((r) => ({ t: r.t, v: r.v }));
  const t0 = rows[0].t, cal = calibrate(rows.filter((r) => r.t - t0 < 15_000));
  const st = createSway(cal), n = { pause: [0, 0], moving: [0, 0] };
  for (const s of rows.filter((r) => r.t - t0 >= 15_000)) {
    pushSample(st, s);
    if (tremor(st) > 0) continue;
    const k = isSteady(st) ? 'pause' : 'moving';
    for (let phase = 0; phase < 8; phase++) { const o = offset(st, s.t + phase * 1777); n[k][1]++; n[k][0] += Math.hypot(o.x, o.y) <= 0.85; } // stage-2 plate
  }
  const rate = (k) => n[k][0] / n[k][1];
  assert.ok(n.pause[1] > 500, 'the recording has pauses');
  assert.ok(rate('pause') >= 0.85, `pause ${rate('pause').toFixed(2)}`);
  assert.ok(rate('moving') <= 0.4, `moving ${rate('moving').toFixed(2)}`);
});
