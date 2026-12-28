import { calibrate, createSway, pushSample, isSteady, tremor, offset } from './sway.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const AUTO = params.get('auto');            // dev screenshots and bots: skip the consent click, shorter calibration
const REC = params.get('rec'), CAM = params.get('cam'); // demo-video recording: log events, show a webcam inset
const CALIB_MS = AUTO ? 8000 : 15000;
const SHOTS = 5;
const STAGES = [1, 0.85, 0.7];            // target size per stage; the sway stays the same, so each stage is harder
const PENALTY_MS = 10_000;                // each miss costs a penalty loop
const RELOAD_MS = 1500;                   // bolt action: one pause is worth one or two shots, not five
const STALE_MS = 1000;                    // no breathing data for this long = no shooting on a frozen reading
const BAD_FRAMING_MS = 1000;              // the SDK flags the framing (code ≠ 0) this long = pause the race
const KEEP_MS = 180_000;                  // breathing kept in memory, enough for one race (see README)
const FLINCH_WINDOW = [-200, 150];        // a blink this close to the trigger pull jerks the shot
const BULLET_MS = 900;                    // time of flight at 1,000+ yd (shortened): the steel rings a beat after the shot

// What the SDK's validation codes mean, in plain words for the framing screen.
const HINTS = {
  0: 'Looking good. Hold still.', 1: "We can't see your face yet.", 2: 'Just one person in view, please.',
  3: 'Centre yourself in the outline.', 4: 'Adjust your distance a little.', 5: 'More light on your face, please.',
  6: 'Too bright. Move away from direct light.', 7: 'Sit back so your chest shows, down to mid-torso.',
  10: 'Adjusting the camera…', 11: 'The camera is running slowly. Close other apps using it.',
  12: 'Hold still for a moment.', 13: 'A little further back.', 14: 'Come a bit closer.',
  15: 'Move down, or tilt the screen up.', 16: 'Move up, or tilt the screen down.', 17: 'Face the screen.',
};

const state = {
  screen: 'consent', running: false, trace: [], blinks: [], cal: null, sway: null,
  aim: { x: 0, y: 0 }, targets: [], shots: [], stream: null,
  stage: 0, race: [], clock: 0, misses: 0, sel: 0, best: null, focus: 0, lastFrame: 0, loop: 0,
  gen: 0, timers: new Set(), framingSince: 0, lastCode: null, badSince: 0,
};

function show(name) {
  if (name !== 'range') hush();
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== `screen-${name}`;
  document.body.classList.toggle('on-range', name === 'range');
  state.screen = name;
  if (name !== 'range') setWind(0);
  document.querySelector(`#screen-${name} h1`)?.focus(); // move focus with the screen, so it is announced
}
// Timers belong to a session; stopping the camera cancels them all.
function later(fn, ms) { const id = setTimeout(() => { state.timers.delete(id); fn(); }, ms); state.timers.add(id); }
function error(msg) { const e = $('error'); e.textContent = msg; e.hidden = !msg; }

// ---- signals from the main process ---------------------------------------------------------------
window.pause.onSignal((msg) => {
  if (msg.type === 'trace') {
    for (const s of msg.samples) {
      state.trace.push(s);
      if (state.sway) pushSample(state.sway, s);
    }
    const cut = Date.now() - KEEP_MS;
    while (state.trace.length && state.trace[0].t < cut) state.trace.shift();
    if (state.screen === 'framing' && state.running && state.lastCode === 0 &&
      state.trace.filter((x) => x.t > state.framingSince).length > 60) startCalibration();
  } else if (msg.type === 'blink') {
    if (msg.on) state.blinks.push(msg.t);
    while (state.blinks.length && state.blinks[0] < Date.now() - 60_000) state.blinks.shift(); // keep only the last minute
  } else if (msg.type === 'validation') {
    if (msg.code !== 0 && state.lastCode === 0) state.badSince = Date.now();
    state.lastCode = msg.code;
    const hint = $('hint');
    hint.textContent = HINTS[msg.code] ?? msg.hint;
    hint.classList.toggle('ok', msg.code === 0);
    document.querySelector('.guide').classList.toggle('ok', msg.code === 0);
  } else if (msg.type === 'status') {
    state.running = msg.status === 3;
    if (msg.status === 3) $('hint').textContent = 'Reading your breathing…';
  } else if (msg.type === 'error' && !/valid state/.test(msg.message ?? '')) {
    error(`Camera reading stopped: ${msg.message}`);
  }
});

// ---- consent and camera -----------------------------------------------------------------------------
async function startPreview(my) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (my !== state.gen) return stream.getTracks().forEach((t) => t.stop()); // stopped while the camera was opening
    state.stream = stream; $('preview').srcObject = stream;
  } catch { /* the preview is only a framing aid; the SDK owns the measurement */ }
}

