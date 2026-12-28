// Accomplice test: can the app read which die face you secretly signal with a blink?
// Each round: shake/peek/cover, the app calls 1–6 (random order, 2 passes), you blink once right after your number.
// The app locks its guess, then you type the real number. Logs to out/accomplice-<time>.jsonl.
// Usage: node --env-file=../.env accomplice-test.mjs
import { createWriteStream, mkdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import assert from 'node:assert';
import { SmartSpectraSDK, CameraSelection, decodeMetrics, faceMetrics } from '@smartspectra/node-sdk';

const ROUNDS = 10, PASSES = 2, SLOT_MS = 2000;
const FROM = 250, TO = 1900; // count a blink onset for a face if it starts this long after the face is called (reaction time)

// Score = blink onsets inside each face's windows; guess = top face, or null on a tie / no blinks.
export function guess(calls, onsets) {
  const score = [0, 0, 0, 0, 0, 0, 0];
  for (const t of onsets) for (const c of calls) if (t >= c.t + FROM && t < c.t + TO) score[c.face]++;
  const best = Math.max(...score.slice(1));
  const top = score.map((s, f) => f).filter((f) => f > 0 && score[f] === best);
  return { score: score.slice(1), face: best > 0 && top.length === 1 ? top[0] : null };
}
{ // self-check: blinks 0.6 s after face 4 in both passes → 4; no blinks → null
  const calls = [1, 4, 2].map((face, i) => ({ face, t: i * 2000 }));
  assert.equal(guess(calls, [2600, 2700]).face, 4);
  assert.equal(guess(calls, []).face, null);
}

const apiKey = process.env.SMARTSPECTRA_API_KEY;
if (!apiKey) { console.error('Set SMARTSPECTRA_API_KEY in ../.env'); process.exit(1); }
mkdirSync('out', { recursive: true });
const file = `out/accomplice-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
const log = createWriteStream(file);
const write = (o) => log.write(JSON.stringify({ t: Date.now(), ...o }) + '\n');
const say = (text) => new Promise((r) => execFile('say', ['-r', '230', text], () => r()));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: faceMetrics, enableTelemetry: false });
let onsets = [], wasBlink = false, frames = 0, lastHint, lastFrame = 0;
sdk.on('validationStatus', (code, _ts, hint) => { if (hint !== lastHint) { console.log(`framing: ${hint}`); lastHint = hint; } });
sdk.on('error', (code, msg) => { console.error(`SDK error ${code}: ${msg}`); write({ error: code, msg }); });
sdk.on('metrics', (buf) => {
  const m = decodeMetrics(buf);
  if (Buffer.isBuffer(m)) return;
  for (const b of m.face?.blinking ?? []) {
    const t = Number(b.timestamp) / 1000; // µs epoch → ms, comparable to Date.now()
    if (t <= lastFrame) continue;
    lastFrame = t; frames++;
    if (b.detected && !wasBlink) { onsets.push(t); write({ blink: t }); }
    wasBlink = b.detected;
  }
});

const rl = createInterface({ input: process.stdin, output: process.stdout });
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);

async function main() {
  sdk.useCamera(CameraSelection.default);
  await sdk.start();
  console.log('Sit back: face and chest in view, good light. Waiting for blink data…');
  const t0 = Date.now();
  while (frames < 60) {
    if (Date.now() - t0 > 180_000) throw new Error('No blink data after 3 min (framing).');
    await wait(500);
  }
  console.log('\nMeasuring. Rule: blink ONCE, right after your number is called. Try not to blink otherwise.\n');
  const results = [];
  for (let r = 1; r <= ROUNDS; r++) {
    await rl.question(`Round ${r}/${ROUNDS}: shake the die under the cup, peek, cover it. Press Enter when ready… `);
    await say('Ready'); await wait(800);
    onsets = [];
    const calls = [];
    for (let p = 0; p < PASSES; p++) {
      for (const face of shuffle([1, 2, 3, 4, 5, 6])) {
        calls.push({ face, t: Date.now() }); write({ round: r, call: face });
        process.stdout.write(` ${face}`);
        await say(String(face));
        await wait(Math.max(0, calls.at(-1).t + SLOT_MS - Date.now()));
      }
      process.stdout.write(p < PASSES - 1 ? '  |' : '\n');
    }
    await wait(TO); // let the last reaction arrive (signal lag)
    const g = guess(calls, onsets);
    console.log(`  Locked guess: ${g.face ?? 'no idea'}   (blinks per face 1–6: ${g.score.join(' ')}, all blinks: ${onsets.length})`);
    await say(g.face ? `Your number is ${g.face}` : 'I could not tell');
    let real;
    do real = Number(await rl.question('  Lift the cup. Real number (1–6)? ')); while (!(real >= 1 && real <= 6));
    results.push({ real, ...g }); write({ round: r, real, guess: g.face, score: g.score, blinks: onsets.length });
    console.log(g.face === real ? '  ✔ right' : '  ✘ wrong');
  }
  const right = results.filter((x) => x.face === x.real).length;
  console.log(`\nRESULT: ${right}/${ROUNDS} right (luck ≈ 1–2). ${right >= 8 ? 'Build it.' : right >= 5 ? 'Tune timing and retest.' : 'Drop it.'}\nLog: ${file}`);
}

main().catch((e) => console.error(e.message)).finally(async () => {
  rl.close();
  await sdk.stopAsync().catch(() => {}); await sdk.destroy().catch(() => {});
  log.end(() => process.exit(0));
});
