// Uploaded pictures: data/.images/<random name>.<type>, served at /i/<the same>.
// The name is the only key to a picture, so nobody finds one without having seen a document that shows it.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DIR, unlessMissing, writeAtomic } from './files.js';

export const FOLDER = path.join(DIR, '.images');
export const TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};
const NAME_RE = new RegExp(`[0-9a-f]{32}\\.(?:${Object.keys(TYPES).join('|')})`, 'g');

// What it really is, whatever the sender calls it.
export function typeOf(bytes) {
  const at = (from, to) => bytes.toString('latin1', from, to);
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (at(0, 3) === '\xff\xd8\xff') return 'jpg';
  if (/^GIF8[79]a$/.test(at(0, 6))) return 'gif';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return 'webp';
  if (/^ftypavi[fs]$/.test(at(4, 12))) return 'avif';
  return isSvg(bytes.toString()) ? 'svg' : null;
}

// Text that starts with an <svg> element, after the declarations and comments that programs put before it.
// Browsers only draw it with the namespace.
const BEFORE_SVG = /\s*(?:<\?[^]*?\?>|<!--[^]*?-->|<!DOCTYPE[^[>]*(?:\[[^\]]*\]\s*)?>)/y;
function isSvg(text) {
  let start = 0;
  BEFORE_SVG.lastIndex = 0;
  while (BEFORE_SVG.test(text)) start = BEFORE_SVG.lastIndex;
  return /^\s*<(?:\w+:)?svg[\s/>]/.test(text.slice(start)) && text.includes('http://www.w3.org/2000/svg');
}

const files = (dir, options) => fs.readdir(dir, options).catch(unlessMissing([]));

export const all = () => files(FOLDER);
// Copies, because a piece of a string keeps the whole string in memory.
export const namesIn = (text) => [...text.matchAll(NAME_RE)].map(([name]) => Buffer.from(name).toString());

let counted = null; // promise of { bytes }, the space in use: counted once, then kept up to date
async function count() {
  let bytes = 0;
  for (const name of await all())
    bytes += (await fs.stat(path.join(FOLDER, name)).catch(unlessMissing({ size: 0 }))).size;
  return { bytes };
}
export const space = () =>
  (counted ??= count().catch((e) => {
    counted = null; // count again next time
    throw e;
  }));

// Returns the name, or null if all pictures together would take more than `max` bytes (0 = no limit).
export async function add(bytes, type, max = 0) {
  const taken = await space();
  if (max && taken.bytes + bytes.length > max) return null;
  taken.bytes += bytes.length; // before writing, so that those sent at the same time see it
  const name = `${crypto.randomBytes(16).toString('hex')}.${type}`;
  try {
    await fs.mkdir(FOLDER, { recursive: true });
    await writeAtomic(path.join(FOLDER, name), bytes);
  } catch (e) {
    taken.bytes -= bytes.length;
    throw e;
  }
  return name;
}

// The pictures that the files in `dir` mention: documents, histories and the trash are all text.
// Fails if one cannot be read: its pictures would look unused, and be deleted.
export async function usedIn(dir, found = new Set()) {
  for (const entry of await files(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (full === FOLDER) continue;
    if (entry.isDirectory()) await usedIn(full, found);
    else for (const name of namesIn(await fs.readFile(full, 'utf8').catch(unlessMissing('')))) found.add(name);
  }
  return found;
}

// Those of `names` that no document uses any more.
export async function unused(names) {
  if (!names.length) return [];
  const inUse = await usedIn(DIR);
  return names.filter((name) => !inUse.has(name));
}

export async function removeUnused(names) {
  for (const name of await unused(names)) await fs.rm(path.join(FOLDER, name), { force: true });
  counted = null;
}

export async function olderThan(ms, now = Date.now()) {
  const old = async (name) => now - (await fs.stat(path.join(FOLDER, name))).mtimeMs > ms && name;
  return (await Promise.all((await all()).map(old))).filter(Boolean);
}
