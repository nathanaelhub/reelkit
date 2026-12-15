// serve() sends a photo's upscaled copy in its place: prints what each asked-for file came back as
import { serve } from '../scripts/lib.mjs';
const s = await serve();
const out = {};
for (const f of process.argv.slice(2)) {
  const r = await fetch(s.url(f));
  out[f] = { status: r.status, type: r.headers.get('content-type'), bytes: (await r.arrayBuffer()).byteLength };
}
console.log(JSON.stringify(out));
s.srv.close();