async function startCamera() {
  const my = ++state.gen;
  $('btn-consent').disabled = true;
  const { replay } = await window.pause.mode();
  if (my !== state.gen) return;
  showFraming(replay);
  $('camera-state').hidden = false;
  $('camera-label').textContent = replay ? 'Replay (no camera)' : 'Camera on';
  try {
    await window.pause.startCamera();
  } catch (e) {
    error(`The camera could not start: ${e.message ?? e}`);
    return stopCamera();
  }
  if (my !== state.gen) window.pause.stopCamera(); // Stop was pressed while starting
}

function showFraming(replay) {
  show('framing');
  state.framingSince = Date.now();
  state.lastCode = null;
  if (!replay && !state.stream) startPreview(state.gen);
}

async function stopCamera() {
  state.gen++;
  for (const id of state.timers) clearTimeout(id);
  state.timers.clear();
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  state.inset?.getTracks().forEach((t) => t.stop()); state.inset = null; $('cam-inset').hidden = true;
  $('camera-state').hidden = true;
  state.trace = []; state.blinks = []; state.shots = []; state.race = []; state.targets = []; state.best = null; state.sway = null; state.cal = null;
  show('consent');
  $('btn-consent').disabled = false;
  await window.pause.stopCamera();
}

$('btn-consent').onclick = startCamera;
$('btn-stop').onclick = stopCamera;
$('btn-done').onclick = stopCamera;
$('btn-again').onclick = () => startRace();
window.pause.mode().then(({ replay }) => { $('replay-note').hidden = !replay; });

// ---- calibration ----------------------------------------------------------------------------------------
function startCalibration() {
  show('calibrate');
  const t0 = Date.now();
  const ring = $('ring'), label = $('ring-label'), cv = $('calib-trace');
  const tick = () => {
    if (state.screen !== 'calibrate') return;
    if (!framingOk()) { error('Calibration stopped: fix the framing, then it starts again.'); return window.pause.mode().then(({ replay }) => showFraming(replay)); }
    const p = Math.min(1, (Date.now() - t0) / CALIB_MS);
    ring.style.strokeDashoffset = String(327 * (1 - p));
    label.textContent = String(Math.ceil((CALIB_MS - (Date.now() - t0)) / 1000));
    drawTrace(cv, state.trace.filter((s) => s.t > Date.now() - 10_000), { from: Date.now() - 10_000, to: Date.now() });
    if (p < 1) return requestAnimationFrame(tick);
    try {
      state.cal = calibrate(state.trace.filter((s) => s.t >= t0));
    } catch {
      error('Not enough breathing signal yet. Check the framing hints, then hold still.');
      return window.pause.mode().then(({ replay }) => showFraming(replay));
    }
    error('');
    state.stream?.getTracks().forEach((t) => t.stop()); // calibrated: the preview is no longer needed
    state.stream = null;
    startRace();
  };
  requestAnimationFrame(tick);
}

// ---- sound: recorded effects bundled with the app (assets/sfx), played offline ------------------------------
const SFX_GAIN = { shot: 0.9, hit: 0.8, miss: 0.6, thunder: 1, bolt: 0.6 };
function sound(kind) {
  const a = new Audio(`assets/sfx/${kind}.mp3`); a.volume = SFX_GAIN[kind] ?? 1;
  a.play().catch(() => {}); // sound is a bonus: a blocked play never stops the game
}

// Wind over the range. It drops to silence as the player settles, so the pause can be heard as well as seen.
// Stage 3 swaps the wind bed for rain.
let wind;
function setWind(level) {
  const file = state.stage === STAGES.length - 1 && level ? 'rain' : 'wind';
  if (wind && (!level || !wind.src.endsWith(`${file}.mp3`))) { wind.pause(); wind = null; }
  if (!level) return;
  if (!wind) { wind = new Audio(`assets/sfx/${file}.mp3`); wind.loop = true; wind.volume = 0; wind.play().catch(() => {}); }
  wind.volume = Math.min(1, (file === 'rain' ? 0.35 : 0) + level * 0.5);
}

// The spotter: one line of text, spoken from a recorded call (assets/voice, offline). M mutes the voice.
let muted = false;
const ev = (name) => { if (AUTO || REC) console.warn(`EVENT ${name}`); }; // timestamps for the demo video's sound pass
function spot(text, mood = '', speak = true, sub = '') {
  if (speak) ev(`say ${text}`);
  const el = $('call');
  if (el.textContent !== text) el.textContent = text;
  $('call-sub').textContent = sub;
  el.className = `call ${mood}`;
  if (!speak || muted) return;
  hush();
  voice = new Audio(`assets/voice/${text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.mp3`); // slug as in tools/spotter-voice.py
  voice.play().catch(() => {});
}
let voice;
function hush() { voice?.pause(); voice = null; }

