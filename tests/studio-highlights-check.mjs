// Used by tests/run.mjs (highlights): starts the studio in REELKIT_HOME, shows the highlights the CLI made, then drops
// the recording in as an upload, waits for the scan, makes a moment into a reel, and prints a JSON report.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const src = process.argv[2], home = process.env.REELKIT_HOME;
const child = spawn(process.execPath, ['scripts/studio.mjs', '--no-open', '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, REELKIT_NO_AGENT: '1' } });
const url = await new Promise((res, rej) => {
  let out = ''; const t = setTimeout(() => rej(new Error('studio did not start: ' + out)), 20000);
  child.stdout.on('data', d => { out += d; const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/); if (m) { clearTimeout(t); res(`http://127.0.0.1:${m[1]}`); } });
  child.stderr.on('data', d => { out += d; });
});
const H = { 'X-Reelkit': '1' };
const done = async (id, limit = 300e3) => { const t0 = Date.now(); for (;;) { const j = await fetch(`${url}/api/jobs/${id}`).then(x => x.json()); if (!j.running) return j;
  if (Date.now() - t0 > limit) { await fetch(`${url}/api/jobs/${id}/stop`, { method: 'POST', headers: H }); throw new Error(`job ${j.label} still running after ${limit / 1000} s: ${j.lines.slice(-5).join(' | ')}`); }
  await new Promise(r => setTimeout(r, 500)); } };
const upload = () => fetch(`${url}/api/highlights?name=recording.mp4&count=2&min=4&max=12&language=en`, { method: 'POST', headers: H, body: fs.readFileSync(src) }).then(x => x.json());
const r = {};
try {
  const st = await fetch(url + '/api/state').then(x => x.json());
  r.listed = st.highlights.some(h => h.name === 'recording');
  const h0 = await fetch(url + '/api/highlights/recording').then(x => x.json());
  r.frame = (await fetch(url + h0.moments[0].frame)).status;
  r.sourceOutside = h0.source;   // the CLI scanned a file outside the home folder: nothing to play
  const up = await upload(); r.name = up.name;
  const job = await done(up.job); r.scanCode = job.code; if (job.code !== 0) r.scanLog = job.lines.slice(-8);
  const h = await fetch(`${url}/api/highlights/${up.name}`).then(x => x.json());
  r.moments = h.moments?.length;
  r.source = h.source ? (await fetch(url + h.source, { headers: { Range: 'bytes=0-99' } })).status : null;
  const again = await upload(); r.again = again.name;
  r.resumed = (await done(again.job)).lines.some(l => /already heard/.test(l));
  const mk = await fetch(`${url}/api/highlights/${up.name}/make`, { method: 'POST', headers: H, body: JSON.stringify({ moments: [1] }) }).then(x => x.json());
  const mj = await done(mk.job); r.makeCode = mj.code; if (mj.code !== 0) r.makeLog = mj.lines.slice(-8);
  r.made = fs.existsSync(path.join(home, 'reels', `${up.name}-1`, 'script.json'));
  r.twice = (await fetch(`${url}/api/highlights/${up.name}/make`, { method: 'POST', headers: H, body: JSON.stringify({ moments: [1] }) })).status;
} catch (e) { r.error = e.message; } finally { child.kill(); }
console.log(JSON.stringify(r));
