#!/usr/bin/env node
// Find the moments worth a reel in a long recording: a stream, a podcast, a lecture, a match.
//
//   npm run highlights -- <video> [--name n]       scan it where it is (no copy): the loudness of every second, the
//                                                  shot cuts and every word (Whisper), five minutes at a time and saved
//                                                  as it goes, so a stopped scan picks up where it left off; then rank
//                                                  the moments and write highlights/<name>/highlights.json and a contact
//                                                  sheet of them to out/
//      --count 5           how many moments to propose
//      --min 20 --max 60   how long a moment may be, in seconds
//      --from 600 --to 3600   only this part of the recording (seconds)
//      --language en       what is spoken (en, es, fr, it, pt)
//   npm run highlights -- make <name> 1 3 [--style riso]   turn picked moments into reels: reels/<name>-1, … with the
//                                                  moment cut into footage/moment.mp4 and one talk scene per sentence,
//                                                  pauses removed, ready for npm run voice
//   npm run highlights -- list
//
// It proposes, it doesn't decide: every moment comes with the reasons it ranked (a loud spike against the recording's
// own normal level, a strong opening, fast talk, reaction words, little dead air). Read them, look at the sheet, pick.
// Only cut recordings you may use.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseArgs, die, run, ffmpegPath, readJSON, writeJSON, shown, OUT, REELS, HOME_DIR, ROOT, AAC } from './lib.mjs';
import { probe, parseCuts, findSilences, sentences, keepRanges, cutLength } from './footage.mjs';
import { transcribeWords } from './speech.mjs';

