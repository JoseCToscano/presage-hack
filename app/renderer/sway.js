// Pure scope-sway model, driven by the live chest breathing trace. No DOM, so `node --test` can check it.
// Why speed and not a hold detector: in our hold test a binary detector missed holds or fired during the
// natural pause at the end of an exhale, while trace speed separated holds from breathing 3.5× (README, "What didn't work").

const SPEED_LAG_MS = 500;   // speed = change of the trace over the last 0.5 s
const SMOOTH_MS = 250;      // EMA time constant on speed
const STEADY_BELOW = 0.45;  // normalised speed under this = steady (hold median 0.28, breathing p25 0.45)
const TREMOR_AFTER_MS = 5000; // steady longer than this and the muscles start to shake, as in real shooting
const TREMOR_RAMP_MS = 4000;  // from no tremor to full tremor
const EXHALED_BELOW = 0.1;   // chest position (−1 empty … +1 full): the pause counts only on the breathed-out side

export function calibrate(samples) {
  // samples: [{t (ms), v}] of ≥10 s normal breathing
  if (samples.length < 50) throw new Error('need at least 50 trace samples to calibrate');
  const speeds = speedSeries(samples).filter((s) => s !== null);
  const sorted = [...speeds].sort((a, b) => a - b);
  const vals = samples.map((s) => s.v).sort((a, b) => a - b);
  return {
    baselineSpeed: Math.max(sorted[Math.floor(sorted.length / 2)], 1e-3),
    mean: samples.reduce((a, s) => a + s.v, 0) / samples.length,
    range: Math.max(vals[Math.floor(vals.length * 0.95)] - vals[Math.floor(vals.length * 0.05)], 1e-3),
  };
}

function speedSeries(samples) {
  let j = 0;
  return samples.map((s) => {
    while (j < samples.length - 1 && s.t - samples[j + 1].t >= SPEED_LAG_MS) j++;
    const dt = s.t - samples[j].t;
    return dt >= SPEED_LAG_MS * 0.8 ? Math.abs(s.v - samples[j].v) / (dt / 1000) : null;
  });
}

export function createSway(cal) {
  return { cal, buf: [], speed: null, norm: 1, steadyMs: 0, lastT: null };
}

// Feed one trace sample. Returns the state (mutated) for convenience.
export function pushSample(st, sample) {
  st.buf.push(sample);
  while (st.buf.length > 2 && sample.t - st.buf[1].t >= SPEED_LAG_MS) st.buf.shift();
  const first = st.buf[0];
  const dt = sample.t - first.t;
  if (dt >= SPEED_LAG_MS * 0.8) {
    const raw = Math.abs(sample.v - first.v) / (dt / 1000);
    const step = st.lastT === null ? 0 : sample.t - st.lastT;
    const a = st.speed === null ? 1 : 1 - Math.exp(-step / SMOOTH_MS);
    st.speed = st.speed === null ? raw : st.speed + a * (raw - st.speed);
    st.norm = st.speed / st.cal.baselineSpeed;
    if (st.lastT !== null) st.steadyMs = st.norm < STEADY_BELOW ? st.steadyMs + step : 0;
  }
  st.lastT = sample.t;
  st.v = sample.v;
  return st;
}

// Where the chest sits between your usual empty (−1) and full (+1) lungs.
export const chest = (st) => (st.v === undefined ? 0 : Math.max(-1, Math.min(1, (st.v - st.cal.mean) / st.cal.range)));
// Steady = the trace has gone still AND you have breathed out: a still chest with full lungs is not the pause.
export const isSteady = (st) => st.norm < STEADY_BELOW && chest(st) < EXHALED_BELOW;
export const tremor = (st) => Math.min(1, Math.max(0, (st.steadyMs - TREMOR_AFTER_MS) / TREMOR_RAMP_MS));

const smoothstep = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

// How far the sight strays, in stage-1 target radii. Tuned so breath decides the shot: see the hit-rate test.
const STILL = 0.4, MOVING = 2.3, SHAKE = 1.5;
// Still only in the breathed-out pause: holding on full lungs still leaves part of the sway.
export const amplitude = (st) => STILL + MOVING * Math.max(smoothstep(STEADY_BELOW, 0.8, st.norm), 0.6 * smoothstep(EXHALED_BELOW, 0.5, chest(st)));

// Sight offset at render time `nowMs`; size = stage-1 target radius in px.
// Vertical follows the chest (inhale lifts the sight); the wander keeps mid-breath shots off the bullseye even
// when the chest passes through its average position, which is when it moves fastest.
export function offset(st, nowMs, size = 1) {
  if (st.v === undefined) return { x: 0, y: 0 };
  const a = amplitude(st) * size;
  const c = chest(st);
  const tr = tremor(st);
  const shake = tr > 0 ? (0.8 + tr) * SHAKE * size : 0;
  return {
    x: a * 0.85 * Math.sin(nowMs / 430) + shake * Math.sin(nowMs / 47),
    y: a * (0.65 * Math.cos(nowMs / 610) - 0.6 * c) + shake * Math.cos(nowMs / 61),
  };
}

export const consts = { STEADY_BELOW, TREMOR_AFTER_MS, SPEED_LAG_MS, EXHALED_BELOW };
