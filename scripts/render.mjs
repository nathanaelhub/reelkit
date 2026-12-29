#!/usr/bin/env node
// Render a reel to MP4: seek each frame in headless Chromium, screenshot, pipe into ffmpeg, mux voiceover (+ optional music).
//   npm run render -- <reel> [--draft] [--from 3 --to 9] [--fps 30] [--workers 4]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { parseArgs, reelDir, openReel, ffmpegPath, OUT, ROOT, readJSON, run, die, checkStyle, TOOL_TIMEOUT, AAC } from './lib.mjs';
import { renderScore, scoreIsStale } from './score.mjs';
import { ensureUpscaled } from './upscale.mjs';
import { ensureDepthMaps } from './depth.mjs';
import { ensureCutouts } from './cutout.mjs';
import { ensureFaceTracks } from './faces.mjs';
import { ensureTalkClips } from './footage.mjs';
import { glTransition } from './transitions.mjs';

const args = parseArgs();
const dir = reelDir(args._[0]);
const tl = readJSON(path.join(dir, 'timeline.json'));
// --style <pack> renders the same reel in another style pack, to out/<reel>.<pack>.mp4
const style = checkStyle(args.style || null);
checkStyle(tl.style);
const name = path.basename(dir) + (style ? `.${style}` : '');
// mix settings are read live from script.json, so changing them doesn't need a re-voice
const mix = fs.existsSync(path.join(dir, 'script.json')) ? readJSON(path.join(dir, 'script.json')) : {};
const draft = !!args.draft;
const fps = +(args.fps || (draft ? 15 : tl.fps || 30));
const scale = draft ? 0.5 : 1;
const from = args.from ? +args.from : 0;
const to = args.to ? Math.min(+args.to, tl.duration) : tl.duration;
const total = Math.max(1, Math.round((to - from) * fps));
const workers = Math.max(1, Math.min(+(args.workers || Math.min(4, Math.max(1, os.cpus().length - 1))), Math.ceil(total / 30)));
const ff = ffmpegPath(); if (!ff) die('ffmpeg not found. Run: npm run doctor -- --fix');

fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-'));
const outFile = path.resolve(args.out || path.join(OUT, `${name}${draft ? '.draft' : ''}.mp4`));

// Watchdog: a render that stops making frames fails loudly, naming the frame and the step it was stuck on, instead of
// hanging until someone kills it (a killed render's Chromium and FFmpeg can keep the caller waiting forever).
const STALL = +(process.env.REELKIT_STALL_SECONDS || 120) * 1000;
const where = []; // per worker: { f, step, at }
const mark = (k, f, step) => { where[k] = { f, step, at: Date.now() }; };
const browsers = new Set(); // close functions of the open reels, so a stalled render doesn't leave Chromium behind
const watchdog = setInterval(async () => {
  const stuck = where.map((w, k) => ({ ...w, k })).filter(w => w.step !== 'done' && Date.now() - w.at > STALL);
  if (!stuck.length) return;
  console.error(`\n✗ render stalled: ${stuck.map(w => `worker ${w.k} at frame ${w.f} (${(from + w.f / fps).toFixed(2)} s), step "${w.step}"`).join('; ')}, nothing for ${STALL / 1000} s`);
  clearInterval(watchdog);
  await Promise.race([Promise.all([...browsers].map(c => c().catch(() => {}))), new Promise(r => setTimeout(r, 3000))]);
  process.exit(3);
}, Math.max(50, Math.min(5000, STALL / 2)));
watchdog.unref();