// ---- the range: a fixed 1440x900 design, scaled to the window ------------------------------------------
const cv = $('range');
const ctx = cv.getContext('2d');
const DW = 1440, DH = 900;
const SCOPE = { x: 880, y: 404, r: 235 };       // the lens, in design px
const GAP = 74, BASE_R = 17;                      // plate spacing and stage-1 plate radius inside the lens
const STAGE_INFO = [
  { yd: '1,040', mph: 4, from: 'from the left', size: '10 in' },
  { yd: '1,200', mph: 7, from: 'from the left', size: '8 in' },
  { yd: '1,400', mph: 12, from: 'storm, gusting', size: '6 in' },
];
const terrain = new Image(); terrain.src = 'assets/terrain.jpg';
const baseRadius = () => BASE_R;

function fitFrame() {
  const s = Math.min(innerWidth / DW, innerHeight / DH);
  $('frame').style.transform = `translate(${(innerWidth - DW * s) / 2}px, ${(innerHeight - DH * s) / 2}px) scale(${s})`;
  state.k = Math.min(s * devicePixelRatio, 2); // shortcut: capped at 2x backing pixels to keep 60 fps on big Retina windows
  cv.width = Math.round(DW * state.k); cv.height = Math.round(DH * state.k);
}

function layoutTargets(previous = []) {
  return Array.from({ length: SHOTS }, (_, i) => ({
    x: SCOPE.x + (i - 2) * GAP, y: SCOPE.y, r: BASE_R * STAGES[state.stage], hit: previous[i]?.hit ?? false, hitAt: previous[i]?.hitAt ?? 0,
  }));
}

async function startInset() {
  if (!CAM || state.inset) return;
  try {
    state.inset = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    $('cam-video').srcObject = state.inset; $('cam-inset').hidden = false; $('frame').classList.add('with-cam');
  } catch { /* the inset is only for the demo video */ }
}

function startRace() {
  show('range');
  startInset();
  fitFrame();
  state.sway = createSway(state.cal);
  for (const x of state.trace.slice(-60)) pushSample(state.sway, x);
  state.race = []; state.clock = 0; state.misses = 0; state.focus = 0; state.dust = [];
  state.recovery = null; state.thunderAt = 0; state.gustUntil = 0; state.recoilAt = 0;
  state.wasSteady = false; state.lastSendIt = 0;
  state.lastFrame = performance.now();
  startStage(0);
  const loop = ++state.loop; // a new race replaces any frame loop still running
  requestAnimationFrame((t) => frame(t, loop));
}

function startStage(n) {
  state.stage = n;
  state.shots = [];
  state.targets = layoutTargets();
  state.sel = 0;
  state.aim = { x: state.targets[0].x, y: state.targets[0].y };
  $('banner').hidden = true;
  const info = STAGE_INFO[n];
  $('stage-label').textContent = $('track-stage').textContent = `Stage ${n + 1} of ${STAGES.length}`;
  $('range-yd').textContent = $('profile-yd').textContent = info.yd;
  $('plate-size').textContent = `${info.size} steel`; $('wire-size').textContent = info.size;
  $('wind-mph').textContent = String(info.mph); $('wind-from').textContent = info.from;
  spot('Breathe out. Wait.', '', false, 'The scope settles when your chest goes still.');
  $('frame').classList.toggle('storm', n === STAGES.length - 1);
  if (n === STAGES.length - 1) later(thunder, 3500 + Math.random() * 2500);
  renderPlates();
}

// Stage 3 brings a storm: a thunderclap startles you, and gusts shake the scope. We time how fast you settle.
function thunder() {
  if (state.screen !== 'range' || state.shots.length >= SHOTS) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('flash').animate([{ opacity: calm ? 0.25 : 0.7 }, { opacity: 0.05 }, { opacity: calm ? 0.1 : 0.35 }, { opacity: 0 }], { duration: 900, easing: 'ease-out' });
  sound('thunder'); ev('thunder');
  state.thunderAt = Date.now(); state.gustUntil = state.thunderAt + 2600; state.recovery = null;
  later(() => { if (state.screen === 'range' && state.shots.length < SHOTS) spot('Easy. Breathe out.', '', true, 'Let your breathing settle before you fire.'); }, 1200);
}

