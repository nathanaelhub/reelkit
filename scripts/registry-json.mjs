// Writes server.json, reelkit's entry on the official MCP Registry (registry.modelcontextprotocol.io), for a release:
//   node scripts/registry-json.mjs <tag> <folder with that release's .mcpb files> [--out server.json]
// One package per .mcpb, pointing at the file on the GitHub release, with the SHA-256 of the file as it is hosted
// (apps check it before installing). The registry workflow (.github/workflows/registry.yml) runs this on the files it
// downloads from the release and then publishes; server.json isn't committed, because its hashes change each release.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from './lib.mjs';
import { REPO, SERVER_NAME, DESCRIPTION, ICON_URL } from './listing.mjs';

const args = parseArgs();
const [tag, dir] = args._ || [];
if (!/^v\d+\.\d+\.\d+$/.test(tag || '') || !dir || !fs.existsSync(dir)) {
  console.error('usage: node scripts/registry-json.mjs <tag, e.g. v0.15.0> <folder with the release\'s .mcpb files> [--out server.json]');
  process.exit(1);
}
const version = tag.slice(1);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.mcpb')).sort();
const wrong = files.filter(f => !f.startsWith(`reelkit-${version}-`));
if (!files.length || wrong.length) {
  console.error(files.length ? `these aren't ${tag}'s files: ${wrong.join(', ')}` : `no .mcpb files in ${dir}`);
  process.exit(1);
}
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex');
const server = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
  name: SERVER_NAME,
  title: 'reelkit',
  description: DESCRIPTION,
  version,
  websiteUrl: `https://github.com/${REPO}#readme`,
  repository: { url: `https://github.com/${REPO}`, source: 'github', id: '1444422366' },
  icons: [{ src: ICON_URL, mimeType: 'image/png', sizes: ['512x512'] }],
  packages: files.map(f => ({
    registryType: 'mcpb',
    identifier: `https://github.com/${REPO}/releases/download/${tag}/${f}`,
    version,
    fileSha256: sha256(f),
    transport: { type: 'stdio' },
  })),
};
const out = args.out || 'server.json';
fs.writeFileSync(out, JSON.stringify(server, null, 2) + '\n');
console.log(`✓ ${out}: ${SERVER_NAME} ${version}, ${files.join(', ')}`);
