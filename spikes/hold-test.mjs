// Breath-hold test: does the chest trace go flat within 0.5 s of a real hold?
// Waits until the SDK is measuring, then speaks cues (macOS `say`) and logs them next to every trace sample.
// Usage: node --env-file=../.env hold-test.mjs   → out/hold-<time>.jsonl  (analyse with hold-analyze.mjs)
import { createWriteStream, mkdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { SmartSpectraSDK, CameraSelection, decodeMetrics, breathingMetrics, faceMetrics } from '@smartspectra/node-sdk';

const apiKey = process.env.SMARTSPECTRA_API_KEY;
if (!apiKey) { console.error('Set SMARTSPECTRA_API_KEY in ../.env'); process.exit(1); }

const HOLDS = [4, 6, 8, 5, 10];       // seconds per hold
const BREATHE = 12;                   // normal breathing between holds
mkdirSync('out', { recursive: true });
const file = `out/hold-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
const log = createWriteStream(file);
const t0 = Date.now();
const write = (o) => log.write(JSON.stringify({ t: Date.now() - t0, ...o }) + '\n');
const say = (text) => { console.log(`\n>>> ${text.toUpperCase()}\n`); execFile('say', [text]); write({ cue: text }); };

const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [...breathingMetrics, ...faceMetrics], enableTelemetry: false });
let traceSeen = 0, started = false, lastHint;

sdk.on('validationStatus', (code, _ts, hint) => {
  if (hint !== lastHint) { console.log(`framing: ${hint}`); write({ validation: code, hint }); lastHint = hint; }
});
sdk.on('error', (code, msg) => write({ error: code, msg }));
sdk.on('metrics', (buf) => {
  const m = decodeMetrics(buf);
  if (Buffer.isBuffer(m)) return;
  const trace = m.breathing?.upperTrace ?? [];
  const blink = m.face?.blinking?.at(-1)?.detected;
  for (const s of trace) write({ ts: Number(s.timestamp), v: s.value });
  if (blink !== undefined) write({ blink });
  traceSeen += trace.length;
  if (!started && traceSeen > 60) { started = true; runCues(); } // ~2 s of trace = measuring
});

const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
async function runCues() {
  say('Measuring. Breathe normally. Stay still.');
  await wait(BREATHE);
  for (const [i, secs] of HOLDS.entries()) {
    say(`Exhale and hold`); write({ hold: 'start', secs, i });
    await wait(secs);
    say('Breathe'); write({ hold: 'end', i });
    await wait(BREATHE);
  }
  say('Done. Thank you.');
  await wait(1.5);
  await sdk.stopAsync().catch(() => {}); await sdk.destroy().catch(() => {});
  log.end(() => { console.log(`saved ${file}`); process.exit(0); });
}

setTimeout(() => { console.error('Gave up: SDK never started measuring in 3 min (framing).'); process.exit(2); }, 180_000);
sdk.useCamera(CameraSelection.default);
sdk.start();
console.log('Sit back so your face AND chest (to mid-torso) are in view, good light, stay still, don\'t talk.\nCues are spoken out loud once measuring starts.');
