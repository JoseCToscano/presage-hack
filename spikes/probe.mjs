// Signal probe: how fast does each SmartSpectra signal arrive, how late, and when does it turn stable?
// Usage: node --env-file=../.env probe.mjs [--file video.mp4] [--all] [--secs 90]
// Writes every decoded packet to out/<run>.jsonl (gitignored) so sessions can be replayed and analysed offline.
import { mkdirSync, createWriteStream } from 'node:fs';
import {
  SmartSpectraSDK, CameraSelection, decodeMetrics,
  breathingMetrics, cardioMetrics, faceMetrics, micromotionMetrics, edaMetrics,
} from '@smartspectra/node-sdk';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const file = opt('--file');
const secs = Number(opt('--secs') ?? 90);
const apiKey = process.env.SMARTSPECTRA_API_KEY;
if (!apiKey) { console.error('Set SMARTSPECTRA_API_KEY in ../.env'); process.exit(1); }

const requestedMetrics = [...breathingMetrics, ...cardioMetrics, ...faceMetrics,
  ...(args.includes('--all') ? [...micromotionMetrics, ...edaMetrics] : [])];
const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics, enableTelemetry: false });

mkdirSync('out', { recursive: true });
const run = new Date().toISOString().replace(/[:.]/g, '-');
const log = createWriteStream(`out/${run}.jsonl`);
const t0 = Date.now();
const stats = {}; // "group.field" -> { n, firstMs, stableMs, last, lagMs }
let packets = 0;

const summarize = (s) =>
  s.value ?? s.detected ?? s.rmssd ??
  (s.scores && [...s.scores].sort((a, b) => b.confidence - a.confidence)[0]?.type) ??
  (Array.isArray(s.value) ? `${s.value.length} pts` : '?');

sdk.on('metrics', (buf, ts) => {
  const m = decodeMetrics(buf);
  if (Buffer.isBuffer(m)) return;
  packets++;
  const nowMs = Date.now();
  log.write(JSON.stringify({ t: nowMs - t0, ts, m }) + '\n');
  for (const [group, fields] of Object.entries(m)) {
    if (!fields || typeof fields !== 'object') continue;
    for (const [field, arr] of Object.entries(fields)) {
      if (!Array.isArray(arr) || arr.length === 0) continue;
      const k = `${group}.${field}`;
      const st = (stats[k] ??= { n: 0, firstMs: nowMs - t0, stableMs: null });
      const last = arr.at(-1);
      st.n += arr.length;
      if (last.stable && st.stableMs === null) st.stableMs = nowMs - t0;
      st.last = summarize(last);
      st.stable = last.stable;
      st.conf = last.confidence;
      // Sample timestamps are µs since epoch; the gap to now is the real end-to-end lag.
      const tsUs = Number(last.timestamp ?? 0);
      if (tsUs > 1e15) st.lagMs = Math.round(nowMs - tsUs / 1000);
    }
  }
});

let lastValidation;
sdk.on('validationStatus', (code, _ts, hint) => {
  if (code !== lastValidation) console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] validation ${code} ${hint ?? ''}`);
  lastValidation = code;
});
sdk.on('processingStatus', (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] status ${s}`));
sdk.on('error', (code, msg, retryable) => console.error('SDK error', code, msg, { retryable }));

const report = () => {
  const el = (Date.now() - t0) / 1000;
  console.log(`\n--- ${el.toFixed(0)}s, ${packets} packets (${(packets / el).toFixed(1)}/s)`);
  console.table(Object.fromEntries(Object.entries(stats).map(([k, s]) => [k, {
    'samples/s': +(s.n / el).toFixed(1), 'first(s)': +(s.firstMs / 1000).toFixed(1),
    'stable@(s)': s.stableMs === null ? '-' : +(s.stableMs / 1000).toFixed(1),
    'lag(ms)': s.lagMs ?? '-', conf: s.conf === undefined ? '-' : +s.conf.toFixed(0), last: String(s.last).slice(0, 24),
  }])));
};
const timer = setInterval(report, 5000);

const stop = async () => {
  clearInterval(timer); report();
  await sdk.stopAsync(); await sdk.destroy(); log.end();
  console.log(`raw packets: out/${run}.jsonl`);
  process.exit(0);
};
process.on('SIGINT', stop);
setTimeout(stop, secs * 1000);

if (file) sdk.useFile(file); else sdk.useCamera(CameraSelection.default);
sdk.start();
console.log(`Probing ${file ?? 'default camera'} for ${secs}s. Sit still, face and chest visible. Ctrl+C to stop.`);
