#!/usr/bin/env node
// Upscaling for small photos: Swin2SR (Apache-2.0, real-world ×4 model, which also cleans up JPEG blockiness), run
// locally through transformers.js. A photo the reel shows that a full frame would blow up by more than 25% gets a
// sharper copy, assets/photo.up.jpg, sized to cover the frame with room for camera moves. reel.html and the photo stay
// as they are: when the reel asks for photo.jpg, reelkit serves photo.up.jpg in its place (lib.mjs, serve).
//   npm run upscale -- <reel>            photos that need it and have no copy yet (or an older one than the photo)
//   npm run upscale -- <reel> --force    redo them all
// check, render and preview run this for you. "upscale": false in script.json turns it off (and removes the copies).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, reelDir, die, run, ffmpegPath, ffprobePath, readJSON, shown, upscaledOf, freshSource } from './lib.mjs';
import { MODELS } from './speech.mjs';

export const UPSCALE_MODEL = 'Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr';
const FACTOR = 4;          // what the model does
const NEEDS = 1.25;        // upscale when a full frame would blow the photo up by more than this
const ROOM = 1.15;         // the copy covers the frame this much over, for push-ins and pans
const MAX_PIXELS = 4e6;    // bigger photos would take minutes, and rarely need it
const TILE = 192, PAD = 16; // one pass over a whole photo slows down sharply as it grows; tiles keep it linear

