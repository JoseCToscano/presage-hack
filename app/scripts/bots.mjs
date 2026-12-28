// Reproduces the bot table: two bots race on the same recorded breathing (demo/breathing-sample.jsonl), no camera.
// "pause" fires only when the scope is steady; "random" fires every 1.6 s whatever you breathe. Usage: npm run bots
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';

const dir = mkdtempSync(join(tmpdir(), 'long-quiet-bots-'));
const race = (bot) => new Promise((done) => {
  const env = { ...process.env, REPLAY: 'demo/breathing-sample.jsonl', SHOT: join(dir, `${bot}.png`), SHOT_SCREEN: bot, SHOT_AFTER: '170000' };
  const p = spawn(electron, ['.'], { env, cwd: new URL('..', import.meta.url).pathname });
  let result = null;
  const read = (d) => { const m = String(d).match(/RESULT (\{.*\})/); if (m) result = JSON.parse(m[1]); };
  p.stdout.on('data', read); p.stderr.on('data', read);
  p.on('close', () => done({ bot, ...result }));
});
console.log('Racing two bots on the same recorded breathing (about 3 minutes)…');
for (const r of await Promise.all([race('pause'), race('random')])) {
  if (!r.time) { console.log(`${r.bot}: did not finish`); process.exitCode = 1; continue; }
  console.log(`${r.bot === 'pause' ? 'Fires only in the pause' : 'Fires every 1.6 s     '}  ${r.time}  ${r.hits} of 15 plates`);
}
