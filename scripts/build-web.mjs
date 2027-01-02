import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'src/web-build.json'), 'utf8'));
function pathInRepo(path) {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (!rel || rel === '..' || rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) || isAbsolute(rel)) {
    throw new Error('Invalid build path: ' + path);
  }
  return full;
}
const read = path => readFileSync(pathInRepo(path), 'utf8');
const used = new Set();
const output = read(manifest.template).replace(/\{\{PULLUP:([a-z-]+)\}\}/g, (_, key) => {
  if (used.has(key) || !Array.isArray(manifest.groups[key])) throw new Error('Invalid group: ' + key);
  used.add(key);
  return manifest.groups[key].map(read).join('');
});
if (used.size !== Object.keys(manifest.groups).length || output.includes('{{PULLUP:')) throw new Error('Unresolved build groups');
let scripts = 0;
for (const match of output.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
  new Script(match[1], { filename: 'index.html:inline-' + (++scripts) });
}
if (process.argv.includes('--check')) {
  if (read(manifest.output) !== output) throw new Error('Generated index.html is stale; run node scripts/build-web.mjs');
  console.log('Web build OK: ' + scripts + ' scripts, generated HTML matches sources.');
} else {
  writeFileSync(pathInRepo(manifest.output), output, 'utf8');
  console.log('Built ' + manifest.output + ' (' + Buffer.byteLength(output, 'utf8') + ' bytes; ' + scripts + ' scripts).');
}