// Aiming snaps to a plate. Picking one is easy on purpose: the skill is when to fire.
function select(i) { if (state.targets[i] && !state.targets[i].hit) { state.sel = i; renderPlates(); } }
function selectNext(dir) {
  for (let k = 1; k <= SHOTS; k++) {
    const i = (state.sel + dir * k + SHOTS * k) % SHOTS;
    if (!state.targets[i].hit) return select(i);
  }
}
const designX = (e) => { const r = cv.getBoundingClientRect(); return ((e.clientX - r.left) * DW) / r.width; };
cv.addEventListener('mousemove', (e) => {
  if (state.screen !== 'range') return;
  // left edge of the lens = plate 1, right edge = plate 5, whichever plate is centred (no feedback loop)
  const x = SCOPE.x + ((designX(e) - SCOPE.x) / (SCOPE.r * 0.9)) * 2 * GAP;
  const open = state.targets.map((t, i) => i).filter((i) => !state.targets[i].hit);
  if (open.length) select(open.reduce((m, i) => (Math.abs(state.targets[i].x - x) < Math.abs(state.targets[m].x - x) ? i : m)));
});
cv.addEventListener('mousedown', (e) => { if (e.button === 0) fire(); });
window.addEventListener('keydown', (e) => {
  if (state.screen !== 'range') return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) fire(); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); selectNext(e.key === 'ArrowLeft' ? -1 : 1); }
  else if (e.key === 'm' || e.key === 'M') { muted = !muted; if (muted) hush(); }
});
window.addEventListener('resize', () => { if (state.screen === 'range') fitFrame(); });

const framingOk = () => state.lastCode === 0 || state.lastCode === null || Date.now() - state.badSince < BAD_FRAMING_MS;
// Shooting and the clock need fresh breathing data AND framing the SDK accepts: never play on a doubtful reading.
const signalLive = () => !!state.sway?.lastT && Date.now() - state.sway.lastT < STALE_MS && framingOk();
const reloading = () => state.shots.length > 0 && Date.now() - state.shots.at(-1).t < RELOAD_MS;
const gust = (now) => Math.max(0, (state.gustUntil - now) / 2600);

// Where the crosshair sits on the plate row: breathing sway plus the storm's gusts.
function scopePoint(now) {
  const o = offset(state.sway, now, BASE_R), g = gust(now) * BASE_R * 1.6;
  return { x: state.aim.x + o.x + g * (Math.sin(now / 37) + Math.sin(now / 71)), y: state.aim.y + o.y + g * Math.cos(now / 53) };
}

function fire() {
  if (state.screen !== 'range' || state.shots.length >= SHOTS || !signalLive() || reloading()) return;
  const now = Date.now(), p = scopePoint(now);
  const shot = {
    t: now, x: p.x, y: p.y, sel: state.sel, stage: state.stage, flinch: false, hit: null,
    when: tremor(state.sway) > 0 ? 'late' : isSteady(state.sway) ? 'pause' : 'moving',
  };
  state.shots.push(shot); state.race.push(shot);
  state.recoilAt = now;
  renderPlates();
  sound('shot'); ev(`shot ${shot.when}`);
  later(() => sound('bolt'), 1300); // work the bolt after the report fades
  later(() => resolveShot(shot), BULLET_MS); // time of flight: the steel rings a beat later
}

function missCall(shot, t) {
  if (shot.flinch) return 'Miss. You blinked.';
  const dx = shot.x - t.x, dy = shot.y - t.y;
  const v = Math.abs(dy) > t.r * 0.5 ? (dy > 0 ? 'low' : 'high') : '', h = Math.abs(dx) > t.r * 0.5 ? (dx > 0 ? 'right' : 'left') : '';
  return `Miss, ${[v, h].filter(Boolean).join(' ') || 'just off'}.`;
}

function resolveShot(shot) {
  const t = state.targets[shot.sel];
  shot.flinch = state.blinks.some((b) => b - shot.t >= FLINCH_WINDOW[0] && b - shot.t <= FLINCH_WINDOW[1]);
  if (shot.flinch) { shot.x += BASE_R * 1.4; shot.y += BASE_R * 1.6; }
  shot.hit = !t.hit && Math.hypot(t.x - shot.x, t.y - shot.y) <= t.r;
  if (shot.hit) { t.hit = true; t.hitAt = Date.now(); if (state.sel === shot.sel) selectNext(1); } else {
    state.misses++;
    state.dust.push({ x: shot.x, y: shot.y + (shot.y < t.y ? -t.r * 3 : t.r * 0.6), t: Date.now() });
  }
  sound(shot.hit ? 'hit' : 'miss'); ev(shot.hit ? 'hit' : 'miss');
  spot(shot.hit ? 'Hit.' : missCall(shot, t), shot.hit ? 'go' : 'bad', true,
    shot.hit ? `Steel rings at ${STAGE_INFO[state.stage].yd} yd.` : shot.flinch ? 'Keep your eyes open through the shot.' : shot.when === 'pause' ? 'Close. Stay with the pause.' : 'You fired mid-breath. Wait for the pause.');
  renderPlates();
  if (state.shots.length === SHOTS) later(endStage, 900);
}

