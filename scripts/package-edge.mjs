import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { zip } from './zip.mjs';

const root = new URL('../edge-relay/', import.meta.url);
// Explicit allowlist. No .env, account config, fixture data or node_modules.
const files = ['manifest.json', 'worker.js', 'shared.js', 'format.js', 'teams.js', 'gemini.js',
  'popup.html', 'popup.js', 'popup.css', 'README.txt'];
const entries = await Promise.all(files.map(async name => [name, await readFile(new URL(name, root))]));
const manifest = JSON.parse(entries[0][1].toString());
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw Error('Invalid version');
const path = 'dist/Teams-Gemini-Edge-' + manifest.version + '.zip';
await mkdir('dist', { recursive: true });
await writeFile(path, zip(entries));
console.log(path);
