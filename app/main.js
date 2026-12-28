// Electron main process: runs the SmartSpectra SDK on the native camera (or replays a recorded session)
// and forwards a small set of signals to the renderer. The camera starts only after the player opts in.
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, session } = require('electron');

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* no .env: key may come from the shell */ }

const REPLAY = process.env.REPLAY;          // path to a recorded session (.jsonl), e.g. demo/breathing-sample.jsonl
const SHOT = process.env.SHOT;              // write a screenshot here, then quit (dev/CI)
const SHOT_AFTER = Number(process.env.SHOT_AFTER ?? 8000);
// Dev only, for the demo video: RECORD=dir saves every painted frame as JPEG plus game events with timestamps.
const RECORD = process.env.RECORD, RECORD_SECS = Number(process.env.RECORD_SECS ?? 90);
const WIDE = !!(RECORD || process.env.SHOT_WIDE); // 16:9 window for video captures
let win, sdk, replayTimer, lastBlink, stopping = null, quitting = false;

const send = (msg) => { if (win && !win.isDestroyed()) win.webContents.send('signal', msg); };

function startSdk() {
  const { SmartSpectraSDK, CameraSelection, decodeMetrics, breathingMetrics, faceMetrics } = require('@smartspectra/node-sdk');
  if (!process.env.SMARTSPECTRA_API_KEY) return send({ type: 'error', message: 'Missing SMARTSPECTRA_API_KEY (see README).' });
  const s = new SmartSpectraSDK({
    apiKey: process.env.SMARTSPECTRA_API_KEY,
    requestedMetrics: [...breathingMetrics, ...faceMetrics],
    enableTelemetry: false, // see the Consent and Data Handling section in the README
  });
  sdk = s;
  sdk.on('validationStatus', (code, _ts, hint) => send({ type: 'validation', code, hint }));
  sdk.on('processingStatus', (status) => send({ type: 'status', status }));
  sdk.on('error', (code, message, retryable) => send({ type: 'error', code, message, retryable }));
  sdk.on('metrics', (buf) => {
    const m = decodeMetrics(buf);
    if (Buffer.isBuffer(m)) return;
    const trace = (m.breathing?.upperTrace ?? []).map((s) => ({ t: Number(s.timestamp) / 1000, v: s.value }));
    if (trace.length) send({ type: 'trace', samples: trace });
    for (const blink of m.face?.blinking ?? []) { // every sample: a short blink can start and end inside one buffer
      if (blink.detected === lastBlink) continue;
      lastBlink = blink.detected;
      send({ type: 'blink', on: !!blink.detected, t: Number(blink.timestamp) / 1000 });
    }
  });
  try {
    sdk.useCamera(CameraSelection.default);
    sdk.start();
  } catch (e) {
    send({ type: 'error', message: e.message ?? String(e) });
    stopAll();
  }
}

function startReplay(file) {
  const all = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const rows = all.slice(Math.max(0, all.findIndex((r) => r.v !== undefined))); // skip the framing phase of the recording
  const t0 = rows[0].t, wall0 = Date.now();
  let i = 0;
  send({ type: 'status', status: 3 });
  send({ type: 'validation', code: 0, hint: 'Replaying a recorded session (no camera).' });
  replayTimer = setInterval(() => {
    const now = Date.now() - wall0;
    const batch = [];
    while (i < rows.length && rows[i].t - t0 <= now) {
      const r = rows[i++];
      if (r.v !== undefined) batch.push({ t: wall0 + (r.t - t0), v: r.v });
      if (r.blink !== undefined && r.blink !== lastBlink) { lastBlink = r.blink; send({ type: 'blink', on: r.blink, t: wall0 + (r.t - t0) }); }
    }
    if (batch.length) send({ type: 'trace', samples: batch });
    if (i >= rows.length) { // loop the recording: shift it so it restarts now
      const shift = now + 1 - (rows[0].t - t0);
      rows.forEach((r) => { r.t += shift; });
      i = 0;
    }
  }, 33);
}

function stopAll() {
  clearInterval(replayTimer); replayTimer = null;
  lastBlink = undefined;
  if (sdk) {
    const s = sdk; sdk = null;
    // The SDK can raise "not in a valid state" on stop; harmless here. A new session waits for this to finish.
    stopping = (async () => {
      await s.stopAsync().catch(() => {});
      await s.destroy().catch(() => {});
    })().finally(() => { stopping = null; });
  }
  send({ type: 'status', status: 1 });
  return stopping ?? Promise.resolve();
}

ipcMain.handle('camera:start', async () => {
  if (stopping) await stopping;
  if (sdk || replayTimer) return;
  REPLAY ? startReplay(REPLAY) : startSdk();
});
ipcMain.handle('camera:stop', () => stopAll());
ipcMain.handle('app:mode', () => ({ replay: !!REPLAY }));

app.whenReady().then(() => {
  // The renderer shows a mirror preview during framing: allow video only, only for our own page.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const types = details?.mediaTypes ?? [];
    cb(permission === 'media' && types.length === 1 && types[0] === 'video' && (details?.requestingUrl ?? '').startsWith('file://'));
  });
  win = new BrowserWindow({
    width: WIDE ? 1600 : 1280, height: WIDE ? 900 : 800, useContentSize: WIDE, backgroundColor: '#0c0d0c', title: 'Long Quiet',
    show: !SHOT,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !RECORD },
  });
  let rec0 = 0, frames = 0;
  win.webContents.on('console-message', (e) => {
    if (RECORD && rec0 && e.message.startsWith('EVENT ')) fs.appendFileSync(path.join(RECORD, 'events.jsonl'), JSON.stringify({ ms: Date.now() - rec0, ev: e.message.slice(6) }) + '\n');
    if (e.level === 'error' || e.level === 'warning') console.error(`[page ${e.level}] ${e.message}`);
  });
  if (RECORD) {
    fs.mkdirSync(RECORD, { recursive: true });
    win.webContents.once('did-finish-load', () => {
      rec0 = Date.now();
      const times = [];
      app.once('before-quit', () => fs.writeFileSync(path.join(RECORD, 'times.json'), JSON.stringify(times))); // closed early: keep the timing
      win.webContents.beginFrameSubscription(false, (image) => {
        frames++; times.push(Date.now() - rec0);
        fs.writeFileSync(path.join(RECORD, `f${String(frames).padStart(6, '0')}.jpg`), image.toJPEG(90));
      });
      setTimeout(async () => {
        win.webContents.endFrameSubscription();
        fs.writeFileSync(path.join(RECORD, 'times.json'), JSON.stringify(times));
        console.log(`recorded ${frames} frames`);
        await stopAll(); app.quit();
      }, RECORD_SECS * 1000);
    });
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { ...(SHOT ? { auto: process.env.SHOT_SCREEN ?? 'range' } : {}), ...(RECORD ? { rec: '1' } : {}), ...(process.env.REC_CAM ? { cam: '1' } : {}) } });
  if (SHOT) {
    setTimeout(async () => {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(SHOT, img.toPNG());
      await stopAll(); app.quit();
    }, SHOT_AFTER);
  }
});

app.on('window-all-closed', () => app.quit());
// Cmd+Q skips window-all-closed: shut the SDK down cleanly before the process exits.
app.on('before-quit', async (e) => {
  if (quitting) return;
  e.preventDefault(); quitting = true;
  await stopAll();
  app.quit();
});
