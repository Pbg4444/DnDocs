// Uploaded pictures: data/.images/<random name>.<type>, served at /i/<the same>.
// The name is the only key to a picture, so nobody finds one without having seen a document that shows it.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DIR } from './files.js';

export const FOLDER = path.join(DIR, '.images');
export const TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};
const NAME_RE = /[0-9a-f]{32}\.(?:png|jpg|gif|webp|avif)/g;

// What it really is, whatever the sender calls it. No SVG: that can contain scripts.
export function typeOf(bytes) {
  const at = (from, to) => bytes.toString('latin1', from, to);
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (at(0, 3) === '\xff\xd8\xff') return 'jpg';
  if (/^GIF8[79]a$/.test(at(0, 6))) return 'gif';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return 'webp';
  if (/^ftypavi[fs]$/.test(at(4, 12))) return 'avif';
  return null;
}

const files = (dir, options) =>
  fs.readdir(dir, options).catch((e) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });

export const all = () => files(FOLDER);
export const namesIn = (text) => [...text.matchAll(NAME_RE)].map(([name]) => name);

let total = null; // bytes in use; counted once, then kept up to date
export async function space() {
  if (total === null) {
    const sizes = (await all()).map(async (f) => (await fs.stat(path.join(FOLDER, f))).size);
    total = (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
  }
  return total;
}

export async function add(bytes, type) {
  await space();
  total += bytes.length;
  const name = `${crypto.randomBytes(16).toString('hex')}.${type}`;
  await fs.mkdir(FOLDER, { recursive: true });
  await fs.writeFile(path.join(FOLDER, name), bytes, { flag: 'wx' });
  return name;
}

// The pictures that the files in `dir` mention: documents, histories and the trash are all text.
export async function usedIn(dir, found = new Set()) {
  for (const entry of await files(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (full === FOLDER) continue;
    if (entry.isDirectory()) await usedIn(full, found);
    else for (const name of namesIn(await fs.readFile(full, 'utf8').catch(() => ''))) found.add(name);
  }
  return found;
}

// Remove those of `names` that no document uses any more.
export async function removeUnused(names) {
  names = [...names];
  if (!names.length) return;
  const used = await usedIn(DIR);
  for (const name of names) if (!used.has(name)) await fs.rm(path.join(FOLDER, name), { force: true });
  total = null;
}

export async function olderThan(ms, now = Date.now()) {
  const old = async (name) => now - (await fs.stat(path.join(FOLDER, name))).mtimeMs > ms && name;
  return (await Promise.all((await all()).map(old))).filter(Boolean);
}