function endStage() {
  const missed = state.shots.filter((x) => !x.hit).length;
  const last = state.stage === STAGES.length - 1;
  $('banner').textContent = missed ? `${missed} penalty ${missed === 1 ? 'loop' : 'loops'}: +${(missed * PENALTY_MS) / 1000} seconds` : 'Clean stage, no penalty';
  $('banner').hidden = false;
  const next = STAGE_INFO[state.stage + 1];
  spot(missed ? `${missed} ${missed === 1 ? 'miss' : 'misses'}. Penalty.` : 'Clean stage.', missed ? 'bad' : 'go', true,
    next ? `Next: ${next.yd} yd, smaller plates.` : 'Last stage done.');
  later(last ? showResults : () => startStage(state.stage + 1), 2200);
}

const raceTime = () => state.clock + state.misses * PENALTY_MS;
const formatTime = (ms) => `${Math.floor(ms / 60_000)}:${((ms % 60_000) / 1000).toFixed(1).padStart(4, '0')}`;

function renderPlates() {
  $('plates').innerHTML = state.targets.map((t, i) => `<i class="${t.hit ? 'hit' : i === state.sel ? 'sel' : ''}"></i>`).join('');
  $('plate-label').textContent = `Plate ${state.sel + 1} of ${SHOTS}`;
  $('target-name').textContent = `Plate ${state.sel + 1}, steel`;
  const hits = state.targets.filter((t) => t.hit).length, stageMisses = state.shots.filter((x) => x.hit === false).length;
  $('hits').textContent = String(hits);
  $('misses').textContent = String(stageMisses);
  $('misses-pen').textContent = stageMisses ? ` +${stageMisses * PENALTY_MS / 1000} s` : '';
  const left = SHOTS - state.shots.length;
  $('plates-label').textContent = `${left} ${left === 1 ? 'round' : 'rounds'} left`;
  $('track-plates').textContent = `${hits} of ${SHOTS} plates`;
  for (let i = 0; i < STAGES.length; i++) {
    const done = i < state.stage ? 1 : i > state.stage ? 0 : state.shots.length / SHOTS;
    $(`bar${i}`).style.background = `linear-gradient(90deg, #ecebe6 ${done * 100}%, rgba(236,235,230,.2) ${done * 100}%)`;
  }
  const pen = state.misses * PENALTY_MS / 1000;
  $('penalty').textContent = pen ? `+${pen} s` : 'none';
  $('penalty').classList.toggle('bad', pen > 0);
  $('penalty-sub').textContent = state.misses ? `${state.misses} ${state.misses === 1 ? 'miss' : 'misses'}` : 'no misses';
}

// What you see through the lens: the valley magnified, a dirt berm, five steel plates on posts.
function drawWorld(c, now) {
  if (terrain.complete && terrain.naturalWidth) {
    const sx = terrain.naturalWidth * 0.54, sy = terrain.naturalHeight * 0.19, sw = terrain.naturalWidth * 0.3, sh = sw * 0.62;
    c.drawImage(terrain, sx, sy, sw, sh, SCOPE.x - 560, SCOPE.y - 347, 1120, 694);
  } else { c.fillStyle = '#2a2b27'; c.fillRect(SCOPE.x - 560, SCOPE.y - 347, 1120, 694); }
  c.fillStyle = 'rgba(14,13,10,.08)'; c.fillRect(SCOPE.x - 560, SCOPE.y - 347, 1120, 694);
  const gy = SCOPE.y + 36; // the ground line the stands stand on
  c.beginPath(); c.moveTo(SCOPE.x - 600, gy + 4);
  c.bezierCurveTo(SCOPE.x - 300, gy - 8, SCOPE.x - 100, gy + 8, SCOPE.x + 40, gy);
  c.bezierCurveTo(SCOPE.x + 250, gy - 10, SCOPE.x + 420, gy + 6, SCOPE.x + 600, gy + 2);
  c.lineTo(SCOPE.x + 600, SCOPE.y + 400); c.lineTo(SCOPE.x - 600, SCOPE.y + 400); c.closePath();
  c.fillStyle = 'rgba(10,11,10,.28)'; c.fill();
  c.strokeStyle = 'rgba(236,235,230,.28)'; c.lineWidth = 1; c.stroke();
  for (const t of state.targets) {
    c.strokeStyle = 'rgba(221,220,213,.8)'; c.lineWidth = 1.5; // T-stand: crossbar, post, foot
    c.beginPath();
    c.moveTo(t.x - 16, t.y - 28); c.lineTo(t.x + 16, t.y - 28); c.moveTo(t.x, t.y - 28); c.lineTo(t.x, gy); c.moveTo(t.x - 12, gy); c.lineTo(t.x + 12, gy);
    c.stroke();
    const since = now - t.hitAt, swing = t.hit && since < 2500 ? 0.9 * Math.exp(-since / 500) * Math.sin(since / 70) : 0;
    c.beginPath(); c.ellipse(t.x, t.y, Math.max(2, t.r * Math.cos(swing)), t.r, 0, 0, Math.PI * 2);
    c.fillStyle = t.hit ? (since < 900 ? '#ff8a3d' : '#a8602f') : '#f4f2ea'; c.fill();
  }
  state.dust = state.dust.filter((d) => now - d.t < 1200);
  for (const d of state.dust) {
    const k = (now - d.t) / 1200;
    c.beginPath(); c.arc(d.x, d.y, 5 + 26 * k, 0, Math.PI * 2);
    c.fillStyle = `rgba(176,150,112,${(0.55 * (1 - k)).toFixed(3)})`; c.fill();
  }
}