export const HIGHLIGHTS = path.join(HOME_DIR, 'highlights');
export const CHUNK = 300;     // seconds of recording heard at a time (and saved after)
const OVERLAP = 5;            // each piece starts this much early, so a word cut at the seam is heard whole once
const RATE = 16000;
// the same rule as series names, so the apps' tools and the command line agree on a recording's name
export const slugOf = n => String(n || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const fmt = t => { t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = Math.floor(t % 60); return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s).padStart(2, '0')}`; };

// ---------- measuring ----------
// Loudness of each whole second of 16 kHz samples, in dB (RMS). Silence is -90.
export function loudness(samples, rate = RATE) {
  const out = [];
  for (let i = 0; i + rate <= samples.length || (i < samples.length && !out.length); i += rate) {
    let sum = 0; const end = Math.min(samples.length, i + rate);
    for (let k = i; k < end; k++) sum += samples[k] * samples[k];
    const rms = Math.sqrt(sum / Math.max(1, end - i));
    out.push(+(rms > 3e-5 ? 20 * Math.log10(rms) : -90).toFixed(1));
  }
  return out;
}

// How far each second sits above the recording's normal level nearby (the median of the seconds around it), so a
// quiet stretch and a loud one are each judged against themselves.
export function excitement(loud, { span = 150 } = {}) {
  const out = new Array(loud.length).fill(0);
  for (let t = 0; t < loud.length; t++) {
    if (loud[t] == null) { out[t] = 0; continue; }
    const near = [];
    for (let k = Math.max(0, t - span); k <= Math.min(loud.length - 1, t + span); k++) if (loud[k] != null && loud[k] > -80) near.push(loud[k]);
    if (!near.length) continue;
    near.sort((a, b) => a - b);
    out[t] = +(loud[t] - near[Math.floor(near.length / 2)]).toFixed(1);
  }
  return out;
}

// Streams are often transcribed without full stops: a "sentence" that runs past `max` seconds is split at its
// longest pauses until every piece fits.
export function splitLong(sents, { max = 12 } = {}) {
  const out = [];
  const split = s => {
    if (s.length < 2 || s[s.length - 1].end - s[0].start <= max) { out.push(s); return; }
    let best = 1, gap = -1;
    for (let i = 1; i < s.length; i++) { const g = s[i].start - s[i - 1].end; if (g > gap) { gap = g; best = i; } }
    split(s.slice(0, best)); split(s.slice(best));
  };
  sents.forEach(split);
  return out;
}

// Every run of whole sentences that lasts between min and max seconds.
export function buildWindows(sents, { min = 20, max = 60 } = {}) {
  const out = [];
  for (let i = 0; i < sents.length; i++) {
    for (let j = i; j < sents.length; j++) {
      const a = sents[i][0].start, b = sents[j][sents[j].length - 1].end;
      if (b - a > max) break;
      if (b - a >= min) out.push({ i, j, start: a, end: b });
    }
  }
  return out;
}

const REACTIONS = /\b(oh my god|omg|no way|let'?s go+|what the|holy|wow+|whoa+|bro+|dude|yes+|no+ no+|haha+|ha ha|lol|wait|insane|crazy|clutch|unbelievable)\b|\[laugh/i;
const clamp = v => Math.max(0, Math.min(1, v));

// Score each window from what the recording itself says about it. Returns the windows with score (0-100), reasons
// and the second the peak falls on.
export function scoreWindows(windows, { sents, words, excite, cuts = [] }) {
  // words by start time, searched by bisection: a long recording has thousands of windows and tens of thousands of words
  const starts = words.map(w => w.start);
  const bisect = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; };
  const at = t => bisect(starts, t), sortedCuts = [...cuts].sort((x, y) => x - y);
  const rateOf = (a, b) => (at(b) - at(a)) / Math.max(1, b - a);
  const allRates = sents.map(s => s.length / Math.max(0.5, s[s.length - 1].end - s[0].start)).sort((x, y) => x - y);
  const normalRate = allRates[Math.floor(allRates.length / 2)] || 2.5;
  return windows.map(w => {
    const a = w.start, b = w.end, dur = b - a, reasons = [];
    const secs = []; for (let t = Math.floor(a); t < Math.ceil(b); t++) secs.push({ t, x: excite[t] ?? 0 });
    const peak = secs.reduce((m, s) => s.x > m.x ? s : m, { t: a, x: -99 });
    const top = secs.map(s => s.x).sort((x, y) => y - x).slice(0, Math.max(1, Math.round(secs.length / 3)));
    const energy = top.reduce((s, x) => s + x, 0) / top.length;
    const hookX = secs.slice(0, 3).reduce((s, v) => s + v.x, 0) / Math.max(1, Math.min(3, secs.length));
    const hookWords = at(a + 3) - at(a);
    const pace = rateOf(a, b) / normalRate;
    const text = sents.slice(w.i, w.j + 1).flat().map(x => x.w).join(' ');
    const reacts = (text.match(new RegExp(REACTIONS.source, 'gi')) || []).length + sents.slice(w.i, w.j + 1).filter(s => /!["')\]]*$/.test(s[s.length - 1].w)).length;
    const shots = bisect(sortedCuts, b) - bisect(sortedCuts, a);
    let dead = 0; const inside = words.slice(at(a), at(b)).filter(x => x.end <= b);
    for (let k = 1; k < inside.length; k++) { const g = inside[k].start - inside[k - 1].end; if (g > 1.5) dead += g; }
    const deadFrac = dead / dur;

    const parts = {
      peak: clamp(peak.x / 12), energy: clamp(energy / 8), hook: 0.5 * clamp((hookX + 3) / 9) + 0.5 * clamp(hookWords / 9),
      pace: clamp(pace / 2), reactions: clamp(reacts / 3), shots: clamp(shots / Math.max(1, dur / 6)), late: peak.t > a + dur / 3 ? 1 : 0,
    };
    const raw = 0.33 * parts.peak + 0.18 * parts.energy + 0.15 * parts.hook + 0.1 * parts.pace + 0.14 * parts.reactions + 0.05 * parts.shots + 0.05 * parts.late - 0.4 * clamp(deadFrac * 2);
    if (peak.x >= 6) reasons.push(`a loud moment, ${peak.x.toFixed(0)} dB over the usual level, at ${fmt(peak.t)}`);
    else if (peak.x >= 3) reasons.push(`a lift in volume at ${fmt(peak.t)}`);
    if (parts.hook >= 0.6) reasons.push('starts strong: loud and talking in the first 3 seconds');
    if (pace >= 1.3) reasons.push(`fast talk (${Math.round(pace * 100)}% of the usual pace)`);
    if (reacts) reasons.push(`${reacts} reaction${reacts > 1 ? 's' : ''} (exclamations, "no way", laughs …)`);
    if (parts.shots >= 0.5) reasons.push(`a lot happening on screen (${shots} cuts)`);
    if (deadFrac > 0.15) reasons.push(`${Math.round(deadFrac * 100)}% of it is silence`);
    return { ...w, duration: +dur.toFixed(1), score: Math.round(100 * clamp(raw)), raw, peakAt: peak.t, reasons, text };
  });
}

// The best windows that don't overlap (with a gap between them), best first.
export function pickTop(scored, count = 5, { gap = 3 } = {}) {
  const picked = [];
  for (const w of [...scored].sort((x, y) => y.raw - x.raw || x.start - y.start)) {
    if (picked.some(p => w.start < p.end + gap && w.end > p.start - gap)) continue;
    picked.push(w);
    if (picked.length >= count) break;
  }
  return picked;
}

// ---------- scanning, resumable ----------
function hearChunk(video, k, info, language) {
  const s = k * CHUNK, e = Math.min(info.duration, (k + 1) * CHUNK);
  const from = Math.max(0, s - OVERLAP), to = Math.min(info.duration, e + OVERLAP);
  const ff = ffmpegPath(), raw = path.join(OUT, `.highlights-${process.pid}.f32`);
  fs.mkdirSync(OUT, { recursive: true });
  let samples = new Float32Array(0);
  if (info.audio) {
    run(ff, ['-y', '-loglevel', 'error', '-ss', from.toFixed(3), '-to', to.toFixed(3), '-i', video, '-vn', '-ar', String(RATE), '-ac', '1', '-f', 'f32le', raw]);
    const buf = fs.readFileSync(raw); fs.rmSync(raw, { force: true });
    samples = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  }
  // loudness for the seconds this piece owns
  const own = samples.subarray(Math.round((s - from) * RATE), Math.round((e - from) * RATE));
  const loud = own.length ? loudness(own) : [];
  // shot cuts in this piece (fewer frames than footage: a long recording needs only roughly where things change)
  const log = info.video ? spawnSync(ff, ['-hide_banner', '-nostats', '-nostdin', '-ss', s.toFixed(3), '-to', e.toFixed(3), '-i', video, '-an', '-vf', "fps=4,scale=160:-2,select='gt(scene,0.3)',showinfo", '-f', 'null', '-'],
    { encoding: 'utf8', maxBuffer: 1 << 28 }).stderr : '';
  const cuts = parseCuts(log, 1).map(c => +(c + s).toFixed(2)).filter(c => c > s + 0.2 && c < e);
  return { samples, from, s, e, loud, cuts };
}

export async function scan(video, { name, language = 'en', from = 0, to = Infinity, log = console.log } = {}) {
  const info = probe(video);
  if (!info.audio) throw new Error(`${video} has no sound: highlights are found from what is said and heard`);
  const dir = path.join(HIGHLIGHTS, name); fs.mkdirSync(dir, { recursive: true });
  const sp = path.join(dir, 'scan.json');
  const stat = fs.statSync(video);
  let sc = fs.existsSync(sp) ? readJSON(sp) : null;
  // a different file under the same name starts again
  if (!sc || sc.size !== stat.size || Math.abs(sc.duration - info.duration) > 0.5 || sc.language !== language) sc = { video: path.resolve(video), size: stat.size, duration: info.duration, language, chunks: {} };
  sc.video = path.resolve(video);
  const ks = []; for (let k = Math.floor(Math.max(0, from) / CHUNK); k * CHUNK < Math.min(info.duration, to); k++) ks.push(k);
  const todo = ks.filter(k => !sc.chunks[k]);
  if (ks.length > todo.length) log(`▸ ${ks.length - todo.length} of ${ks.length} pieces already heard, picking up from there`);
  const t0 = Date.now();
  for (const [n, k] of todo.entries()) {
    const c = hearChunk(video, k, info, language);
    const words = c.samples.length ? (await transcribeWords(c.samples, { language }))
      .map(w => ({ w: w.w, start: +(w.start + c.from).toFixed(3), end: +Math.min(w.end + c.from, info.duration).toFixed(3) }))
      .filter(w => w.start >= c.s && w.start < c.e) : [];
    sc.chunks[k] = { words, loud: c.loud, cuts: c.cuts };
    writeJSON(sp, sc);
    const left = (Date.now() - t0) / (n + 1) * (todo.length - n - 1) / 1000;
    log(`▸ heard ${fmt(c.s)}–${fmt(c.e)} of ${fmt(info.duration)} (${Math.round(100 * (n + 1) / todo.length)}%): ${words.length} words${todo.length - n - 1 ? ` · about ${Math.ceil(left / 60)} min left` : ''}`);
  }
  // flatten the pieces in range into one timeline
  const words = [], cuts = [], loud = new Array(Math.ceil(info.duration)).fill(null);
  for (const k of ks) {
    const c = sc.chunks[k];
    words.push(...c.words); cuts.push(...c.cuts);
    c.loud.forEach((v, i) => { if (k * CHUNK + i < loud.length) loud[k * CHUNK + i] = v; });
  }
  const lo = Math.max(0, from), hi = Math.min(info.duration, to);
  return { info, words: words.filter(w => w.start >= lo && w.end <= hi), cuts, loud, dir };
}

export function rank({ words, loud, cuts }, { count = 5, min = 20, max = 60 } = {}) {
  const sents = splitLong(sentences(words), { max: Math.min(12, max / 2) });
  const windows = buildWindows(sents, { min, max });
  return pickTop(scoreWindows(windows, { sents, words, excite: excitement(loud), cuts }), count);
}

// ---------- the contact sheet: a frame at each moment's peak, its times, score and opening words ----------
// The frames stay beside highlights.json as moment-<n>.jpg, for the studio.
async function sheet(video, moments, out, dir) {
  for (const f of fs.readdirSync(dir)) if (/^moment-\d+\.jpg$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  const imgs = moments.map(m => {
    const f = path.join(dir, `moment-${m.n}.jpg`);
    try { run(ffmpegPath(), ['-y', '-loglevel', 'error', '-ss', String(m.peakAt + 0.5), '-i', video, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', f]); } catch {}
    return fs.existsSync(f) ? `data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}` : '';
  });
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cells = moments.map((m, i) => `<figure>${imgs[i] ? `<img src="${imgs[i]}">` : '<div class="no"></div>'}<figcaption><b>${m.n}</b> ${fmt(m.start)}–${fmt(m.end)} · ${m.score}<br><i>${esc(m.text.slice(0, 140))}${m.text.length > 140 ? '…' : ''}</i></figcaption></figure>`).join('');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1150, height: 100 } });
  await page.setContent(`<style>body{margin:0;background:#111;color:#eee;font:14px system-ui;display:grid;grid-template-columns:repeat(3,370px);gap:10px;padding:10px}
    figure{margin:0}img,.no{width:370px;aspect-ratio:16/9;display:block;border-radius:4px;background:#222;object-fit:cover}figcaption{padding:4px 2px}b{color:#ffcc33}i{color:#bbb}</style>${cells}`);
  await page.screenshot({ path: out, fullPage: true });
  await browser.close();
}

// ---------- make: picked moments → reels ----------
export function makeReels(name, picks, { style = null, pad = 0.4, log = console.log } = {}) {
  const dir = path.join(HIGHLIGHTS, slugOf(name)), hp = path.join(dir, 'highlights.json');
  if (!fs.existsSync(hp)) throw new Error(`no highlights called "${name}": npm run highlights -- list`);
  const h = readJSON(hp);
  if (!fs.existsSync(h.video)) throw new Error(`the recording isn't at ${h.video} any more`);
  const sc = readJSON(path.join(dir, 'scan.json'));
  const allWords = Object.values(sc.chunks).flatMap(c => c.words);
  const made = [];
  for (const n of picks) {
    const m = h.moments.find(x => x.n === +n);
    if (!m) throw new Error(`no moment ${n}: there are ${h.moments.length}`);
    const slug = `${h.name}-${m.n}`, reel = path.join(REELS, slug);
    if (fs.existsSync(reel)) throw new Error(`reels/${slug} already exists`);
    const a = Math.max(0, m.start - pad), b = Math.min(h.duration, m.end + pad);
    // the scaffold (script, score, theme) from npm run new, then the moment's speech as its scenes
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'new.mjs'), slug, m.text.split(/\s+/).slice(0, 8).join(' '), ...(style ? ['--style', style] : [])], { encoding: 'utf8', env: process.env });
    if (r.status !== 0) throw new Error((r.stdout || '') + (r.stderr || ''));
    const fdir = path.join(reel, 'footage'); fs.mkdirSync(fdir, { recursive: true });
    const clip = path.join(fdir, 'moment.mp4');
    // Cut by length from a fast seek, under a time limit, retried once with the slow seek. The hang this guarded
    // against turned out to be FFmpeg 9's AAC encoder, not the seek (see AAC in lib.mjs); the limit stays as a backstop.
    const enc = ['-t', (b - a).toFixed(3), '-vf', "scale='min(1920,iw)':-2,fps=30,format=yuv420p",
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-g', '10', ...AAC, '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', clip];
    const limit = { timeout: Math.max(60, (b - a) * 6) * 1000 };
    try { run(ffmpegPath(), ['-y', '-loglevel', 'error', '-ss', a.toFixed(3), '-i', h.video, ...enc], limit); }
    catch { run(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', h.video, '-ss', a.toFixed(3), ...enc], { timeout: Math.max(600, h.duration) * 1000 }); }
    const info = probe(clip);
    const words = allWords.filter(w => w.start >= m.start - 0.05 && w.end <= m.end + 0.05)
      .map(w => ({ w: w.w, start: +(w.start - a).toFixed(3), end: +Math.min(w.end - a, info.duration).toFixed(3) }));
    const silences = findSilences(clip);
    const cuts = Object.values(sc.chunks).flatMap(c => c.cuts).filter(c => c > a && c < b).map(c => +(c - a).toFixed(3));
    const bounds = [0, ...cuts, info.duration];
    writeJSON(path.join(fdir, 'moment.json'), { src: 'footage/moment.mp4', ...info, cuts, shots: bounds.slice(1).map((x, i) => [bounds[i], x]), silences, words });
    const sp = path.join(reel, 'script.json'), script = readJSON(sp);
    script.scenes = splitLong(sentences(words), { max: 12 }).map((s, i) => ({
      id: `s${String(i + 1).padStart(2, '0')}`, say: s.map(w => w.w).join(' '), footage: { src: 'footage/moment.mp4', cut: keepRanges(s, { duration: info.duration, silences }) } }));
    script.highlight = { from: path.basename(h.video), moment: m.n, start: +a.toFixed(2), end: +b.toFixed(2) };
    writeJSON(sp, script);
    const len = script.scenes.reduce((s, x) => s + cutLength(x.footage.cut), 0);
    log(`✓ reels/${slug}: ${fmt(m.start)}–${fmt(m.end)}, ${script.scenes.length} talk scenes, ${len.toFixed(1)}s after the pauses are cut`);
    made.push(slug);
  }
  return made;
}

export function listHighlights() {
  if (!fs.existsSync(HIGHLIGHTS)) return [];
  return fs.readdirSync(HIGHLIGHTS).filter(d => fs.existsSync(path.join(HIGHLIGHTS, d, 'highlights.json'))).sort()
    .map(d => { const h = readJSON(path.join(HIGHLIGHTS, d, 'highlights.json')); return { name: d, video: path.basename(h.video), duration: h.duration, moments: h.moments.length }; });
}

// ---------- main ----------
async function main() {
  const args = parseArgs();
  const [first, ...rest] = args._;
  if (first === 'list') {
    const all = listHighlights();
    if (!all.length) return console.log('no highlights yet: npm run highlights -- <video>');
    for (const h of all) console.log(`${h.name.padEnd(30)} ${h.moments} moments from ${h.video} (${fmt(h.duration)})`);
    return;
  }
  if (first === 'make') {
    const [name, ...picks] = rest;
    if (!name || !picks.length) die('Usage: npm run highlights -- make <name> <moment numbers…> [--style riso]');
    try {
      const made = makeReels(name, picks, { style: args.style || null });
      console.log(`\n  next, for each: npm run voice -- ${made[0]}   then build the scenes: <video data-clip src="assets/<id>.talk.mp4" data-reframe="face">`);
    } catch (e) { die(e.message); }
    return;
  }
  if (!first) die('Usage: npm run highlights -- <video> [--count 5] [--min 20] [--max 60] [--from s] [--to s] [--language en]\n       npm run highlights -- make <name> 1 3   ·   npm run highlights -- list');
  const video = path.resolve(first);
  if (!fs.existsSync(video)) die(`no such file: ${first}`);
  if (!ffmpegPath()) die('ffmpeg not found. Run: npm run doctor -- --fix');
  const name = slugOf(args.name || path.basename(video).replace(/\.[^.]+$/, '')) || 'recording';
  const count = Math.max(1, Math.min(20, Math.round(+(args.count || 5))));
  const min = +(args.min || 20), max = +(args.max || 60);
  if (!(min > 0 && max >= min)) die('--min must be above 0 and --max at least --min');
  const from = args.from != null ? +args.from : 0, to = args.to != null ? +args.to : Infinity;

  let s;
  try { s = await scan(video, { name, language: args.language || 'en', from, to }); } catch (e) { die(e.message); }
  if (!s.words.length) die('no speech was heard, so there are no sentences to cut moments from');
  const moments = rank(s, { count, min, max }).map((m, i) => ({ n: i + 1, start: +m.start.toFixed(2), end: +m.end.toFixed(2), duration: m.duration, score: m.score, peakAt: m.peakAt, reasons: m.reasons, text: m.text }));
  if (!moments.length) die(`no run of whole sentences lasts ${min}–${max} s: try a wider --min/--max`);
  const out = { name, video, duration: s.info.duration, range: [from, Number.isFinite(to) ? to : null], settings: { count, min, max }, made: new Date().toISOString(), moments };
  writeJSON(path.join(s.dir, 'highlights.json'), out);
  fs.mkdirSync(OUT, { recursive: true });
  const png = path.join(OUT, `${name}-highlights.png`);
  await sheet(video, moments, png, s.dir);

  console.log(`\n✓ ${moments.length} moments in ${path.basename(video)} (${fmt(s.info.duration)})`);
  for (const m of moments) {
    console.log(`\n  ${m.n}. ${fmt(m.start)}–${fmt(m.end)} (${Math.round(m.duration)}s) · score ${m.score}`);
    for (const r of m.reasons) console.log(`     ${r}`);
    console.log(`     "${m.text.length > 200 ? m.text.slice(0, 197) + '…' : m.text}"`);
  }
  console.log(`\n  contact sheet (look at it): ${shown(png)}\n  details: ${shown(path.join(s.dir, 'highlights.json'))}`);
  console.log(`\n  next: npm run highlights -- make ${name} 1 2   (the numbers you pick)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
