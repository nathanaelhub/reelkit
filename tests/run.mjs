#!/usr/bin/env node
// npm test. Each case runs the real scripts and asserts on exit codes and output, so a guard
// only passes when it fails for its own reason.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { ffmpegPath, ffprobePath, AAC } from '../scripts/lib.mjs';
import { sentences, keepRanges, parseCuts } from '../scripts/footage.mjs';
import { loudness, excitement, splitLong, rank } from '../scripts/highlights.mjs';
import { buildTrack } from '../scripts/faces.mjs';
import { captionLines, toSRT, checkVideo } from '../scripts/ship.mjs';
import { numberToWords, prepareForKokoro, alignTokens, cmuToKokoro, kokoroInstalled, sherpaInstalled, inflect, elevenOutputFormat } from '../scripts/speech.mjs';

const node = (script, args, env = {}) => {
  // a hung script fails its case (named in the output) instead of stalling the whole run
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 8 * 60e3, env: { ...process.env, ...env } });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') + (r.error ? `\n[${r.error.code === 'ETIMEDOUT' ? 'timed out after 8 min' : r.error.message}]` : '') };
};
// check a script's exit code, required substrings and forbidden patterns
const expectRun = (r, { exit, expect = [], forbid = [] }) => {
  const missing = expect.filter(s => !r.out.includes(s)), hit = forbid.filter(rx => rx.test(r.out));
  const ok = r.status === exit && !missing.length && !hit.length;
  return { ok, detail: `exit ${r.status} (wanted ${exit})${missing.length ? '\n  missing: ' + missing.join(' | ') : ''}${hit.length ? '\n  should not appear: ' + hit.join(' | ') : ''}\n${r.out}` };
};

// the MCP server driven like an AI app does (tests/mcp-check.mjs); env sets e.g. REELKIT_HOME
const mcpCheck = (env = {}) => {
    const r = node('tests/mcp-check.mjs', [], env);
    let j; try { j = JSON.parse(r.out.trim().split('\n').pop()); } catch { return { ok: false, detail: r.out }; }
    if (j.error) return { ok: false, detail: `${j.error}\n${JSON.stringify(j)}` };
    const want = { instructions: true, guide: true, guideRiso: true, guideBad: true, guideVoices: true, guidePolish: true, newReel: true, newAgain: true, newBadSlug: true, hlNotVideo: true, hlMakeMissing: true, edit: true, editBadJson: true,
      crlf: true, read: true, del: true, refused: 10, readOutside: true, delScript: true, assetPng: true, assetText: true, assetEnvAsPng: true, assetHttp: true,
      seriesPath: true, voice: true, check: true, blocked: true, lock: true, busy: true, stop: true, unlocked: true, list: true, options: true,
      annotated: true, readOnly: 'guide,list_reels,options,read_file,series_status,wait', destructive: 'delete_file,stop,write_file',
      showUi: true, noVideo: true, showPlayer: true, view: true, parts: true, videoRefused: 5, frames: true,
      install: true, installAgain: true, backup: true, uninstall: true, badJson: true };
    const problems = Object.entries(want).filter(([k, v]) => j[k] !== v).map(([k, v]) => `${k}: ${j[k]} (wanted ${v})`);
    if (j.tools.split(',').length !== 20) problems.push(`tools: ${j.tools}`);
    if (!(j.checkImages >= 1)) problems.push(`check returned ${j.checkImages} contact sheets as pictures`);
    if (fs.readdirSync(path.resolve('reels')).some(d => d.startsWith('zz-mcp-test-'))) problems.push('the test reel was left behind');
    return { ok: !problems.length, detail: problems.join('\n  ') };
  };