function drawScope(c, now, p, steady, shaking) {
  const { x, y, r } = SCOPE;
  // housing: drop shadow, dark ring, then a faint halo like a marker on the map
  const drop = c.createRadialGradient(x, y + 30, r, x, y + 30, r + 110);
  drop.addColorStop(0, 'rgba(0,0,0,.6)'); drop.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = drop; c.fillRect(x - r - 110, y - r - 80, (r + 110) * 2, (r + 110) * 2 + 30);
  c.beginPath(); c.arc(x, y, r + 17, 0, Math.PI * 2); c.fillStyle = '#0e0f0e'; c.fill();
  c.beginPath(); c.arc(x, y, r + 27, 0, Math.PI * 2); c.arc(x, y, r + 18, 0, Math.PI * 2, true); c.fillStyle = 'rgba(236,235,230,.05)'; c.fill('evenodd');
  c.lineWidth = 1;
  c.beginPath(); c.arc(x, y, r + 17.5, 0, Math.PI * 2); c.strokeStyle = 'rgba(255,255,255,.16)'; c.stroke();
  c.beginPath(); c.arc(x, y, r + 27.5, 0, Math.PI * 2); c.strokeStyle = 'rgba(255,255,255,.08)'; c.stroke();

  c.save();
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.clip();
  const rec = Math.exp(-(now - state.recoilAt) / 140);
  const blur = (1 - state.focus) * 5;
  c.save();
  c.translate(x - p.x, y - p.y - rec * 48);
  c.filter = blur > 0.5 ? `blur(${(blur * state.k).toFixed(1)}px)` : 'none'; // filter works in canvas pixels, not design px
  drawWorld(c, now);
  c.restore();
  // scope shadow: off-centre eye while breathing, a dark crescent creeps in; gone in the pause
  const o = offset(state.sway, now, BASE_R), un = 1 - state.focus;
  const sx = x - o.x * 2.4 * un, sy = y - o.y * 2.4 * un;
  const sh = c.createRadialGradient(sx, sy, r * (0.95 - 0.35 * un), sx, sy, r * 1.25);
  sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.95)');
  c.fillStyle = sh; c.fillRect(x - r, y - r, r * 2, r * 2);
  const vg = c.createRadialGradient(x, y, r * 0.6, x, y, r);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.45)');
  c.fillStyle = vg; c.fillRect(x - r, y - r, r * 2, r * 2);
  // reticle: thin cross with a gap, mil hashes, lit centre dot
  c.strokeStyle = 'rgba(244,242,234,.85)'; c.lineWidth = 1;
  c.beginPath();
  c.moveTo(x - r, y); c.lineTo(x - 16, y); c.moveTo(x + 16, y); c.lineTo(x + r, y);
  c.moveTo(x, y - r); c.lineTo(x, y - 16); c.moveTo(x, y + 16); c.lineTo(x, y + r);
  for (let m = 25; m <= 125; m += 25) {
    c.moveTo(x - m, y - 4.5); c.lineTo(x - m, y + 4.5); c.moveTo(x + m, y - 4.5); c.lineTo(x + m, y + 4.5);
    c.moveTo(x - 4.5, y + m); c.lineTo(x + 4.5, y + m); c.moveTo(x - 4.5, y - m); c.lineTo(x + 4.5, y - m);
  }
  c.stroke();
  c.lineWidth = 3.5; c.strokeStyle = 'rgba(244,242,234,.9)'; // heavy outer posts
  c.beginPath(); c.moveTo(x - r, y); c.lineTo(x - 139, y); c.moveTo(x + 139, y); c.lineTo(x + r, y); c.moveTo(x, y + 139); c.lineTo(x, y + r); c.stroke();
  c.beginPath(); c.arc(x, y, r - 9, Math.PI * 1.14, Math.PI * 1.14 + 0.66); c.lineWidth = 2; c.strokeStyle = 'rgba(244,242,234,.14)'; c.stroke(); // glare
  c.beginPath(); c.arc(x, y, steady ? 3.5 : 2.5, 0, Math.PI * 2);
  c.fillStyle = shaking ? '#ff5a4a' : steady ? '#ff8a3d' : 'rgba(244,242,234,.85)'; c.fill();
  c.restore();
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.strokeStyle = 'rgba(255,255,255,.3)'; c.lineWidth = 1; c.stroke();
}

