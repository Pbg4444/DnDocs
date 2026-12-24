// Old addresses of renamed documents: data/.forwards/<old id> holds the id it is at now.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIR, writeAtomic } from './files.js';

const FORWARDS = path.join(DIR, '.forwards');
const unlessMissing = (value) => (e) => {
  if (e.code === 'ENOENT') return value;
  throw e;
};

export const to = (id) => fs.readFile(path.join(FORWARDS, id), 'utf8').catch(unlessMissing(null));

// The old ids that lead to `id`.
export async function from(id) {
  const all = await fs.readdir(FORWARDS).catch(unlessMissing([]));
  const found = await Promise.all(all.map(async (old) => (await to(old)) === id && old));
  return found.filter(Boolean);
}

const set = (old, id) => writeAtomic(path.join(FORWARDS, old), id);
export const remove = (old) => fs.rm(path.join(FORWARDS, old), { force: true });

export async function add(old, id) {
  await fs.mkdir(FORWARDS, { recursive: true });
  for (const older of await from(old)) await set(older, id); // straight to the latest, never through a chain
  await set(old, id);
  await remove(id); // renamed back to an id it had before
}

export async function clear(id) {
  for (const old of await from(id)) await remove(old);
}