async function renderChunk(k, f0, f1) {
  mark(k, f0, 'open the reel');
  const seg = path.join(tmp, `seg${k}.mp4`);
  const { page, close, errors, server, browser } = await openReel(dir, { scale, style });
  browsers.add(close);
  const enc = spawn(ff, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    // screenshots are full-range JPEG; convert to limited-range bt709 yuv420p, the standard for social video
    '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-c:v', 'libx264', '-preset', draft ? 'ultrafast' : 'veryfast', '-crf', draft ? '28' : '18', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-r', String(fps), seg], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => enc.on('close', c => (c === 0 ? res() : rej(new Error('ffmpeg exited ' + c)))));
  mark(k, f0, 'set up');
  const stage = await page.$('#stage');
  // gl: transitions: capture both scenes and the overlay separately, blend them in a WebGL compositor page
  const windows = (await page.evaluate(() => window.__reel.glWindows())).map(w => ({ ...w, gl: glTransition(w.name) }));
  let comp = null;
  if (windows.length) {
    comp = await browser.newPage();
    await comp.goto(server.url('engine/gl-composite.html'));
    await comp.waitForFunction(() => window.compositorReady);
  }
  const png = async () => 'data:image/png;base64,' + (await stage.screenshot({ type: 'png', omitBackground: true })).toString('base64');
  for (let f = f0; f < f1; f++) {
    const t = from + f / fps;
    mark(k, f, 'seek and settle');
    await page.evaluate(async t => { window.__reel.seek(t); await window.__reel.settle(); }, t);
    mark(k, f, 'screenshot');
    const w = windows.find(w => t >= w.start && t < w.start + w.dur);
    let buf;
    if (w) {
      const p = (t - w.start) / w.dur, eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      const shot = async (mode, id) => { await page.evaluate(([m, i]) => window.__reel.layer(m, i), [mode, id]); await page.evaluate(() => window.__reel.settle()); return png(); };
      const A = await shot('scene', w.from), B = await shot('scene', w.to), O = await shot('overlay');
      await page.evaluate(() => window.__reel.layer(null));
      const url = await comp.evaluate(a => window.composite(a), { name: w.gl.name, glsl: w.gl.glsl, types: w.gl.paramsTypes || {}, params: { ...w.gl.defaultParams, ...w.params }, from: A, to: B, overlay: O, progress: eased });
      buf = Buffer.from(url.split(',')[1], 'base64');
    } else buf = await stage.screenshot({ type: 'jpeg', quality: draft ? 80 : 94 });
    mark(k, f, 'encode');
    if (!enc.stdin.write(buf)) await new Promise(r => enc.stdin.once('drain', r));
    progress[k] = f - f0 + 1;
  }
  mark(k, f1, 'finish the segment');
  enc.stdin.end();
  await done; await close(); browsers.delete(close);
  mark(k, f1, 'done');
  if (errors.length) console.warn(`\n⚠ page errors in worker ${k}:\n  ${[...new Set(errors)].join('\n  ')}`);
  return seg;
}

const progress = new Array(workers).fill(0);
const started = Date.now();
const timer = setInterval(() => {
  const n = progress.reduce((a, b) => a + b, 0);
  const el = (Date.now() - started) / 1000;
  const pct = Math.round(100 * n / total);
  if (process.stdout.isTTY) process.stdout.write(`\r  rendering ${name}: ${n}/${total} frames (${pct}%)  ${el.toFixed(0)}s   `);
  else if (pct >= (timer.lastPct ?? -10) + 10) { timer.lastPct = pct - (pct % 10); console.log(`  ${pct}% (${n}/${total} frames, ${el.toFixed(0)}s)`); }
}, 500);

const W = tl.width || 1080, H = tl.height || 1920;
console.log(`\n▸ ${name}: ${(to - from).toFixed(2)}s @ ${fps}fps, ${draft ? `${W / 2}x${H / 2} draft` : `${W}x${H}`}, ${workers} worker${workers > 1 ? 's' : ''}`);
await ensureUpscaled(dir);
await ensureDepthMaps(dir);
await ensureCutouts(dir);
await ensureTalkClips(dir);
await ensureFaceTracks(dir);
const per = Math.ceil(total / workers);
let segs;
try {
  segs = await Promise.all([...Array(workers)].map((_, k) => renderChunk(k, k * per, Math.min(total, (k + 1) * per))));
} catch (e) { clearInterval(timer); die(e.message); }
clearInterval(timer);
process.stdout.write(`\r  rendered ${total} frames in ${((Date.now() - started) / 1000).toFixed(1)}s                     \n`);

// concat + audio
const list = path.join(tmp, 'list.txt');
fs.writeFileSync(list, segs.map(s => `file '${s.replace(/'/g, "'\\''")}'`).join('\n'));
const audio = tl.audio ? path.join(dir, tl.audio) : null;
const music = ['music.mp3', 'music.m4a', 'music.wav'].map(f => path.join(dir, f)).find(f => fs.existsSync(f))
  || (tl.music ? path.resolve(dir, tl.music) : null);
// score.js (music + sound effects in code) renders to score.wav; refresh it when the script or timeline changed
if (scoreIsStale(dir)) { console.log('  scoring score.js'); await renderScore(dir, { quiet: true }); }
const score = fs.existsSync(path.join(dir, 'score.js')) && fs.existsSync(path.join(dir, 'score.wav')) ? path.join(dir, 'score.wav') : null;
console.log('  mixing the sound');
const len = to - from, fadeOut = `afade=t=out:st=${Math.max(0, len - 1.5)}:d=1.5`;
const ain = []; let n = 0; const inputs = {};
if (audio && fs.existsSync(audio)) { ain.push('-ss', String(from), '-t', String(len), '-i', audio); inputs.voice = n++; }
if (music && fs.existsSync(music)) { ain.push('-stream_loop', '-1', '-t', String(len), '-i', music); inputs.music = n++; }
if (score) { ain.push('-ss', String(from), '-t', String(len), '-i', score); inputs.score = n++; }
// the voice a second time, as the compressor's key: an asplit of one input could deadlock FFmpeg on macOS
if (inputs.voice !== undefined && mix.duck !== false && (inputs.music !== undefined || inputs.score !== undefined)) { ain.push('-ss', String(from), '-t', String(len), '-i', audio); inputs.key = n++; }
// Background layers (music file, score) are summed, then ducked under the voice with a sidechain compressor:
// the bed dips while someone is talking and comes back up in the gaps.
const bg = [];
if (inputs.music !== undefined) bg.push(`[${inputs.music}:a]aformat=channel_layouts=stereo,volume=${mix.musicVolume ?? tl.musicVolume ?? 0.12}[mu]`);
if (inputs.score !== undefined) bg.push(`[${inputs.score}:a]aformat=channel_layouts=stereo,volume=${mix.scoreVolume ?? 1}[sc]`);
const bgLabels = [inputs.music !== undefined && '[mu]', inputs.score !== undefined && '[sc]'].filter(Boolean);
let filter = null;
if (bgLabels.length) {
  const sum = bgLabels.length > 1 ? `${bgLabels.join('')}amix=inputs=${bgLabels.length}:duration=longest:normalize=0[bg0]` : `${bgLabels[0]}anull[bg0]`;
  if (inputs.voice !== undefined) {
    const voiceChain = mix.duck === false
      ? [`[${inputs.voice}:a]aformat=channel_layouts=stereo[v]`, `[bg0]anull[bg]`]
      : [`[${inputs.voice}:a]aformat=channel_layouts=stereo[v]`, `[${inputs.key}:a]aformat=channel_layouts=stereo[vsc]`, `[bg0][vsc]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=350:makeup=1[bg]`];
    filter = [...bg, sum, ...voiceChain, `[bg]${fadeOut}[bgf]`, `[v][bgf]amix=inputs=2:duration=first:normalize=0[a]`].join(';');
  } else filter = [...bg, sum, `[bg0]${fadeOut}[a]`].join(';');
}
// The sound is mixed on its own first, then joined to the video. (Mixing in the same FFmpeg call that copies the
// video could stall forever on macOS: the two streams wait on each other.)
let sound = null;
if (filter) {
  sound = path.join(tmp, 'sound.wav');
  // a few seconds of audio: if FFmpeg hasn't finished in a minute it is stuck, so stop it and try once more
  const mixArgs = ['-y', '-loglevel', 'error', ...ain, '-filter_complex', filter, '-map', '[a]', '-t', String(len), '-c:a', 'pcm_s16le', sound];
  try { run(ff, mixArgs, { timeout: 60000 }); }
  catch (e) { if (!/took longer/.test(e.message) && !/ETIMEDOUT/.test(e.message)) throw e; console.log('  mixing stalled; trying once more'); run(ff, mixArgs, { timeout: 120000 }); }
} else if (inputs.voice !== undefined) sound = audio;
const a = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list];
if (sound === audio && sound) a.push('-ss', String(from), '-t', String(len), '-i', audio);
else if (sound) a.push('-i', sound);
a.push('-map', '0:v', ...(sound ? ['-map', '1:a'] : []), '-c:v', 'copy');
if (sound) a.push(...AAC, '-b:a', '192k');
a.push('-t', String(len), '-movflags', '+faststart', outFile);
const ai = !!sound;
run(ff, a);