// Stage 3 rain: thin streaks over everything, slanting with the wind (stops under reduced motion)
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
function drawRain(c, now) {
  if (calmMotion.matches) return;
  c.strokeStyle = 'rgba(220,228,236,.22)'; c.lineWidth = 1;
  c.beginPath();
  for (let i = 0; i < 140; i++) {
    const x = ((i * 137.5 + now * 0.35) % (DW + 200)) - 100, y = ((i * 89.3 + now * (1.1 + (i % 5) * 0.08)) % (DH + 60)) - 30;
    c.moveTo(x, y); c.lineTo(x - 7, y + 22);
  }
  c.stroke();
}

function frame(t, loop) {
  if (state.screen !== 'range' || loop !== state.loop) return;
  const dt = Math.min(100, Math.max(0, t - state.lastFrame)); state.lastFrame = t;
  const now = Date.now();
  const live = signalLive(), shaking = tremor(state.sway) > 0, steady = live && !shaking && isSteady(state.sway) && gust(now) < 0.2;
  if (live && state.shots.length < SHOTS) state.clock += dt; // a lost signal stops the clock too
  const ease = (ms) => 1 - Math.exp(-dt / ms);
  state.focus += ((steady ? 1 : 0) - state.focus) * ease(140);
  const target = state.targets[state.sel];
  state.aim.x += (target.x - state.aim.x) * ease(60);
  state.aim.y += (target.y - state.aim.y) * ease(60);
  setWind(Math.max(1 - state.focus, gust(now)));

  // the storm: how long after the thunder until you are settled again
  if (state.thunderAt && state.recovery === null && now - state.thunderAt > 300 && state.sway.steadyMs >= 400) {
    state.recovery = Math.max(0, now - 400 - state.thunderAt);
  }

  ctx.setTransform(state.k, 0, 0, state.k, 0, 0);
  ctx.clearRect(0, 0, DW, DH);
  drawScope(ctx, now, scopePoint(now), steady, shaking);
  if (state.stage === STAGES.length - 1) drawRain(ctx, now);
  drawTrace($('mini-trace'), state.trace.filter((x) => x.t > now - 20_000), { from: now - 20_000, to: now, shots: state.race.filter((x) => x.t > now - 20_000), nowColor: steady ? '#ff8a3d' : '#f4f2ea' });

  // spotter: "Send it." when you settle, at most every few seconds
  const canShoot = state.shots.length < SHOTS && !reloading();
  if (steady && !state.wasSteady && canShoot && now - state.lastSendIt > 4000) { spot('Send it.', 'go', true, 'Natural pause. The scope is still.'); state.lastSendIt = now; }
  else if (!steady && state.wasSteady && canShoot) spot(shaking ? 'Too long. Breathe.' : 'Breathe out. Wait.', shaking ? 'bad' : '', false, shaking ? 'Holding too long makes the rifle shake.' : 'The scope settles when your chest goes still.');
  state.wasSteady = steady;

  const total = raceTime();
  $('clock').textContent = formatTime(total).slice(0, -2);
  $('clock-tenths').textContent = formatTime(total).slice(-2);
  const sv = Math.max(0, 1 - state.sway.norm / 1.5) * 100;
  $('steady-num').textContent = String(Math.floor(sv)); $('steady-dec').textContent = `.${Math.floor((sv % 1) * 10)}`;
  const lens = steady ? 'Sharp and still' : shaking ? 'Shaking. Breathe.' : gust(now) > 0.2 ? 'Gust' : 'Swaying with your breath';
  if ($('lens-label').textContent !== lens) { $('lens-label').textContent = lens; $('lens-dot').className = steady ? 'go' : ''; }
  const label = state.shots.length >= SHOTS ? 'Stage done' : !live ? `Paused: ${framingOk() ? 'face the camera, hold still' : (HINTS[state.lastCode] ?? 'check your framing').replace(/\.$/, '')}` : shaking ? 'Holding too long: breathe' : gust(now) > 0.2 ? 'Gust. Ride it out.' : steady ? (reloading() ? 'Still. Reloading.' : 'Still. Fire now.') : 'Breathing. Wait for the pause.';
  const el = $('steady-label');
  if (el.textContent !== label) el.textContent = label;
  el.className = `state ${shaking || !live ? 'bad' : steady ? 'go' : ''}`;
  requestAnimationFrame((next) => frame(next, loop));
}

// ---- results ------------------------------------------------------------------------------------------
const WHEN = { pause: 'in the pause', moving: 'mid-breath', late: 'after holding too long' };

