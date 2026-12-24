// Deleted documents: data/.trash/<when>-<id>/ holds the document (doc.md) and its history, as they were.
// They can be restored until they have been there for KEEP_DAYS.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIR, parse } from './files.js';
import * as history from './history.js';

export const KEEP_DAYS = 30;
const TRASH = path.join(DIR, '.trash');
const KEY_RE = /^(\d+)-([a-z0-9][a-z0-9-]{1,63})$/;

// Call these through the store, which makes sure only one thing changes the files at a time.
export async function put(id, file, now = Date.now()) {
  const dir = path.join(TRASH, `${now}-${id}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.rename(file, path.join(dir, 'doc.md'));
  await moveIfThere(history.folder(id), path.join(dir, 'history'));
}

export async function get(key) {
  const [, when, id] = String(key).match(KEY_RE) || [];
  if (!id) return null;
  try {
    return { key, id, deleted: +when, ...parse(await fs.readFile(path.join(TRASH, key, 'doc.md'), 'utf8')) };
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

// Latest first.
export async function list() {
  const keys = await fs.readdir(TRASH).catch((e) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  return (await Promise.all(keys.map(get))).filter(Boolean).sort((a, b) => b.deleted - a.deleted);
}

export async function takeOut(key, id, file) {
  const dir = path.join(TRASH, key);
  await history.remove(id);
  await moveIfThere(path.join(dir, 'history'), history.folder(id));
  await fs.rename(path.join(dir, 'doc.md'), file);
  await remove(key);
}

export const folder = (key) => path.join(TRASH, key);
export const remove = (key) => fs.rm(folder(key), { recursive: true, force: true });

async function moveIfThere(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(from, to).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
}