// Final loudness pass (two-pass loudnorm): the voice is normalised alone, so music, pauses and the end
// card pull the mix away from the target. Skipped for clips under 3 s, where the measurement is unreliable.
const target = tl.loudness ?? -14;
if ((ai || filter) && to - from >= 3) {
  const meas = spawnSync(ff, ['-nostdin', '-hide_banner', '-nostats', '-i', outFile, '-vn', '-af', `loudnorm=I=${target}:TP=-1.5:LRA=11:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8', timeout: TOOL_TIMEOUT, killSignal: 'SIGKILL' }).stderr;
  let j = null; try { j = JSON.parse(meas.slice(meas.lastIndexOf('{'), meas.lastIndexOf('}') + 1)); } catch {}
  if (!j) console.log(`  loudness pass skipped: could not read the measurement (${(meas || '').trim().split('\n').pop() || 'no output'})`);
  // a silent mix (provider none, a silent bed) measures -inf: loudnorm cannot normalise it, so say so and keep the file
  else if (!Number.isFinite(+j.input_i) || +j.input_i < -70) console.log(`  loudness pass skipped: the mix is silent (${j.input_i} LUFS)`);
  else {
    const norm = path.join(tmp, 'norm.mp4');
    run(ff, ['-y', '-loglevel', 'error', '-i', outFile, '-c:v', 'copy', '-af',
      `loudnorm=I=${target}:TP=-1.5:LRA=11:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true,aresample=48000`,
      ...AAC, '-b:a', '192k', '-movflags', '+faststart', norm]);
    fs.copyFileSync(norm, outFile);
    console.log(`  loudness ${(+j.input_i).toFixed(1)} → ${target} LUFS`);
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`✓ ${path.relative(process.cwd(), outFile) || outFile}`);
