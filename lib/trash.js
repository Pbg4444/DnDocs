// Deleted documents: data/.trash/<when>-<id>/ holds the document (doc.md) and its history, as they were.
// They can be restored until they have been there for KEEP_DAYS.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIR, parse, unlessMissing } from './files.js';
import * as history from './history.js';

export const KEEP_DAYS = 30;
const TRASH = path.join(DIR, '.trash');
const KEY_RE = /^(\d+)-([a-z0-9][a-z0-9-]{1,63})$/;

export const folder = (key) => path.join(TRASH, key);

// Call these through the store, which makes sure only one thing changes the files at a time.
export async function put(id, file, now = Date.now()) {
  const dir = folder(`${now}-${id}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.rename(file, path.join(dir, 'doc.md'));
  await moveIfThere(history.folder(id), path.join(dir, 'history'));
}

export async function get(key) {
  const [, when, id] = String(key).match(KEY_RE) || [];
  if (!id) return null;
  const raw = await fs.readFile(path.join(folder(key), 'doc.md'), 'utf8').catch(unlessMissing(null));
  return raw === null ? null : { key, id, deleted: +when, ...parse(raw) };
}

// Latest first.
export async function list() {
  const keys = await fs.readdir(TRASH).catch(unlessMissing([]));
  return (await Promise.all(keys.map(get))).filter(Boolean).sort((a, b) => b.deleted - a.deleted);
}

export async function takeOut(key, id, file) {
  const dir = folder(key);
  await history.remove(id);
  await moveIfThere(path.join(dir, 'history'), history.folder(id));
  await fs.rename(path.join(dir, 'doc.md'), file);
  await remove(key);
}

export const remove = (key) => fs.rm(folder(key), { recursive: true, force: true });

async function moveIfThere(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(from, to).catch(unlessMissing());
}