function showResults() {
  if (state.screen !== 'range') return;
  show('results');
  const total = raceTime(), shots = state.race, hits = shots.filter((x) => x.hit).length;
  const record = state.best !== null && total < state.best;
  $('result-title').textContent = formatTime(total);
  $('result-sub').textContent = `${hits} of ${shots.length} plates, ${state.misses * PENALTY_MS / 1000} seconds of penalties.` +
    (state.best === null ? '' : record ? ` Your best this session, ${formatTime(state.best - total)} faster.` : ` Your best this session is ${formatTime(state.best)}.`);
  state.best = state.best === null ? total : Math.min(state.best, total);
  const from = Math.max(shots[0].t - 5000, state.trace[0]?.t ?? 0), to = shots.at(-1).t + 2000;
  drawTrace($('result-trace'), state.trace.filter((x) => x.t >= from && x.t <= to), { from, to, shots: shots.filter((x) => x.t >= from) });
  const rows = Object.entries(WHEN).map(([k, text]) => {
    const fired = shots.filter((x) => x.when === k);
    return fired.length ? `<li>Fired ${text}: <b>${fired.filter((x) => x.hit).length} of ${fired.length} hit</b></li>` : '';
  });
  const flinches = shots.filter((x) => x.flinch).length;
  if (flinches) rows.push(`<li>Blinked on the trigger: <b>${flinches}</b></li>`);
  if (state.recovery !== null) rows.push(`<li>Settled after the thunder in <b>${(state.recovery / 1000).toFixed(1)} s</b>${state.recovery < 300 ? ': you didn\'t flinch' : ''}</li>`);
  $('result-list').innerHTML = rows.join('');
  if (AUTO || REC) console.warn(`RESULT ${JSON.stringify({ time: formatTime(total), clock: Math.round(state.clock / 1000), hits, misses: state.misses, recovery: state.recovery, when: shots.map((x) => x.when[0] + (x.flinch ? 'f' : '') + (x.hit ? '+' : '-')).join(' ') })}`);
}

// ---- breathing wave drawing --------------------------------------------------------------------------
function drawTrace(canvas, samples, { from, to, shots = [], nowColor }) {
  const c = canvas.getContext('2d'), W = canvas.width, H = canvas.height, d = W / canvas.clientWidth || 1;
  c.clearRect(0, 0, W, H);
  c.setLineDash([3 * d, 4 * d]); c.strokeStyle = 'rgba(236,235,230,.25)'; c.lineWidth = d;
  c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.stroke(); c.setLineDash([]);
  if (samples.length < 2) return;
  const vs = samples.map((s) => s.v);
  const lo = Math.min(...vs), hi = Math.max(...vs), span = Math.max(hi - lo, 1e-3);
  const X = (t) => ((t - from) / (to - from)) * (W - (nowColor ? 10 * d : 0));
  const Y = (v) => H - 14 * d - ((v - lo) / span) * (H - 34 * d);
  c.beginPath();
  samples.forEach((s, i) => (i ? c.lineTo(X(s.t), Y(s.v)) : c.moveTo(X(s.t), Y(s.v))));
  c.lineWidth = 1.6 * d; c.strokeStyle = '#ecebe6'; c.stroke();
  if (nowColor) {
    const s = samples.at(-1);
    c.fillStyle = nowColor; c.globalAlpha = 0.2; c.beginPath(); c.arc(X(s.t), Y(s.v), 7 * d, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1; c.beginPath(); c.arc(X(s.t), Y(s.v), 3 * d, 0, Math.PI * 2); c.fill();
  }
  for (const s of shots) {
    const x = X(s.t), col = s.hit === null ? '#a3a29b' : s.hit ? '#ff8a3d' : '#ff5a4a';
    c.strokeStyle = col; c.globalAlpha = 0.35; c.lineWidth = d;
    c.beginPath(); c.moveTo(x, 14 * d); c.lineTo(x, H); c.stroke(); c.globalAlpha = 1;
    c.lineWidth = 1.8 * d; c.beginPath(); c.moveTo(x - 5 * d, 2 * d); c.lineTo(x, 10 * d); c.lineTo(x + 5 * d, 2 * d); c.stroke();
  }
}

// ---- dev screenshot mode ------------------------------------------------------------------------------
// auto=pause fires only when steady, auto=random every 1.6 s: comparing them shows whether breath matters.
if (AUTO) {
  startCamera();
  let next = 0;
  setInterval(() => {
    if (state.screen !== 'range') return;
    if (AUTO === 'random') { if (Date.now() > next) { fire(); next = Date.now() + 1600; } }
    else if (AUTO === 'pause' && isSteady(state.sway) && tremor(state.sway) === 0 && gust(Date.now()) < 0.2) fire();
    else if (AUTO === 'show') { // for the video: one shot mid-breath first (a miss to show), then only in the pause
      if (!state.race.length && !isSteady(state.sway) && state.sway.norm > 1.2 && state.clock > 2500) fire();
      else if (state.race.length && isSteady(state.sway) && tremor(state.sway) === 0 && gust(Date.now()) < 0.2 && state.sway.steadyMs > 500) fire();
    }
  }, 50);
}