const cases = [
  ['speech: numbers, money, years, ratios and ordinals become words', () => {
    const want = { '1776': 'seventeen seventy-six', '2026': 'twenty twenty-six', '2005': 'two thousand five', '1900': 'nineteen hundred',
      '$1,200': 'one thousand two hundred dollars', '30%': 'thirty percent', '3.5': 'three point five', '4th': 'fourth', '21st': 'twenty-first',
      '9:16': 'nine by sixteen', '30,000': 'thirty thousand', '1990s': 'nineteen nineties', '10k': 'ten thousand', 'abc': null };
    const bad = Object.entries(want).filter(([k, v]) => numberToWords(k) !== v).map(([k, v]) => `${k} → ${numberToWords(k)} (want ${v})`);
    return { ok: !bad.length, detail: bad.join('\n  ') };
  }],

  ['voice: an ElevenLabs take asks for 128 kbps MP3 unless the reel names another MP3 format, and anything else is refused before a request is made', () => {
    const problems = [];
    if (elevenOutputFormat({}) !== 'mp3_44100_128') problems.push(`no setting gives ${elevenOutputFormat({})} (existing reels must keep asking for mp3_44100_128)`);
    if (elevenOutputFormat({ outputFormat: 'mp3_44100_192' }) !== 'mp3_44100_192') problems.push('mp3_44100_192 was not passed through');
    for (const f of ['pcm_44100', 'ulaw_8000', '192', '', 128]) {
      try { elevenOutputFormat({ outputFormat: f }); problems.push(`${JSON.stringify(f)} was accepted`); } catch { /* refused, as it should be */ }
    }
    // the real script, with a key that is not a key: it has to stop on the setting, never reach the API
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-format-')), reel = path.join(home, 'reels', 'format');
    try {
      fs.mkdirSync(reel, { recursive: true });
      fs.writeFileSync(path.join(reel, 'script.json'), JSON.stringify({ title: 'Format', voice: { provider: 'elevenlabs', elevenlabs: { outputFormat: 'pcm_44100' } },
        scenes: [{ id: 'one', say: 'Hello there.' }] }));
      const r = node('scripts/voice.mjs', [reel], { REELKIT_HOME: home, ELEVENLABS_API_KEY: 'not-a-real-key' });
      if (r.status === 0) problems.push('voice accepted outputFormat pcm_44100');
      if (!r.out.includes('elevenlabs.outputFormat must be an MP3 format')) problems.push(`voice did not name the setting:\n${r.out}`);
      if (/ElevenLabs \d{3}/.test(r.out)) problems.push(`voice reached the API before refusing:\n${r.out}`);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],

  ['speech: Kokoro front end splits compounds, keeps possessives, spells acronyms, builds inflections, reports unknown words', () => {
    const lex = new Set(['visit', 'reel', 'kit', 'budget', 'the', 'hyper', 'frames', 'in', 'cost', 'n', 'a', 's', 'with', 'and']);
    const r = prepareForKokoro("Visit reelkit's budget with NASA & Hyperframes in 1776, Zylqorb!", w => lex.has(w));
    const problems = [];
    if (!r.text.includes("reel kit's budget")) problems.push(`possessive compound: ${r.text}`);
    if (!r.text.includes('N A S A')) problems.push(`acronym: ${r.text}`);
    if (!r.text.includes('hyper frames') || !r.text.includes('seventeen seventy-six,')) problems.push(`compound/number: ${r.text}`);
    if (!r.text.includes(' and ')) problems.push(`ampersand: ${r.text}`);
    if (JSON.stringify(r.unknown) !== '["Zylqorb"]') problems.push(`unknown ${JSON.stringify(r.unknown)}, want ["Zylqorb"]`);
    if (cmuToKokoro('S EY1 B AH0') !== 'sˈAbə') problems.push(`cmu → ${cmuToKokoro('S EY1 B AH0')}`);
    // plurals, past tenses and -ing forms missing from the lexicon are built from their base word
    const P = new Map([['coral', 'k ˈ ɔ ɹ ə l'], ['page', 'p ˈ A ʤ'], ['map', 'm ˈ æ p'], ['carve', 'k ˈ ɑ ɹ v'], ['cut', 'k ˈ ʌ t'], ['jump', 'ʤ ˈ ʌ m p']]);
    const want = { corals: 'k ˈ ɔ ɹ ə l z', pages: 'p ˈ A ʤ ɪ z', mapped: 'm ˈ æ p t', carved: 'k ˈ ɑ ɹ v d', cutting: 'k ˈ ʌ t ɪ ŋ', jumps: 'ʤ ˈ ʌ m p s' };
    for (const [w, p] of Object.entries(want)) if (inflect(w, x => P.get(x)) !== p) problems.push(`${w} → ${inflect(w, x => P.get(x))} (want ${p})`);
    const r2 = prepareForKokoro('Corals carved pages', w => P.has(w), w => P.get(w));
    const r3 = prepareForKokoro("map's", w => P.has(w), w => P.get(w));
    if (JSON.stringify(r3.derived) !== JSON.stringify([["map's", 'm ˈ æ p s']])) problems.push(`possessive: ${JSON.stringify(r3.derived)}`);
    if (r2.unknown.length || r2.derived.length !== 3) problems.push(`inflected sentence: unknown ${r2.unknown}, derived ${JSON.stringify(r2.derived)}`);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],

  ['align: script words take Whisper\'s times, through number spelling, merges and missed words', () => {
    const heard = [['Why', 0.2, 0.4], ['does', 0.4, 0.7], ['airplane', 0.7, 1.1], ['food', 1.1, 1.5], ['At', 4.8, 5.2], ['30,000', 5.2, 5.9], ['feet,', 5.9, 6.3], ['ur', 6.4, 6.6], ['taste', 6.6, 7.0]]
      .map(([w, start, end]) => ({ w, start, end }));
    const toks = 'Why does airplane food — At thirty thousand feet, your taste'.split(' ');
    const { times, matched } = alignTokens(toks, heard, 0, 7.2);
    const at = w => times[toks.indexOf(w)];
    const problems = [];
    if (at('airplane').start !== 0.7 || at('food').end !== 1.5) problems.push(`airplane/food ${JSON.stringify([at('airplane'), at('food')])}`);
    if (at('thirty').start !== 5.2 || Math.abs(at('thousand').end - 5.9) > 1e-6) problems.push(`thirty thousand ${JSON.stringify([at('thirty'), at('thousand')])}`);
    if (!(at('your').start >= 6.3 && at('your').end <= 6.6 + 1e-6)) problems.push(`unmatched "your" should sit between feet and taste: ${JSON.stringify(at('your'))}`);
    if (!times.every((t, i) => t.end > t.start && (i === 0 || t.start >= times[i - 1].start))) problems.push('times not ordered');
    if (!(matched > 0.7)) problems.push(`matched ${matched}`);
    // Whisper can stamp the last word past the end of the clip; it must land inside it
    const tail = alignTokens(['damage', 'to', 'DNA.'], [{ w: 'damage', start: 1.72, end: 2.12 }, { w: 'to', start: 2.12, end: 2.74 }, { w: 'DNA.', start: 3.96, end: 17.46 }], 0, 3.27).times;
    if (!(tail[2].start >= 2.74 && tail[2].end <= 3.27 + 1e-6)) problems.push(`a word Whisper placed after the clip should fit inside it: ${JSON.stringify(tail[2])}`);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['styles: one reel renders in each pack, the pack really changes the look, and unknown packs are refused', () => {
    const problems = [];
    const l = node('scripts/styles.mjs', []);
    for (const n of ['riso', 'blueprint', 'engraving', 'terminal']) if (!l.out.includes(n)) problems.push(`npm run styles doesn't list ${n}`);
    // the page background (top-left corner, inside the texture) in each pack, from a 1-frame draft
    const corner = st => {
      const out = path.join(os.tmpdir(), `reelkit-style-${st}.mp4`);
      const r = node('scripts/render.mjs', ['sky-blue', '--draft', '--from', '0.5', '--to', '0.6', '--style', st, '--out', out]);
      if (r.status !== 0) { problems.push(`${st} render failed:\n${r.out}`); return null; }
      const px = spawnSync(ffmpegPath(), ['-loglevel', 'error', '-i', out, '-frames:v', '1', '-vf', 'crop=40:40:200:20,scale=1:1,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' }).stdout;
      fs.rmSync(out, { force: true });
      return [...px];
    };
    const want = { riso: [243, 237, 225], blueprint: [18, 64, 138], terminal: [4, 10, 5] };
    for (const [st, rgb] of Object.entries(want)) {
      const c = corner(st); if (!c) continue;
      if (Math.hypot(...c.map((v, i) => v - rgb[i])) > 45) problems.push(`${st}: background ${c} not near ${rgb}`);
    }
    const bad = node('scripts/render.mjs', ['sky-blue', '--draft', '--style', 'vaporwave']);
    if (bad.status === 0 || !bad.out.includes('unknown style "vaporwave"')) problems.push(`unknown style not refused:\n${bad.out}`);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['studio: npm start serves the app and its API, and refuses dotfiles, other sites, unknown actions, bad voice uploads and unknown languages', () => {
    const r = node('tests/studio-check.mjs', []);
    let j; try { j = JSON.parse(r.out.trim().split('\n').pop()); } catch { return { ok: false, detail: r.out }; }
    const problems = [];
    if (!j.reels.includes('sky-blue') || !j.styles.includes('riso')) problems.push(`state: ${JSON.stringify(j)}`);
    if (j.page !== 200) problems.push(`page ${j.page}`);
    if (j.env !== 404 || j.git !== 404) problems.push(`dotfiles served: .env ${j.env}, .git ${j.git}`);
    if (j.noHeader !== 403) problems.push(`POST without X-Reelkit: ${j.noHeader}`);
    if (j.badHost !== 403) problems.push(`foreign Host: ${j.badHost}`);
    if (j.badAction !== 400 || j.badReel !== 404) problems.push(`bad action ${j.badAction}, bad reel ${j.badReel}`);
    if (!j.voices) problems.push('state has no voices list or consent paragraph');
    if (j.voiceNoHeader !== 403 || j.voiceBadType !== 400 || j.voiceTooBig !== 413) problems.push(`voice upload guards: no header ${j.voiceNoHeader}, text/plain ${j.voiceBadType}, 20 MB+ ${j.voiceTooBig}`);
    if (!j.seriesList || j.seriesNoAgent !== 400) problems.push(`series: list ${j.seriesList}, without an agent ${j.seriesNoAgent} (wanted 400)`);
    if (j.languages !== 'en,es,fr,it,pt' || j.reelLanguage !== 'en') problems.push(`languages: ${j.languages}, sky-blue is ${j.reelLanguage}`);
    if (j.makeBadLanguage !== 400 || j.translateNoAgent !== 400) problems.push(`make in an unknown language ${j.makeBadLanguage}, translate without an agent ${j.translateNoAgent} (wanted 400 and 400)`);
    if (fs.existsSync(path.resolve('reels/sky-blue-es'))) problems.push('translate without an agent left a copy behind');
    if (j.voiceMissing !== 404 || j.reelVoiceBad !== 400) problems.push(`unknown voice: delete ${j.voiceMissing}, use in a reel ${j.reelVoiceBad}`);
    if (!j.highlightsList || j.hlNoHeader !== 403 || j.hlNotVideo !== 400 || j.hlBadLanguage !== 400 || j.hlBadLength !== 400 || j.hlMissing !== 404 || j.hlMakeMissing !== 404)
      problems.push(`highlights: list ${j.highlightsList}, no header ${j.hlNoHeader}, not a video ${j.hlNotVideo}, bad language ${j.hlBadLanguage}, min over max ${j.hlBadLength}, unknown ${j.hlMissing} / ${j.hlMakeMissing}`);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['guides: voices.md and polish.md exist, have content, and are listed where agents look for the guides', () => {
    const dir = path.join('.claude', 'skills', 'make-reel'), problems = [];
    const docs = ['AGENTS.md', path.join(dir, 'SKILL.md')].map(f => [f, fs.readFileSync(f, 'utf8')]);
    for (const g of ['voices', 'polish']) {
      const f = path.join(dir, 'guides', `${g}.md`), md = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
      if (!md.trim()) { problems.push(`${f} is missing or empty`); continue; }
      if (!md.startsWith('# ')) problems.push(`${f} doesn't start with a title`);
      for (const [doc, text] of docs) if (!text.includes(`guides/${g}.md`)) problems.push(`${doc} doesn't point to guides/${g}.md`);
    }
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['mcp: an AI app can make a reel through the tools, only inside reel folders, one job per reel, offline renders, the in-chat player\'s video, and install merges configs', () => mcpCheck()],
  ['home folder: with REELKIT_HOME (the Claude Desktop extension) reels, renders and series live there, the engine still loads, and nothing lands in the code folder', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-home-'));
    const before = ['reels', 'out', 'series'].map(d => fs.existsSync(path.resolve(d)) ? fs.readdirSync(path.resolve(d)).length : 0).join();
    try {
      const r = mcpCheck({ REELKIT_HOME: home });
      const after = ['reels', 'out', 'series'].map(d => fs.existsSync(path.resolve(d)) ? fs.readdirSync(path.resolve(d)).length : 0).join();
      const problems = r.ok ? [] : [r.detail];
      if (before !== after) problems.push(`the code folder changed: reels/out/series had ${before} entries, now ${after}`);
      if (!fs.existsSync(path.join(home, 'out', '.chat'))) problems.push('nothing was rendered into the home folder');
      return { ok: !problems.length, detail: problems.join('\n  ') };
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }],
  ['mcp player: the reel plays in the chat in a sandboxed view, under the strict default policy (data:) and without it (blob:), with safe zones and open full quality', () => {
    const r = node('tests/player-check.mjs', []);
    let j; try { j = JSON.parse(r.out.trim().split('\n').pop()); } catch { return { ok: false, detail: r.out }; }
    if (j.error) return { ok: false, detail: `${j.error}\n${JSON.stringify(j)}` };
    const problems = [];
    if (!(j.parts > 1)) problems.push(`the video came in ${j.parts} parts (wanted several)`);
    for (const [name, source] of [['csp', 'data'], ['open', 'blob']]) {
      const v = j[name] || {};
      const want = { source, ready: true, parts: j.parts, title: true, zonesHidden: true, zones: true, resized: true, open: true };
      problems.push(...Object.entries(want).filter(([k, w]) => v[k] !== w).map(([k, w]) => `${name}: ${k} ${v[k]} (wanted ${w})`));
      if (v.error) problems.push(`${name}: ${v.error}`);
      if (v.errors?.length) problems.push(`${name}: page errors: ${v.errors.join('; ')}`);
    }
    if (fs.readdirSync(path.resolve('reels')).some(d => d.startsWith('zz-player-test-'))) problems.push('the test reel was left behind');
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['registry: server.json lists each .mcpb of a release with its hash, and refuses files of another version', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-registry-')), out = path.join(d, 'server.json');
    const problems = [];
    try {
      fs.writeFileSync(path.join(d, 'reelkit-9.8.7-mac-arm64.mcpb'), 'mac');
      fs.writeFileSync(path.join(d, 'reelkit-9.8.7-windows-x64.mcpb'), 'win');
      const r = node('scripts/registry-json.mjs', ['v9.8.7', d, '--out', out]);
      if (r.status !== 0) return { ok: false, detail: r.out };
      const j = JSON.parse(fs.readFileSync(out, 'utf8'));
      if (j.name !== 'io.github.nathanaelhub/reelkit' || j.version !== '9.8.7' || !(j.description.length <= 100)) problems.push(`name ${j.name}, version ${j.version}, description ${j.description.length} characters`);
      const want = ['mac', 'win'].map(t => createHash('sha256').update(t).digest('hex'));
      if (JSON.stringify(j.packages.map(p => p.fileSha256)) !== JSON.stringify(want)) problems.push('hashes don\'t match the files');
      if (!j.packages.every(p => p.registryType === 'mcpb' && p.identifier.startsWith('https://github.com/nathanaelhub/reelkit/releases/download/v9.8.7/reelkit-9.8.7-'))) problems.push(`identifiers: ${j.packages.map(p => p.identifier).join(' ')}`);
      fs.writeFileSync(path.join(d, 'reelkit-1.0.0-mac-arm64.mcpb'), 'old');
      if (node('scripts/registry-json.mjs', ['v9.8.7', d, '--out', out]).status === 0) problems.push('another version\'s file was accepted');
      if (node('scripts/registry-json.mjs', ['9.8.7', d, '--out', out]).status === 0) problems.push('a tag without v was accepted');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
    return { ok: !problems.length, detail: problems.join('\n') };
  }],
  ['ship: short caption lines, platform checks, and a cover + post + captions from a render', () => {
    const problems = [];
    const W = (w, start, end) => ({ w, start, end });
    const tl = { scenes: [{ words: [W('One', 0, .3), W('two', .3, .6), W('three', .6, .9), W('four', .9, 1.2), W('five', 1.2, 1.5), W('six', 1.5, 1.8), W('seven', 1.8, 2.1), W('eight.', 2.1, 2.4), W('Nine.', 2.6, 3)] }, { words: [W('Ten', 3.2, 3.4)] }] };
    const lines = captionLines(tl);
    if (lines.map(l => l.text).join(' | ') !== 'One two three four five six seven | eight. | Nine. | Ten') problems.push(`lines: ${lines.map(l => l.text).join(' | ')}`);
    if (lines.some((l, i) => i && l.start < lines[i - 1].end)) problems.push('caption lines overlap');
    if (!/^1\n00:00:00,000 --> 00:00:02,100\nOne two/.test(toSRT(lines))) problems.push(`srt: ${toSRT(lines).slice(0, 60)}`);
    const base = { seconds: 30, mb: 20, width: 1080, height: 1920, fps: 30, vcodec: 'h264', pix: 'yuv420p', acodec: 'aac', lufs: -14 };
    const fails = p => checkVideo({ ...base, ...p }).filter(c => c.level === 'fail').map(c => c.platform);
    if (fails({}).length) problems.push(`a normal reel fails: ${fails({})}`);
    if (!fails({ width: 540, height: 960 }).includes('Instagram Reels')) problems.push('540×960 should fail Instagram (720 px minimum)');
    if (!fails({ seconds: 200 }).includes('YouTube Shorts')) problems.push('200 s should fail Shorts');
    if (!fails({ width: 1920, height: 1080 }).includes('YouTube Shorts')) problems.push('16:9 should fail Shorts');
    if (!checkVideo({ ...base, mb: 100 }).some(c => c.platform === 'TikTok' && /Android/.test(c.msg))) problems.push('100 MB should warn about the Android app cap');
    // end to end on a 1-second draft: it is 540×960, so Instagram fails and ship exits 2, but everything is written
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-ship-')), vid = path.join(tmp, 'v.mp4'), dir = path.join(tmp, 'ship');
    const r = spawnSync(process.execPath, ['scripts/render.mjs', 'sky-blue', '--draft', '--from', '0', '--to', '1', '--out', vid], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL' });
    if (r.status !== 0) problems.push(`render failed: ${r.stderr}`);
    else {
      const sh = node('scripts/ship.mjs', ['sky-blue', '--video', vid, '--out', dir]);
      if (sh.status !== 2) problems.push(`ship exit ${sh.status} (wanted 2 for a 540×960 file)\n${sh.out}`);
      for (const f of ['cover.jpg', 'safe-zones.jpg', 'captions.srt', 'captions.vtt', 'post.txt', 'checks.txt']) if (!fs.existsSync(path.join(dir, f))) problems.push(`no ${f}`);
      if (fs.existsSync(path.join(dir, 'cover.jpg'))) {
        const size = spawnSync(ffprobePath(), ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path.join(dir, 'cover.jpg')], { encoding: 'utf8' }).stdout.trim();
        if (size !== '1080,1920') problems.push(`cover ${size}`);
      }
      if (fs.existsSync(path.join(dir, 'post.txt')) && !/sky is blue/.test(fs.readFileSync(path.join(dir, 'post.txt'), 'utf8'))) problems.push('post.txt lacks the hook');
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['series: new sets one up from text, a file or a link; status finds its parts; bad input is refused', () => {
    const problems = [], S = path.resolve('series'), names = ['zz-test-text', 'zz-test-link', 'zz-test-file'];
    const clean = () => names.forEach(n => fs.rmSync(path.join(S, n), { recursive: true, force: true }));
    clean();
    const a = node('scripts/series.mjs', ['new', 'zz-test-text', '--from', 'Coffee was first drunk in Yemen.', '--count', '3', '--style', 'riso']);
    if (a.status !== 0) problems.push(`text: ${a.out}`);
    else {
      const j = JSON.parse(fs.readFileSync(path.join(S, 'zz-test-text', 'series.json'), 'utf8'));
      if (j.count !== 3 || j.style !== 'riso' || j.source !== 'pasted text') problems.push(`series.json ${JSON.stringify(j)}`);
      if (!/Yemen/.test(fs.readFileSync(path.join(S, 'zz-test-text', 'source.txt'), 'utf8'))) problems.push('source.txt lacks the text');
    }
    const l = node('scripts/series.mjs', ['new', 'zz-test-link', '--from', 'https://example.com/article', '--count', '2']);
    if (l.status !== 0 || !/fetch and read it/.test(fs.readFileSync(path.join(S, 'zz-test-link', 'source.txt'), 'utf8'))) problems.push(`link: ${l.out}`);
    const f = node('scripts/series.mjs', ['new', 'zz-test-file', '--from', 'voices/README.md', '--count', '2']);
    if (f.status !== 0 || !/Chatterbox/.test(fs.readFileSync(path.join(S, 'zz-test-file', 'source.txt'), 'utf8'))) problems.push(`file: ${f.out}`);
    // a reel that says it's part 1 of zz-test-text shows up in status
    const reel = path.resolve('reels/zz-test-text-1');
    fs.mkdirSync(reel, { recursive: true });
    fs.writeFileSync(path.join(reel, 'script.json'), JSON.stringify({ title: 'Part one', series: { name: 'zz-test-text', part: 1, of: 3 }, scenes: [] }));
    const st = node('scripts/series.mjs', ['status', 'zz-test-text']);
    if (!/1 of 3 parts/.test(st.out) || !/zz-test-text-1/.test(st.out)) problems.push(`status: ${st.out}`);
    fs.rmSync(reel, { recursive: true, force: true });
    for (const [args, want] of [[['new', 'zz-test-text', '--from', 'x'], /already exists/], [['new', 'zz-test-x', '--from', 'x', '--count', '1'], /2 to 10/],
      [['new', 'zz-test-x', '--from', 'x', '--style', 'vapor'], /unknown style/], [['new', 'zz-test-x'], /give it a source/]]) {
      const r = node('scripts/series.mjs', args);
      if (r.status === 0 || !want.test(r.out)) problems.push(`${args.join(' ')} → ${r.out.trim()}`);
    }
    clean(); fs.rmSync(path.join(S, 'zz-test-x'), { recursive: true, force: true });
    if (fs.existsSync(S) && !fs.readdirSync(S).length) fs.rmdirSync(S);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['create-reelkit: downloads reelkit into a new folder without git, and refuses a folder that is in use', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-create-')), bin = path.resolve('packages/create-reelkit/index.mjs');
    const r = spawnSync(process.execPath, [bin, 'r', '--ref', 'main', '--skip-setup'], { cwd: tmp, encoding: 'utf8', timeout: 5 * 60e3 });
    const out = (r.stdout || '') + (r.stderr || ''), problems = [];
    if (/couldn't download/.test(out)) { fs.rmSync(tmp, { recursive: true, force: true }); return { ok: true, skip: 'GitHub not reachable' }; }
    if (r.status !== 0) problems.push(`exit ${r.status}: ${out}`);
    for (const f of ['package.json', 'scripts/studio.mjs', 'engine/kit.js']) if (!fs.existsSync(path.join(tmp, 'r', f))) problems.push(`no ${f}`);
    if (fs.existsSync(path.join(tmp, 'r', '.git'))) problems.push('a .git folder came along');
    const again = spawnSync(process.execPath, [bin, 'r', '--skip-setup'], { cwd: tmp, encoding: 'utf8' });
    if (again.status === 0 || !/already exists/.test(again.stderr)) problems.push('a non-empty folder was not refused');
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['footage: sentences, kept ranges and shot cuts from what Whisper and FFmpeg report', () => {
    const W = (w, start, end) => ({ w, start, end });
    const words = [W('Hi.', 0.5, 0.8), W('This', 1.0, 1.2), W('is', 1.2, 1.3), W('the', 1.3, 1.4), W('first', 1.4, 1.8), W('sentence.', 3.5, 4.0), W('And', 4.2, 4.4), W('a', 4.4, 4.5), W('second', 4.5, 4.9), W('one.', 4.9, 6.0)];
    const problems = [];
    const ss = sentences(words);
    // "Hi." is too short to stand alone, so it joins the next sentence
    if (ss.length !== 2 || ss[0][0].w !== 'Hi.' || ss[1][0].w !== 'And') problems.push(`sentences ${JSON.stringify(ss.map(x => x.map(w => w.w).join(' ')))}`);
    const r = keepRanges(ss[0], { gap: 0.35, pad: 0.08 });
    // the 1.7 s pause before "sentence." is cut; the 0.2 s gap after "Hi." stays
    if (r.length !== 2 || r[0][0] !== 0.42 || r[0][1] !== 1.88 || r[1][0] !== 3.42) problems.push(`keep ranges ${JSON.stringify(r)}`);
    // a silence the audio shows inside a word span Whisper stretched over it is cut too
    const r2 = keepRanges([W('first', 1.0, 3.2), W('sentence.', 3.2, 3.8)], { gap: 0.35, pad: 0.08, silences: [[1.6, 2.9]] });
    if (r2.length !== 2 || r2[0][1] !== 1.68 || r2[1][0] !== 2.82) problems.push(`silence inside a stretched word not cut: ${JSON.stringify(r2)}`);
    // but a "silence" a word starts inside is quiet speech: it stays
    const r3 = keepRanges([W('first', 1.0, 2.0), W('quiet', 2.0, 2.3), W('word.', 2.3, 2.8)], { gap: 0.35, pad: 0.08, silences: [[1.5, 2.6]] });
    if (r3.length !== 1 || r3[0][0] !== 0.92 || r3[0][1] !== 2.88) problems.push(`a silence holding the start of a word should be ignored: ${JSON.stringify(r3)}`);
    const cuts = parseCuts('n:0 pts_time:3.136 x\nn:1 pts_time:3.17 x\nn:2 pts_time:14.882', 0.5);
    if (JSON.stringify(cuts) !== '[3.136,14.882]') problems.push(`cuts ${JSON.stringify(cuts)} (a cut 34 ms after another is the same cut)`);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['faces: a still face gets one crop, a moving face is followed, no face is centred, and a cut jumps', () => {
    const samples = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 6;
      // 0–3 s: face steady at x 0.30 (detector jitter ±0.01); 3–6 s: face walks 0.3 → 0.7; 6–10 s: nobody
      const f = t < 3 ? [[0.30 + (i % 2 ? 0.01 : -0.01), 0.4, 0.3, 0.9]] : t < 6 ? [[0.3 + 0.4 * (t - 3) / 3, 0.4, 0.3, 0.9]] : [];
      samples.push([+t.toFixed(3), f]);
    }
    const tr = buildTrack(samples, [3, 6], 10);
    const at = t => { let a = tr[0]; for (const p of tr) if (p[0] <= t) a = p; return a; };
    const problems = [];
    const still = tr.filter(p => p[0] < 3);
    if (new Set(still.map(p => p[1])).size !== 1 || Math.abs(still[0][1] - 0.3) > 0.011) problems.push(`steady shot should be one crop near 0.30: ${JSON.stringify(still)}`);
    if (!(at(4)[1] > 0.38 && at(4)[1] < 0.5 && at(5.2)[1] > at(4)[1])) problems.push(`moving face not followed: ${JSON.stringify([at(4), at(5.2)])}`);
    if (at(8)[1] !== 0.5) problems.push(`no face should centre: ${JSON.stringify(at(8))}`);
    if (!(tr.filter(p => p[0] === 3).length >= 2 && tr.filter(p => p[0] === 6).length >= 2)) problems.push('no jump points at the cuts');
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['talk: footage --talk cuts the pauses out, and voice makes a picture clip that matches the sound', () => {
    if (!sherpaInstalled() || !kokoroInstalled()) return { ok: true, skip: 'Kokoro model not downloaded (npm run doctor -- --fix)' };
    const fx = path.resolve('tests/fixtures/talk'), problems = [];
    fs.rmSync(fx, { recursive: true, force: true });
    // a speaker: Kokoro says two sentences with a 1.2 s pause in the middle of the first
    const spk = path.join(fx, 'speaker'), reel = path.join(fx, 'reel');
    fs.mkdirSync(spk, { recursive: true }); fs.mkdirSync(reel, { recursive: true });
    fs.writeFileSync(path.join(spk, 'script.json'), JSON.stringify({ voice: { provider: 'kokoro' }, scenes: [
      { id: 'a', say: 'Here is the first sentence', pause: 1.2 }, { id: 'b', say: 'about cats.', pause: 0.7 }, { id: 'c', say: 'And here is the second one about dogs.', pause: 0.3 }] }));
    const v = node('scripts/voice.mjs', [spk]); if (v.status !== 0) return { ok: false, detail: v.out };
    const dur = +spawnSync(ffprobePath(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(spk, 'voice.mp3')], { encoding: 'utf8' }).stdout;
    // the camera: red, then a cut to blue at 2 s
    // picture first, then the sound (FFmpeg 6.0 writes silent audio when both happen in one pass with -shortest)
    const src = path.join(fx, 'interview.mp4'), pic = path.join(fx, 'picture.mp4');
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=red:s=640x360:r=30:d=2`, '-f', 'lavfi', '-i', `color=c=blue:s=640x360:r=30:d=${(dur - 2).toFixed(2)}`,
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-c:v', 'libx264', pic]);
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', pic, '-i', path.join(spk, 'voice.mp3'), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', src]);
    fs.writeFileSync(path.join(reel, 'script.json'), JSON.stringify({ title: 'talk' }));
    const f = node('scripts/footage.mjs', [reel, src, '--talk']);
    if (f.status !== 0) return { ok: false, detail: f.out };
    const meta = JSON.parse(fs.readFileSync(path.join(reel, 'footage', 'interview.json'), 'utf8'));
    if (!meta.cuts.some(c => Math.abs(c - 2) < 0.1)) problems.push(`shot cut at 2 s not found: ${JSON.stringify(meta.cuts)}`);
    const sc = JSON.parse(fs.readFileSync(path.join(reel, 'script.json'), 'utf8')).scenes;
    // how Whisper punctuates Kokoro's sentences varies, so the scene count may too; the pauses must go either way
    if (sc.length < 1 || sc.length > 3) problems.push(`${sc.length} scenes, wanted 1 to 3: ${sc.map(s => s.say).join(' | ')}`);
    if (!sc.some(s => s.footage.cut.length >= 2)) problems.push(`no pause cut inside any sentence: ${JSON.stringify(sc.map(s => s.footage.cut))}`);
    const v2 = node('scripts/voice.mjs', [reel]);
    if (v2.status !== 0) return { ok: false, detail: v2.out + `\nsilences ${JSON.stringify(meta.silences)}\nwords ${JSON.stringify(meta.words)}\ncuts ${JSON.stringify(sc.map(s => s.footage.cut))}` };
    const probe = file => +spawnSync(ffprobePath(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout;
    const tl = JSON.parse(fs.readFileSync(path.join(reel, 'timeline.json'), 'utf8'));
    for (const s of tl.scenes) {
      const clip = probe(path.join(reel, 'assets', `${s.id}.talk.mp4`)), len = s.end - s.start;
      if (Math.abs(clip - len) > 0.05) problems.push(`${s.id}: picture ${clip.toFixed(3)}s but sound ${len.toFixed(3)}s`);
      if (!s.words.every(w => w.start >= s.start - 1e-6 && w.end <= s.end + 1e-6)) problems.push(`${s.id}: words outside the scene`);
    }
    if (tl.voice !== 'footage') problems.push(`timeline voice ${tl.voice}`);
    if (!(tl.duration < dur - 0.8)) problems.push(`talk is ${tl.duration}s, source speech ${dur.toFixed(2)}s: the pause should be gone`);
    return { ok: !problems.length, detail: problems.join('\n  ') + '\n' + f.out };
  }],

  ['aac: the sound reelkit encodes finishes on speech that makes FFmpeg 9\'s default AAC search loop forever', () => {
    const out = path.join(os.tmpdir(), `reelkit-aac-${process.pid}.m4a`);
    const r = spawnSync(ffmpegPath(), ['-nostdin', '-y', '-loglevel', 'error', '-i', path.resolve('tests/fixtures/aac-hang.flac'), ...AAC, '-b:a', '192k', '-ar', '48000', out], { timeout: 20000, killSignal: 'SIGKILL' });
    fs.rmSync(out, { force: true });
    return { ok: r.status === 0, detail: r.signal ? `ffmpeg still encoding after 20 s (killed): ${AAC.join(' ')}` : String(r.stderr || '') };
  }],
  ['highlights: ranks the loud, lively stretch first, keeps moments apart and splits run-on sentences', () => {
    const problems = [];
    // a 2-minute recording: a sentence every 3 s, steady at -30 dB, with a shout from 60 to 65 s
    const words = [];
    for (let t = 0; t < 118; t += 3) ['so', 'this', 'is', 'fine.'].forEach((w, k) => words.push({ w: t >= 60 && t < 66 && k === 3 ? 'way!' : w, start: t + k * 0.6, end: t + k * 0.6 + 0.5 }));
    const loud = Array.from({ length: 120 }, (_, t) => t >= 60 && t < 65 ? -12 : -30);
    const cuts = [];
    const top = rank({ words, loud, cuts }, { count: 3, min: 8, max: 15 });
    if (top.length !== 3) problems.push(`${top.length} moments, wanted 3`);
    if (!(top[0].start <= 61 && top[0].end >= 64)) problems.push(`best moment ${top[0].start}–${top[0].end} misses the shout at 60–65 s`);
    if (!top[0].reasons.some(r => /loud moment/.test(r))) problems.push(`no loud reason: ${top[0].reasons}`);
    if (!(top[0].score > top[1].score)) problems.push(`scores ${top.map(m => m.score)}`);
    for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) if (top[i].start < top[j].end && top[j].start < top[i].end) problems.push(`moments ${i + 1} and ${j + 1} overlap`);
    if (top.some(m => m.end - m.start < 8 || m.end - m.start > 15)) problems.push(`lengths ${top.map(m => m.duration)}`);
    // a 30 s stream sentence with no full stops is split at its longest pauses
    const run = Array.from({ length: 30 }, (_, k) => ({ w: 'go', start: k + (k >= 15 ? 0.5 : 0), end: k + 0.6 + (k >= 15 ? 0.5 : 0) }));
    const parts = splitLong([run], { max: 12 });
    if (!(parts.length >= 3 && parts.every(p => p.at(-1).end - p[0].start <= 12))) problems.push(`split: ${parts.map(p => (p.at(-1).end - p[0].start).toFixed(1))}`);
    // loudness in dB per second, and each second judged against its neighbours
    const dB = loudness(new Float32Array(32000).map((_, i) => i < 16000 ? 0.1 : 0));
    if (!(Math.abs(dB[0] + 20) < 0.5 && dB[1] === -90)) problems.push(`loudness ${dB}`);
    const x = excitement(loud);
    if (!(x[62] >= 17 && x[10] === 0)) problems.push(`excitement ${x[62]} ${x[10]}`);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],

  ['highlights: scans a recording, resumes, and makes a picked moment into a reel that voices', () => {
    if (!sherpaInstalled() || !kokoroInstalled()) return { ok: true, skip: 'Kokoro model not downloaded (npm run doctor -- --fix)' };
    const fx = path.resolve('tests/fixtures/highlights'), home = path.join(fx, 'home'), problems = [];
    fs.rmSync(fx, { recursive: true, force: true });
    // a speaker: calm sentences, then an excited stretch that is mixed four times louder
    const spk = path.join(fx, 'speaker'); fs.mkdirSync(spk, { recursive: true });
    const calm = ['The weather was quiet this morning.', 'We walked down to the harbour slowly.', 'Nothing much happened for a while.', 'The boats sat still on the water.'];
    const hype = ['No way, look at that!', 'It jumped right over the wall!', 'Let us go, that was insane!'];
    const later = ['Then we went home for lunch.', 'The afternoon was calm again.', 'We read and had some tea.', 'That was the whole day really.'];
    const scenes = [...calm, ...hype, ...later].map((say, i) => ({ id: `p${i}`, say, pause: 0.6 }));
    fs.writeFileSync(path.join(spk, 'script.json'), JSON.stringify({ voice: { provider: 'kokoro' }, scenes }));
    const v = node('scripts/voice.mjs', [spk]); if (v.status !== 0) return { ok: false, detail: v.out };
    const tl = JSON.parse(fs.readFileSync(path.join(spk, 'timeline.json'), 'utf8'));
    const hs = tl.scenes.find(s => s.id === `p${calm.length}`).start, he = tl.scenes.find(s => s.id === `p${calm.length + hype.length - 1}`).end;
    const src = path.join(fx, 'recording.mp4');
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=gray:s=640x360:r=30:d=${tl.duration.toFixed(2)}`, '-i', path.join(spk, 'voice.mp3'),
      '-filter_complex', `[1:a]volume=0.2,volume=enable='between(t,${hs.toFixed(2)},${he.toFixed(2)})':volume=4[a]`, '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', src]);
    // a separate home folder, sharing the code folder's models so nothing is downloaded again
    fs.mkdirSync(home, { recursive: true });
    fs.symlinkSync(path.resolve('models'), path.join(home, 'models'), process.platform === 'win32' ? 'junction' : 'dir');
    const env = { REELKIT_HOME: home };
    const a = node('scripts/highlights.mjs', [src, '--count', '2', '--min', '4', '--max', '12'], env);
    if (a.status !== 0) return { ok: false, detail: a.out };
    const h = JSON.parse(fs.readFileSync(path.join(home, 'highlights', 'recording', 'highlights.json'), 'utf8'));
    const m1 = h.moments[0];
    if (!(m1.start < he && m1.end > hs)) problems.push(`moment 1 is ${m1.start}–${m1.end}, the excited part ${hs.toFixed(1)}–${he.toFixed(1)}`);
    if (!fs.existsSync(path.join(home, 'out', 'recording-highlights.png'))) problems.push('no contact sheet');
    const b = node('scripts/highlights.mjs', [src, '--count', '2', '--min', '4', '--max', '12'], env);
    if (!/already heard/.test(b.out)) problems.push(`second scan didn't resume:\n${b.out}`);
    const mk = node('scripts/highlights.mjs', ['make', 'recording', '1'], env);
    if (mk.status !== 0) return { ok: false, detail: mk.out };
    const reel = path.join(home, 'reels', 'recording-1'), sc = JSON.parse(fs.readFileSync(path.join(reel, 'script.json'), 'utf8'));
    if (!sc.scenes.length || !sc.scenes.every(s => s.footage?.src === 'footage/moment.mp4' && s.footage.cut.length)) problems.push(`scenes ${JSON.stringify(sc.scenes)}`);
    if (sc.highlight?.moment !== 1) problems.push(`highlight ${JSON.stringify(sc.highlight)}`);
    const again = node('scripts/highlights.mjs', ['make', 'recording', '1'], env);
    if (again.status === 0 || !/already exists/.test(again.out)) problems.push(`made the same reel twice:\n${again.out}`);
    const vv = node('scripts/voice.mjs', ['recording-1'], env);
    if (vv.status !== 0) problems.push(`voice failed:\n${vv.out}`);
    // the studio: the same highlights with their frames, then the recording dropped in, scanned, and a moment made
    const st = node('tests/studio-highlights-check.mjs', [src], env);
    let sj; try { sj = JSON.parse(st.out.trim().split('\n').pop()); } catch { return { ok: false, detail: st.out }; }
    if (!(sj.listed && sj.frame === 200 && sj.sourceOutside === null)) problems.push(`studio shows the CLI's highlights: ${JSON.stringify(sj)}`);
    if (!(sj.scanCode === 0 && sj.name === 'recording-2' && sj.moments >= 1 && sj.source === 206)) problems.push(`studio upload and scan: ${JSON.stringify(sj)}`);
    if (!(sj.again === 'recording-2' && sj.resumed)) problems.push(`the same file again didn't resume: ${JSON.stringify(sj)}`);
    if (!(sj.makeCode === 0 && sj.made && sj.twice === 400)) problems.push(`studio make: ${JSON.stringify(sj)}`);
    return { ok: !problems.length, detail: problems.join('\n  ') + '\n' + a.out };
  }],

  ['kokoro: voices a reel locally with numbers and a phoneme, timed by Whisper', () => {
    if (!sherpaInstalled() || !kokoroInstalled()) return { ok: true, skip: 'Kokoro model not downloaded (npm run doctor -- --fix)' };
    const fx = path.resolve('tests/fixtures/kokoro');
    fs.rmSync(path.join(fx, '.voice-cache'), { recursive: true, force: true });
    const v = node('scripts/voice.mjs', [fx]);
    if (v.status !== 0) return { ok: false, detail: v.out };
    const tl = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8'));
    const words = tl.scenes.flatMap(s => s.words), problems = [];
    if (tl.voice !== 'kokoro') problems.push(`voice ${tl.voice}`);
    if ((v.out.match(/aligned timing/g) || []).length !== 2) problems.push('both scenes should be aligned by Whisper');
    if (words.map(w => w.w).join(' ') !== 'In 1776, reelkit cost $1,200. Welcome to Kaleta.') problems.push(`captions "${words.map(w => w.w).join(' ')}"`);
    if (!words.every((w, i) => w.end > w.start && (i === 0 || w.start >= words[i - 1].start))) problems.push('word times not ordered');
    // "1776" is spoken as four words, so it must take far longer than a short word
    const yr = words[1], inW = words[0];
    if (!(yr.end - yr.start > 2 * (inW.end - inW.start))) problems.push(`1776 spans ${(yr.end - yr.start).toFixed(2)}s, "In" ${(inW.end - inW.start).toFixed(2)}s`);
    return { ok: !problems.length, detail: problems.join('\n  ') + '\n' + v.out };
  }],

  ['languages: a Spanish reel is voiced in Spanish and timed by Whisper; a voice in the wrong language is refused', () => {
    if (!sherpaInstalled() || !kokoroInstalled()) return { ok: true, skip: 'Kokoro model not downloaded (npm run doctor -- --fix)' };
    const fx = path.resolve('tests/fixtures/kokoro-es'), sp = path.join(fx, 'script.json'), orig = fs.readFileSync(sp, 'utf8');
    fs.rmSync(path.join(fx, '.voice-cache'), { recursive: true, force: true });
    const v = node('scripts/voice.mjs', [fx]), problems = [];   // downloads eSpeak NG the first time
    if (v.status !== 0) return { ok: false, detail: v.out };
    const tl = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8')), words = tl.scenes.flatMap(s => s.words);
    if (tl.language !== 'es') problems.push(`timeline language ${tl.language}`);
    if (!/in Spanish/.test(v.out)) problems.push('did not say it voiced in Spanish');
    if ((v.out.match(/aligned timing/g) || []).length !== 2) problems.push('both scenes should be aligned by Whisper (it heard Spanish)');
    if (words.map(w => w.w).join(' ') !== 'Un pulpo tiene tres corazones y la sangre azul. En 1776, nadie lo sabía. ¿Increíble?') problems.push(`captions "${words.map(w => w.w).join(' ')}"`);
    // "1776" is said as four Spanish words (mil setecientos setenta y seis)
    const yr = words.find(w => w.w === '1776,'), en = words.find(w => w.w === 'En');
    if (!yr || !(yr.end - yr.start > 2 * (en.end - en.start))) problems.push('1776 was not spoken in full');
    try {
      fs.writeFileSync(sp, JSON.stringify({ ...JSON.parse(orig), voice: { provider: 'kokoro', kokoro: { voice: 'am_michael' } } }));
      const bad = node('scripts/voice.mjs', [fx]);
      if (bad.status === 0 || !/speaks English, but this reel is in Spanish/.test(bad.out)) problems.push(`English voice on a Spanish reel: ${bad.out.slice(-300)}`);
      fs.writeFileSync(sp, JSON.stringify({ ...JSON.parse(orig), language: 'klingon' }));
      const unk = node('scripts/voice.mjs', [fx]);
      if (unk.status === 0 || !/can't voice "klingon"/.test(unk.out)) problems.push(`unknown language: ${unk.out.slice(-300)}`);
    } finally { fs.writeFileSync(sp, orig); }
    return { ok: !problems.length, detail: problems.join('\n  ') + '\n' + v.out };
  }],

  ['translate: copies a reel for another language without its voice, switches to that language\'s free voice, refuses repeats', () => {
    const problems = [], R = path.resolve('reels'), src = path.join(R, 'zz-test-tr'), dst = path.join(R, 'zz-test-tr-fr');
    const clean = () => [src, dst].forEach(d => fs.rmSync(d, { recursive: true, force: true }));
    clean();
    try {
      fs.mkdirSync(path.join(src, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(src, 'script.json'), JSON.stringify({ title: 'T', voice: { provider: 'chatterbox', chatterbox: { reference: 'voices/me.wav' } }, scenes: [{ id: 'a', say: 'Hello.' }] }));
      for (const f of ['reel.html', 'assets/pic.png', 'voice.mp3', 'timeline.json']) fs.writeFileSync(path.join(src, f), 'x');
      const r = node('scripts/translate.mjs', ['zz-test-tr', '--to', 'french']);
      if (r.status !== 0) return { ok: false, detail: r.out };
      const j = JSON.parse(fs.readFileSync(path.join(dst, 'script.json'), 'utf8'));
      if (j.language !== 'fr' || j.voice.provider !== 'kokoro' || j.voice.kokoro?.voice !== 'ff_siwis' || j.voice.chatterbox) problems.push(`script.json ${JSON.stringify(j)}`);
      if (j.translatedFrom?.reel !== 'zz-test-tr' || j.translated !== false) problems.push('translatedFrom / translated not set');
      if (!fs.existsSync(path.join(dst, 'reel.html')) || !fs.existsSync(path.join(dst, 'assets/pic.png'))) problems.push('reel.html or assets not copied');
      if (fs.existsSync(path.join(dst, 'voice.mp3')) || fs.existsSync(path.join(dst, 'timeline.json'))) problems.push('copied the old voice');
      for (const [args, want] of [[['zz-test-tr', '--to', 'fr'], /already exists/], [['zz-test-tr', '--to', 'en'], /already in English/], [['zz-test-tr', '--to', 'xx'], /can't voice/]]) {
        const b = node('scripts/translate.mjs', args);
        if (b.status === 0 || !want.test(b.out)) problems.push(`${args.join(' ')} → ${b.out.trim()}`);
      }
    } finally { clean(); }
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],

  ['my-voice: keeps a clean 24 kHz take of the consent paragraph, refuses other words, silence-like tones and no --mine', () => {
    if (!sherpaInstalled() || !kokoroInstalled()) return { ok: true, skip: 'Kokoro model not downloaded (npm run doctor -- --fix)' };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-voice-')), para = path.join(tmp, 'para.wav'), tone = path.join(tmp, 'tone.wav');
    // a stand-in speaker: Kokoro reads the paragraph the studio shows
    const k = spawnSync(process.execPath, ['--input-type=module', '-e', `import { kokoro } from './scripts/speech.mjs'; import { PARAGRAPH } from './scripts/myvoice.mjs'; await kokoro(PARAGRAPH, ${JSON.stringify(para)}, { voice: 'bf_emma' });`], { encoding: 'utf8' });
    if (k.status !== 0) return { ok: false, detail: k.stderr };
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=12', tone]);
    const problems = [], V = path.resolve('voices');
    const ok = node('scripts/myvoice.mjs', ['add', para, '--studio', '--name', 'zz-test-ok']);
    if (ok.status !== 0) problems.push(`the paragraph was refused:\n${ok.out}`);
    else {
      const p = spawnSync(ffprobePath(), ['-v', 'error', '-show_entries', 'stream=sample_rate,channels:format=duration', '-of', 'json', path.join(V, 'zz-test-ok.wav')], { encoding: 'utf8' });
      const j = JSON.parse(p.stdout), st = j.streams[0];
      if (st.sample_rate !== '24000' || st.channels !== 1 || !(+j.format.duration <= 30.05)) problems.push(`saved take: ${p.stdout}`);
      const meta = JSON.parse(fs.readFileSync(path.join(V, 'zz-test-ok.json'), 'utf8'));
      if (!(meta.paragraphMatch >= 0.5) || !/studio/.test(meta.consent)) problems.push(`meta ${JSON.stringify(meta)}`);
    }
    const wrong = node('scripts/myvoice.mjs', ['add', path.resolve('reels/sky-blue/voice.mp3'), '--studio', '--name', 'zz-test-wrong']);
    if (wrong.status === 0 || !/couldn't hear the paragraph/.test(wrong.out)) problems.push(`different words were accepted:\n${wrong.out}`);
    const t = node('scripts/myvoice.mjs', ['add', tone, '--mine', '--name', 'zz-test-tone']);
    if (t.status === 0 || !/make out/.test(t.out)) problems.push(`a tone was accepted:\n${t.out}`);
    const nomine = node('scripts/myvoice.mjs', ['add', para, '--name', 'zz-test-nomine']);
    if (nomine.status === 0 || !/--mine/.test(nomine.out)) problems.push('added without --mine');
    for (const f of fs.readdirSync(V).filter(f => f.startsWith('zz-test-'))) fs.rmSync(path.join(V, f));
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['chatterbox: voices a reel locally (numbers as words), timed by Whisper', () => {
    const cached = path.resolve('models/transformers/onnx-community/chatterbox-ONNX/onnx/language_model_q4.onnx_data');
    if (!fs.existsSync(cached)) return { ok: true, skip: 'Chatterbox not downloaded (1.5 GB; it downloads on first use)' };
    const fx = path.resolve('tests/fixtures/chatterbox');
    fs.rmSync(path.join(fx, '.voice-cache'), { recursive: true, force: true });
    const v = node('scripts/voice.mjs', [fx]);
    if (v.status !== 0) return { ok: false, detail: v.out };
    const problems = [];
    if (!/aligned timing/.test(v.out) || /estimated timing/.test(v.out)) problems.push('not every scene was aligned by Whisper');
    const tl = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8'));
    if (tl.voice !== 'chatterbox') problems.push(`voice ${tl.voice}`);
    const w = tl.scenes[0].words.map(x => x.w).join(' ');
    if (w !== 'In 1776, a reel cost $1,200.') problems.push(`captions should keep the written numbers: ${w}`);
    return { ok: !problems.length, detail: problems.join('\n  ') + '\n' + v.out };
  }],
  ['score: score.js renders to the reel\'s exact length, audibly, and the same every time (to rounding)', () => {
    const fx = path.resolve('tests/fixtures/score'), wav = path.join(fx, 'score.wav');
    if (!fs.existsSync(path.join(fx, 'timeline.json'))) { const v = node('scripts/voice.mjs', [fx]); if (v.status !== 0) return { ok: false, detail: v.out }; }
    const pcm = () => { const b = fs.readFileSync(wav); return new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) >> 1); };
    const r1 = node('scripts/score.mjs', [fx]); const p1 = pcm();
    const r2 = node('scripts/score.mjs', [fx]); const p2 = pcm();
    if (r1.status !== 0 || r2.status !== 0) return { ok: false, detail: r1.out + r2.out };
    const tl = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8')), problems = [];
    const d = +spawnSync(ffprobePath(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav], { encoding: 'utf8' }).stdout;
    if (Math.abs(d - tl.duration) > 0.02) problems.push(`score ${d}s, reel ${tl.duration}s`);
    // Chromium's audio thread can round a handful of samples differently (±1 of 32768); anything more is a real difference
    let worst = p1.length === p2.length ? 0 : Infinity; for (let i = 0; i < p1.length && worst < 3; i++) worst = Math.max(worst, Math.abs(p1[i] - p2[i]));
    if (worst > 2) problems.push(`two renders differ (largest sample difference ${worst})`);
    const peak = +(r1.out.match(/peak (-?[\d.]+) dBFS/) || [])[1];
    if (!(peak > -20 && peak < 0)) problems.push(`peak ${peak} dBFS`);
    return { ok: !problems.length, detail: problems.join('\n  ') + '\n' + r1.out };
  }],

  ['mix: the score ducks under the voice and comes back in the pauses', () => {
    if (!sherpaInstalled() || !kokoroInstalled()) return { ok: true, skip: 'Kokoro model not downloaded (npm run doctor -- --fix)' };
    const fx = path.resolve('tests/fixtures/duck'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-'));
    const v = node('scripts/voice.mjs', [fx]); if (v.status !== 0) return { ok: false, detail: v.out };
    const out = path.join(tmp, 'd.mp4');
    // tools get 2 minutes each here, so a stuck step fails with its own name before the test's limit
    const r = spawnSync(process.execPath, ['scripts/render.mjs', fx, '--draft', '--out', out], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL', env: { ...process.env, REELKIT_TOOL_TIMEOUT: '120', REELKIT_STALL_SECONDS: '90' } });
    if (r.status !== 0) { fs.rmSync(tmp, { recursive: true, force: true }); return { ok: false, detail: r.stdout + r.stderr }; }
    const tl = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8'));
    const level = (t0, t1) => { const e = spawnSync(ffmpegPath(), ['-hide_banner', '-ss', String(t0), '-t', String(t1 - t0), '-i', out, '-af', 'bandpass=f=6000:w=60,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; return +(e.match(/mean_volume: (-?[\d.]+) dB/) || [])[1]; };
    const w = tl.scenes[0].words, speaking = level(w[1].start, w[w.length - 2].end);
    const gap = level(tl.scenes[0].words.at(-1).end + 0.7, tl.scenes[1].start - 0.1);
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: gap - speaking >= 3, detail: `tone at ${speaking} dB while speaking, ${gap} dB in the pause (want ≥ 3 dB louder in the pause)` };
  }],

  ['depth: a camera move shifts near pixels and leaves far ones still', () => {
    const fx = path.resolve('tests/fixtures/depth'), as = path.join(fx, 'assets'); fs.mkdirSync(as, { recursive: true });
    const mk = (args, out) => spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', args, '-frames:v', '1', path.join(as, out)], { encoding: 'utf8' });
    mk('color=white:s=1080x1920,drawgrid=w=90:h=1920:t=30:c=black', 'stripes.png');
    mk('color=black:s=1080x1920,drawbox=x=0:y=0:w=540:h=1920:color=white:t=fill', 'stripes-map.png');
    const v = node('scripts/voice.mjs', [fx]); if (v.status !== 0) return { ok: false, detail: v.out };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-')), out = path.join(tmp, 'd.mp4');
    const r = spawnSync(process.execPath, ['scripts/render.mjs', fx, '--draft', '--out', out], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL' });
    if (r.status !== 0) return { ok: false, detail: r.stdout + r.stderr };
    const dur = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8')).duration;
    const row = t => spawnSync(ffmpegPath(), ['-loglevel', 'error', '-ss', String(t), '-i', out, '-frames:v', '1', '-vf', 'crop=iw:1:0:ih/2,format=gray', '-f', 'rawvideo', '-'], { encoding: 'buffer' }).stdout;
    const a = row(0.05), b = row(dur - 0.1), w = a.length;
    fs.rmSync(tmp, { recursive: true, force: true });
    const diff = (x0, x1) => { let d = 0; for (let x = x0; x < x1; x++) d += Math.abs(a[x] - b[x]); return d / (x1 - x0); };
    const near = diff(Math.round(w * 0.08), Math.round(w * 0.42)), far = diff(Math.round(w * 0.6), Math.round(w * 0.92));
    return { ok: near > 15 && far < 3, detail: `mean pixel change: near half ${near.toFixed(1)}, far half ${far.toFixed(1)} (want near > 15, far < 3; the stripes are a third black, so ~30 is a full shift)` };
  }],

  ['depth: npm run depth makes a map the size of the photo', () => {
    const fx = path.resolve('tests/fixtures/depth'), as = path.join(fx, 'assets'), photo = path.join(as, 'scene.png'), map = path.join(as, 'scene.depth.png');
    fs.mkdirSync(as, { recursive: true });
    // a floor that gets nearer towards the foot of the frame, with a box standing on it
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'gradients=s=640x480:c0=0x87ceeb:c1=0x2e8b57:x0=0:y0=0:x1=0:y1=480,drawbox=x=260:y=220:w=120:h=160:color=0x8b4513:t=fill', '-frames:v', '1', photo]);
    fs.rmSync(map, { force: true });
    const html = path.join(fx, 'reel.html'), orig = fs.readFileSync(html, 'utf8');
    fs.writeFileSync(html, orig + '\n<!-- <canvas data-depth="assets/scene.png"> -->');
    const r = node('scripts/depth.mjs', [fx]);
    fs.writeFileSync(html, orig);
    if (r.status !== 0 || !fs.existsSync(map)) return { ok: false, detail: r.out };
    const size = spawnSync(ffprobePath(), ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', map], { encoding: 'utf8' }).stdout.trim();
    return { ok: size === '640,480', detail: `map ${size}, want 640,480\n${r.out}` };
  }],

  ['cutout: npm run cutout finds the subject: it stays opaque, the background goes transparent', () => {
    const fx = path.resolve('tests/fixtures/cutout'), as = path.join(fx, 'assets');
    fs.mkdirSync(as, { recursive: true });
    const photo = path.join(as, 'subject.png');
    // a dark figure (head and body) standing on a soft sky-to-grass gradient
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'gradients=s=640x480:c0=0x9fd3f0:c1=0x5f9b48:x0=0:y0=0:x1=0:y1=480,drawbox=x=280:y=170:w=80:h=230:color=0x2b2b33:t=fill,drawbox=x=295:y=110:w=50:h=60:color=0xd8a07a:t=fill', '-frames:v', '1', photo]);
    fs.rmSync(path.join(as, 'subject.cutout.png'), { force: true });
    const r = node('scripts/cutout.mjs', [fx]);
    const cut = path.join(as, 'subject.cutout.png');
    if (r.status !== 0 || !fs.existsSync(cut)) return { ok: false, detail: r.out };
    const alpha = (x, y) => spawnSync(ffmpegPath(), ['-loglevel', 'error', '-i', cut, '-vf', `crop=8:8:${x}:${y},scale=1:1,format=rgba`, '-f', 'rawvideo', '-'], { encoding: 'buffer' }).stdout[3];
    const fig = alpha(316, 250), corner = alpha(20, 20), ground = alpha(560, 440);
    return { ok: fig > 200 && corner < 40 && ground < 40, detail: `alpha: figure ${fig} (want > 200), sky corner ${corner}, ground ${ground} (want < 40)\n${r.out}` };
  }],
  ['upscale: a small photo gets a sharper copy that serve sends in its place; big photos and transparent graphics are left alone', () => {
    const fx = path.resolve('tests/fixtures/upscale'), as = path.join(fx, 'assets'), rel = 'tests/fixtures/upscale/assets/';
    fs.rmSync(as, { recursive: true, force: true }); fs.mkdirSync(as, { recursive: true }); fs.rmSync(path.join(fx, 'script.json'), { force: true });
    const mk = (src, out) => spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-frames:v', '1', path.join(as, out)]);
    mk('testsrc2=s=120x200', 'small.jpg'); mk('testsrc2=s=1080x1920', 'big.jpg'); mk('color=red@0.5:s=60x60,format=rgba', 'logo.png');
    const dims = f => spawnSync(ffprobePath(), ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim();
    const problems = [];
    let r = node('scripts/upscale.mjs', [fx]);
    if (r.status !== 0) return { ok: false, detail: r.out };
    const up = path.join(as, 'small.up.jpg');
    if (!fs.existsSync(up)) problems.push('no small.up.jpg');
    else if (dims(up) !== '480,800') problems.push(`small.up.jpg is ${dims(up)}, want 480,800 (4× of 120×200)`);
    for (const f of ['big.up.jpg', 'logo.up.jpg']) if (fs.existsSync(path.join(as, f))) problems.push(`${f} should not exist`);
    const served = () => JSON.parse(spawnSync(process.execPath, ['tests/upscale-serve.mjs', rel + 'small.jpg', rel + 'big.jpg'], { encoding: 'utf8' }).stdout || '{}');
    let s = served();
    if (s[rel + 'small.jpg']?.bytes !== fs.statSync(up).size) problems.push(`serve sent ${s[rel + 'small.jpg']?.bytes} bytes for small.jpg, want the copy's ${fs.statSync(up).size}`);
    if (s[rel + 'big.jpg']?.bytes !== fs.statSync(path.join(as, 'big.jpg')).size) problems.push('serve changed big.jpg');
    // a newer photo: its copy is stale, so the original is served until upscale runs again
    const later = new Date(Date.now() + 5000); fs.utimesSync(path.join(as, 'small.jpg'), later, later);
    s = served();
    if (s[rel + 'small.jpg']?.bytes !== fs.statSync(path.join(as, 'small.jpg')).size) problems.push('a stale copy was served');
    fs.writeFileSync(path.join(fx, 'script.json'), JSON.stringify({ upscale: false }));
    r = node('scripts/upscale.mjs', [fx]);
    fs.rmSync(path.join(fx, 'script.json'), { force: true });
    if (r.status !== 0 || fs.existsSync(up)) problems.push('"upscale": false did not remove the copy');
    return { ok: !problems.length, detail: problems.join('\n') + '\n' + r.out };
  }],
  ['gl transitions: render blends the two scenes mid-way, and check rejects unknown names with a suggestion', () => {
    const fx = path.resolve('tests/fixtures/gl');
    const v = node('scripts/voice.mjs', [fx]); if (v.status !== 0) return { ok: false, detail: v.out };
    const tl = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8')), b = tl.scenes[1].start;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-')), out = path.join(tmp, 'g.mp4');
    const r = spawnSync(process.execPath, ['scripts/render.mjs', fx, '--draft', '--from', String(b - 0.3), '--to', String(b + 1.3), '--out', out], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL' });
    if (r.status !== 0) return { ok: false, detail: r.stdout + r.stderr };
    // share of red (scene B's background) pixels in the frame, sampled small
    const red = t => { const px = spawnSync(ffmpegPath(), ['-loglevel', 'error', '-ss', String(t), '-i', out, '-frames:v', '1', '-vf', 'scale=54:96,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' }).stdout;
      let n = 0; for (let i = 0; i < px.length; i += 3) if (px[i] > 150 && px[i + 1] < 90 && px[i + 2] < 90) n++; return n / (px.length / 3); };
    const before = red(0.1), mid = red(0.3 + 0.62), after = red(1.5);
    fs.rmSync(tmp, { recursive: true, force: true });
    const problems = [];
    if (!(before < 0.02 && after > 0.85)) problems.push(`red share before ${before.toFixed(2)}, after ${after.toFixed(2)}`);
    if (!(mid > 0.1 && mid < 0.9)) problems.push(`mid-transition red share ${mid.toFixed(2)}: should be a blend of both scenes`);
    const html = path.join(fx, 'reel.html'), orig = fs.readFileSync(html, 'utf8');
    fs.writeFileSync(html, orig.replace('gl:InkBleed', 'gl:InkBled'));
    const c = node('scripts/check.mjs', [fx]);
    fs.writeFileSync(html, orig);
    if (c.status === 0 || !c.out.includes('unknown transition "gl:InkBled"') || !c.out.includes('gl:InkBleed')) problems.push('check should fail on gl:InkBled and suggest gl:InkBleed:\n' + c.out);
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],

  ['16:9: voices at 1920x1080, keeps phoneme words written, passes the check, renders wide at the target loudness', () => {
    const fx = path.resolve('tests/fixtures/wide'), problems = [];
    // a quiet tone as music, so the final loudness pass has real work to do (about -30 LUFS in, -14 out)
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=f=330:d=6,volume=-28dB', '-ac', '2', path.join(fx, 'music.wav')]);
    fs.rmSync(path.join(fx, '.voice-cache'), { recursive: true, force: true });
    const v = node('scripts/voice.mjs', [fx]);
    if (v.status !== 0) return { ok: false, detail: v.out };
    const tl = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8'));
    if (tl.width !== 1920 || tl.height !== 1080) problems.push(`timeline ${tl.width}x${tl.height}`);
    const words = tl.scenes[0].words.map(w => w.w).join(' ');
    if (words !== 'Welcome to Kaleta today.') problems.push(`words "${words}"`);
    const c = node('scripts/check.mjs', [fx]);
    if (c.status !== 0) problems.push('check failed:\n' + c.out);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-')), out = path.join(tmp, 'w.mp4');
    const r = spawnSync(process.execPath, ['scripts/render.mjs', fx, '--draft', '--out', out], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL' });
    if (r.status !== 0) return { ok: false, detail: problems.join('\n') + r.stdout + r.stderr };
    const size = spawnSync(ffprobePath(), ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout.trim().replace(/,+$/, '');
    if (size !== '960,540') problems.push(`draft size ${size}, wanted 960,540`);
    const e = spawnSync(ffmpegPath(), ['-hide_banner', '-nostats', '-i', out, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const lufs = +(e.slice(e.lastIndexOf('Summary:')).match(/I:\s+(-?[\d.]+) LUFS/) || [])[1];
    if (!(Math.abs(lufs + 14) <= 1)) problems.push(`loudness ${lufs} LUFS, wanted -14 ±1`);
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],

  ['pronounce: the voice gets the replacement, captions keep the written words', () => {
    const fx = path.resolve('tests/fixtures/pronounce');
    fs.rmSync(path.join(fx, '.voice-cache'), { recursive: true, force: true });
    const r = node('scripts/voice.mjs', [fx, '--provider', 'none']);
    if (r.status !== 0) return { ok: false, detail: r.out };
    const sc = JSON.parse(fs.readFileSync(path.join(fx, 'timeline.json'), 'utf8')).scenes[0];
    const got = sc.words.map(w => w.w).join(' '), want = 'Welcome to Kaleta. Visit example.com.';
    const ordered = sc.words.every((w, i) => w.end > w.start && (i === 0 || w.start >= sc.words[i - 1].end - 1e-6));
    // 9 spoken words take longer than the 5 written ones would: the last word must end late in the clip
    const lastEnd = sc.words[sc.words.length - 1].end;
    return { ok: got === want && ordered && lastEnd > 2.5, detail: `words "${got}" (want "${want}"), ordered ${ordered}, last word ends ${lastEnd}s` };
  }],

  ['clips: every rendered frame shows its exact source frame', () => {
    const fx = path.resolve('tests/fixtures/clip'), vid = path.join(fx, 'assets', 'ramp.webm');
    fs.mkdirSync(path.dirname(vid), { recursive: true });
    // 4 s at 30 fps; frame N has brightness (N * 8) mod 256, so one frame of lag is visible
    if (!fs.existsSync(vid)) {
      const g = spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x568:r=30:d=4,format=gray,geq=lum=mod(N*8\\,256)',
        '-c:v', 'libvpx-vp9', '-lossless', '1', '-g', '10', vid], { encoding: 'utf8' });
      if (g.status !== 0) return { ok: false, detail: 'could not make ramp.webm: ' + g.stderr };
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-')), out = path.join(tmp, 'f.mp4');
    const from = 0.5, n = 8; // data-from=1: scene time t shows source time 1 + t
    const r = spawnSync(process.execPath, ['scripts/render.mjs', fx, '--draft', '--fps', '30', '--from', String(from), '--to', String(from + n / 30), '--out', out], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL' });
    if (r.status !== 0) return { ok: false, detail: r.stdout + r.stderr };
    const raw = spawnSync(ffmpegPath(), ['-loglevel', 'error', '-i', out, '-vf', 'crop=4:4:iw/2:ih/2,scale=1:1,format=gray', '-f', 'rawvideo', '-'], { encoding: 'buffer' }).stdout;
    fs.rmSync(tmp, { recursive: true, force: true });
    const problems = [];
    for (let i = 0; i < n; i++) {
      const want = (Math.round((1 + from + i / 30) * 30) * 8) % 256, got = raw[i];
      if (got == null || Math.abs(got - want) > 3) problems.push(`frame ${i}: brightness ${got}, source frame wants ${want}`);
    }
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['render: a 1 s draft is standard yuv420p, limited range, bt709', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-')), out = path.join(tmp, 'clip.mp4');
    const r = spawnSync(process.execPath, ['scripts/render.mjs', 'airplane-food', '--draft', '--from', '0', '--to', '1', '--out', out], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL' });
    if (r.status !== 0) return { ok: false, detail: r.stdout + r.stderr };
    const p = spawnSync(ffprobePath(), ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=pix_fmt,color_range,color_space', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout.trim().replace(/,+$/, '');
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: p === 'yuv420p,tv,bt709', detail: `ffprobe: ${p} (wanted yuv420p,tv,bt709)` };
  }],

  ['example reel passes the self-check', () => expectRun(node('scripts/check.mjs', ['airplane-food']), { exit: 0 })],

  ['design rules: each banned pattern fails for its own reason, controls pass', () => expectRun(node('scripts/check.mjs', [path.resolve('tests/fixtures/rules')]), {
    exit: 2,
    expect: [
      'data-ease="out" on a moving "rise" entrance',
      '.card-x: CSS transition in an inline <style>',
      '@keyframes wobble: CSS keyframe animation',
      'inline CSS animation',
      '"Game changer": all-caps centred text on a colour gradient',
      '5 errors',
    ],
    forbid: [/Pattern ok.*all-caps/, /Vignette ok.*all-caps/],
  })],

  ['taste: a reel slower than its references gets a pacing warning', () => expectRun(node('scripts/check.mjs', ['airplane-food', '--taste', path.resolve('tests/fixtures/taste-fast')]), {
    exit: 0, expect: ['slower than the', 'they show something new every 0.8s', 'taste "'],
  })],

  ['canvas scene: measured motion overrides the attribute lint, and a silent mix skips the loudness pass (#95)', () => {
    const fx = path.resolve('tests/fixtures/canvas'), problems = [];
    const v = node('scripts/voice.mjs', [fx]); if (v.status !== 0) return { ok: false, detail: v.out };
    // the scene animates only from a Reel.on hook: no "frozen" or "dead air" warning, a note instead
    const c = expectRun(node('scripts/check.mjs', [fx]), { exit: 0, expect: ['motion: sky ok', 'measured motion is ok', '0 warnings'], forbid: [/⚠ \[sky\] nothing animates/, /⚠ \[sky\] dead air/] });
    if (!c.ok) problems.push('check:\n' + c.detail);
    // a silent music bed: the mix is built, but loudnorm measures -inf and has nothing to normalise
    spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '6', path.join(fx, 'music.wav')]);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-')), out = path.join(tmp, 'c.mp4');
    const r = spawnSync(process.execPath, ['scripts/render.mjs', fx, '--draft', '--out', out], { encoding: 'utf8', timeout: 8 * 60e3, killSignal: 'SIGKILL' });
    const ro = (r.stdout || '') + (r.stderr || '');
    if (r.status !== 0 || !fs.existsSync(out)) problems.push(`render exit ${r.status}:\n${ro}`);
    else if (!/loudness pass skipped: the mix is silent/.test(ro)) problems.push('render did not say why the loudness pass was skipped:\n' + ro);
    fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(path.join(fx, 'music.wav'), { force: true });
    return { ok: !problems.length, detail: problems.join('\n  ') };
  }],
  ['skipped word: a voiced word with a near-zero length in the timings is flagged by check', () => {
    const fx = path.resolve('tests/fixtures/canvas'), tp = path.join(fx, 'timeline.json');
    const v = node('scripts/voice.mjs', [fx]); if (v.status !== 0) return { ok: false, detail: v.out };
    const tl = JSON.parse(fs.readFileSync(tp, 'utf8'));
    const clean = expectRun(node('scripts/check.mjs', [fx]), { exit: 0, forbid: [/the voice probably skipped it/] });
    // as if a hosted voice had dropped "drawn" (5 letters) and left 35 ms for it
    tl.voice = 'elevenlabs'; const w = tl.scenes[0].words.find(x => x.w === 'drawn'); w.end = w.start + 0.035;
    fs.writeFileSync(tp, JSON.stringify(tl));
    const hit = expectRun(node('scripts/check.mjs', [fx]), { exit: 0, expect: ['"drawn" lasts 0.035s: the voice probably skipped it'] });
    node('scripts/voice.mjs', [fx]);
    return { ok: clean.ok && hit.ok, detail: (clean.ok ? '' : 'estimated timings were flagged:\n' + clean.detail) + (hit.ok ? '' : hit.detail) };
  }],
  ['ref: measures cuts, colours and loudness, and keeps hand-written notes', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-test-'));
    const vid = path.join(tmp, 'three-shots.mp4'), taste = path.join(tmp, 'taste');
    // white, black, blue: one second each, with a tone, so cuts land at exactly 1s and 2s
    const f = spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error',
      ...['white', 'black', '0x2050c0'].flatMap(c => ['-f', 'lavfi', '-i', `color=c=${c}:s=360x640:d=1:r=30`]),
      '-f', 'lavfi', '-i', 'sine=f=440:d=3', '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0[v]', '-map', '[v]', '-map', '3',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', vid], { encoding: 'utf8' });
    if (f.status !== 0) return { ok: false, detail: 'could not make the test video: ' + f.stderr };
    const r1 = node('scripts/ref.mjs', [taste, vid]);
    const mf = path.join(taste, 'refs', 'three-shots.metrics.json');
    if (r1.status !== 0 || !fs.existsSync(mf)) return { ok: false, detail: r1.out };
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    const near = (hex, rgb) => { const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return Math.hypot(...v.map((x, i) => x - rgb[i])) < 40; };
    const problems = [];
    if (JSON.stringify(m.cuts) !== '[1,2]') problems.push(`cuts ${JSON.stringify(m.cuts)}, wanted [1,2]`);
    if (m.shots !== 3 || m.avgShot !== 1) problems.push(`shots ${m.shots}, avgShot ${m.avgShot}`);
    if (!(m.motion < 0.01)) problems.push(`motion ${m.motion} for still shots, wanted < 0.01`);
    if (m.beats.length !== 0 || m.pace !== 1) problems.push(`beats ${JSON.stringify(m.beats)}, pace ${m.pace}: still shots have no beats, pace = shot length`);
    if (!m.palette.some(h => near(h, [255, 255, 255])) || !m.palette.some(h => near(h, [0, 0, 0])) || !m.palette.some(h => near(h, [32, 80, 192]))) problems.push(`palette ${m.palette}`);
    if (typeof m.lufs !== 'number') problems.push('no loudness');
    if (!fs.existsSync(path.join(taste, 'refs', 'three-shots.sheet.jpg'))) problems.push('no contact sheet');
    // notes outside the measured block survive a re-measure
    const md = path.join(taste, 'taste.md');
    fs.appendFileSync(md, '\nMY NOTE: keep the hold on the logo.\n');
    const r2 = node('scripts/ref.mjs', [taste]);
    const text = fs.readFileSync(md, 'utf8');
    if (r2.status !== 0) problems.push('re-measure failed: ' + r2.out);
    if (!text.includes('MY NOTE: keep the hold on the logo.')) problems.push('re-measure dropped the hand-written note');
    if ((text.match(/measured:start/g) || []).length !== 1) problems.push('measured block duplicated');
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: !problems.length, detail: problems.join('\n  ') + '\n' + r1.out };
  }],
];

let failed = 0;
const tty = process.stdout.isTTY;
const only = process.argv[2]; // npm test -- highlights runs only the cases whose name contains it ("talk|highlights": either)
for (const [name, fn] of cases.filter(([n]) => !only || only.split('|').some(o => n.includes(o)))) {
  if (!tty) console.log(`… ${name}`); // in CI, a case that hangs is the last one named
  const t0 = Date.now();
  const { ok, detail, skip } = fn();
  console.log(`${skip ? '–' : ok ? '✓' : '✗'} ${name}${skip ? ` (skipped: ${skip})` : ''}${tty ? '' : ` (${((Date.now() - t0) / 1000).toFixed(1)}s)`}`);
  if (!ok) { failed++; console.log(detail.split('\n').map(l => '    ' + l).join('\n')); }
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
