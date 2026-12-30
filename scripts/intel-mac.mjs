// Intel Macs: onnxruntime-node (it runs Whisper, depth maps, cut-outs and upscaling through transformers.js) stopped
// shipping macOS x64 builds after 1.23, so on an Intel Mac the version transformers.js asks for has nothing to load.
// 1.23.2 still has one and runs every model reelkit uses. This puts it in place of the newer one, on Intel Macs only:
// pack-mcpb.mjs does it for the Intel extension, and npm run doctor -- --fix does it for a terminal install. A later
// npm install brings the newer one back, and doctor says so.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const INTEL_ORT = '1.23.2';
export const isIntelMac = () => process.platform === 'darwin' && process.arch === 'x64';

// true when onnxruntime-node in this folder has an Intel Mac build to load
export function intelOrtOK(root) {
  const bin = path.join(root, 'node_modules', 'onnxruntime-node', 'bin');
  if (!fs.existsSync(bin)) return false;
  return fs.readdirSync(bin).some(napi => fs.existsSync(path.join(bin, napi, 'darwin', 'x64')));
}

// npm pack checks each tarball against the registry's integrity hash
function unpack(spec, into, tmp) {
  const r = spawnSync('npm', ['pack', spec, '--silent', '--pack-destination', tmp], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`npm pack ${spec} failed:\n${r.stderr}`);
  const tgz = path.join(tmp, r.stdout.trim().split('\n').pop());
  const x = fs.mkdtempSync(path.join(tmp, 'x-'));
  const t = spawnSync('tar', ['-xzf', tgz, '-C', x]);
  if (t.status !== 0) throw new Error(`can't unpack ${spec}`);
  fs.rmSync(into, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(into), { recursive: true });
  fs.renameSync(path.join(x, 'package'), into);
}

// put onnxruntime-node 1.23.2 (with its own onnxruntime-common) in root's node_modules; returns true if it changed
export function useIntelOrt(root, { log = console.log } = {}) {
  if (intelOrtOK(root)) return false;
  const ort = path.join(root, 'node_modules', 'onnxruntime-node');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reelkit-ort-'));
  try {
    log(`  onnxruntime-node ${INTEL_ORT}: the newest version with an Intel Mac build`);
    unpack(`onnxruntime-node@${INTEL_ORT}`, ort, tmp);
    unpack(`onnxruntime-common@${INTEL_ORT}`, path.join(ort, 'node_modules', 'onnxruntime-common'), tmp);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  if (!intelOrtOK(root)) throw new Error(`onnxruntime-node ${INTEL_ORT} has no Intel Mac build either`);
  return true;
}