// the photos reel.html shows, by attribute (data-depth-map is a map, not a photo)
export function photoRefs(dir) {
  const html = path.join(dir, 'reel.html'); if (!fs.existsSync(html)) return [];
  const src = fs.readFileSync(html, 'utf8'), out = new Set();
  const add = ref => { if (/^[a-z]+:|^\/\//i.test(ref)) return; const f = path.resolve(dir, ref.split(/[?#]/)[0]); if (upscaledOf(f) && f.startsWith(dir + path.sep)) out.add(f); };
  for (const m of src.matchAll(/\s(?:src|data-depth|data-cutout)="([^"]+)"/g)) add(m[1]);
  for (const m of src.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) add(m[1]);
  return [...out];
}

function frameOf(dir) {
  const tl = path.join(dir, 'timeline.json'), sc = path.join(dir, 'script.json');
  const t = fs.existsSync(tl) ? readJSON(tl) : fs.existsSync(sc) ? readJSON(sc) : {};
  return { W: t.width || 1080, H: t.height || 1920 };
}

export function upscaleOn(dir) {
  const sc = path.join(dir, 'script.json');
  return !(fs.existsSync(sc) && readJSON(sc).upscale === false);
}

function probe(file) {
  const out = run(ffprobePath(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,pix_fmt', '-of', 'json', file]);
  const s = JSON.parse(out).streams?.[0] || {};
  return { w: +s.width || 0, h: +s.height || 0, alpha: /^(rgba|bgra|argb|abgr|ya|yuva|gbrap|pal8)/.test(s.pix_fmt || '') };
}

// what a photo needs: { scale } to cover the frame, or { skip } with the reason
export function plan(file, { W, H }) {
  const { w, h, alpha } = probe(file);
  if (!w || !h) return { skip: 'unreadable' };
  if (alpha) return { skip: 'transparent' };
  const scale = Math.max(W / w, H / h);
  if (scale <= NEEDS) return { skip: 'big enough', scale };
  if (w * h > MAX_PIXELS) return { skip: 'too big to upscale quickly', scale };
  return { w, h, scale, out: Math.min(FACTOR, scale * ROOM) };
}

export function upscaleTargets(dir) {
  const frame = frameOf(dir);
  return photoRefs(dir).filter(f => fs.existsSync(f)).map(photo => ({ photo, up: upscaledOf(photo), ...plan(photo, frame) }));
}

let up = null;
async function model() {
  if (up) return up;
  const { pipeline, env } = await import('@huggingface/transformers');
  env.cacheDir = path.join(MODELS, 'transformers');
  // the GPU is about twice as fast on Apple silicon; elsewhere (and if it fails) the CPU
  const device = process.env.REELKIT_UPSCALE_DEVICE || (process.platform === 'darwin' && process.arch === 'arm64' ? 'webgpu' : 'cpu');
  if (device !== 'cpu') {
    try { up = await pipeline('image-to-image', UPSCALE_MODEL, { dtype: 'fp32', device }); return up; } catch {}
  }
  up = await pipeline('image-to-image', UPSCALE_MODEL, { dtype: 'fp32' });
  return up;
}

export async function makeUpscaled(photo, out, size, onTile = () => {}) {
  const { RawImage } = await import('@huggingface/transformers');
  const sr = await model();
  const im = (await RawImage.read(photo)).rgb(), W = im.width, H = im.height, S = FACTOR;
  const big = new Uint8ClampedArray(W * S * H * S * 3);
  const tiles = Math.ceil(W / TILE) * Math.ceil(H / TILE); let n = 0;
  for (let y0 = 0; y0 < H; y0 += TILE) for (let x0 = 0; x0 < W; x0 += TILE) {
    const x1 = Math.min(W, x0 + TILE), y1 = Math.min(H, y0 + TILE);
    // each tile is upscaled with a margin and the margin is dropped, so no seams show
    const cx0 = Math.max(0, x0 - PAD), cy0 = Math.max(0, y0 - PAD), cx1 = Math.min(W, x1 + PAD), cy1 = Math.min(H, y1 + PAD);
    let r = await sr(await im.crop([cx0, cy0, cx1 - 1, cy1 - 1]));
    r = (Array.isArray(r) ? r[0] : r).rgb();
    for (let y = y0 * S; y < y1 * S; y++) {
      const sy = y - cy0 * S, row = y * W * S;
      for (let x = x0 * S; x < x1 * S; x++) {
        const si = (sy * r.width + x - cx0 * S) * 3, di = (row + x) * 3;
        big[di] = r.data[si]; big[di + 1] = r.data[si + 1]; big[di + 2] = r.data[si + 2];
      }
    }
    onTile(++n, tiles);
  }
  const tmp = out.replace(/\.jpg$/, '.raw.png');
  await new RawImage(big, W * S, H * S, 3).save(tmp);
  run(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', tmp, '-vf', `scale=${size.w}:${size.h}:flags=lanczos`, '-q:v', '2', out]);
  fs.rmSync(tmp, { force: true });
}

export async function ensureUpscaled(dir, { force = false, log = console.log } = {}) {
  const refs = photoRefs(dir);
  if (!upscaleOn(dir)) {
    let n = 0;
    for (const f of refs) { const u = upscaledOf(f); if (u && fs.existsSync(u)) { fs.rmSync(u); n++; } }
    if (n) log(`  upscale is off ("upscale": false): removed ${n} upscaled cop${n > 1 ? 'ies' : 'y'}`);
    return 0;
  }
  const todo = upscaleTargets(dir).filter(t => {
    if (t.skip) { if (fs.existsSync(t.up) && freshSource(t.photo) === t.photo) fs.rmSync(t.up); return false; } // the photo was replaced by a bigger one
    return force || freshSource(t.photo) === t.photo;
  });
  for (const t of todo) {
    const t0 = Date.now(), size = { w: 2 * Math.round(t.w * t.out / 2), h: 2 * Math.round(t.h * t.out / 2) };
    log(`  upscaling ${shown(t.photo)}: ${t.w}×${t.h} → ${size.w}×${size.h} (a full frame would blow it up ${t.scale.toFixed(1)}×)`);
    let last = 0;
    await makeUpscaled(t.photo, t.up, size, (n, of) => { const pct = Math.floor(100 * n / of); if (pct >= last + 25 && n < of) { last = pct - (pct % 25); log(`    ${last}%`); } });
    log(`  upscaled: ${shown(t.up)} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
  if (todo.length && up) { try { await up.dispose(); } catch {} up = null; }
  return todo.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs();
  const dir = reelDir(args._[0]);
  if (!fs.existsSync(path.join(dir, 'reel.html'))) die(`no reel.html in ${shown(dir)}`);
  const n = await ensureUpscaled(dir, { force: !!args.force });
  if (!upscaleOn(dir)) console.log('✓ upscale is off for this reel ("upscale": false in script.json)');
  else console.log(n ? `✓ ${n} photo${n > 1 ? 's' : ''} upscaled` : '✓ photos up to date (none need upscaling, or their copies are fresh)');
}
