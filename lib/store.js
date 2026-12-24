// Flat-file store: data/<id>.md with a tiny front matter holding the name.
// Plain files on purpose: easy to read and back up. Earlier versions are in data/.history (history.js).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DIR, parse, serialize, writeAtomic } from './files.js';
import * as history from './history.js';

const MAX_BYTES = 1024 * 1024;
export const TOO_LARGE = 'Document too large (1 MB max).';
const ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const RESERVED = new Set(['api', 'assets', 'vendor', 'health', 'new']);
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export class StoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const file = (id) => path.join(DIR, `${id}.md`);
export const validId = (id) => ID_RE.test(id) && !RESERVED.has(id);
const randomId = () => Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

function cleanId(input) {
  const id = String(input || '')
    .trim()
    .toLowerCase();
  if (!validId(id)) throw new StoreError(400, 'Id must be 2-64 chars: a-z, 0-9, dashes (not starting with a dash).');
  return id;
}
const cleanName = (name, id) =>
  String(name || '')
    .trim()
    .slice(0, 200) || id;

export async function get(id) {
  if (!validId(id)) throw new StoreError(404, 'Not found');
  let raw, stat;
  try {
    [raw, stat] = await Promise.all([fs.readFile(file(id), 'utf8'), fs.stat(file(id))]);
  } catch (e) {
    throw e.code === 'ENOENT' ? new StoreError(404, 'Not found') : e;
  }
  return { id, ...parse(raw), rev: String(stat.mtimeMs), updated: stat.mtime.toISOString() };
}

export async function list() {
  await fs.mkdir(DIR, { recursive: true });
  const files = (await fs.readdir(DIR)).filter((f) => f.endsWith('.md'));
  const docs = await Promise.all(files.map((f) => get(f.slice(0, -3)).catch(() => null)));
  return docs
    .filter(Boolean)
    .map(({ id, name, updated, lock }) => ({ id, name, updated, lock }))
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

// Serialize writes so the rev check and the write can't interleave.
let queue = Promise.resolve();
const locked = (fn) => (queue = queue.then(fn, fn));

async function write(doc) {
  await writeAtomic(file(doc.id), serialize(doc));
  return get(doc.id);
}

const taken = (id) => (e) => {
  throw e.code === 'EEXIST' ? new StoreError(409, `"${id}" already exists.`) : e;
};

export function create({ id: wanted, name }) {
  return locked(async () => {
    await fs.mkdir(DIR, { recursive: true });
    const id = wanted ? cleanId(wanted) : randomId();
    await fs
      .writeFile(file(id), serialize({ name: cleanName(name, id), content: '' }), { flag: 'wx' })
      .catch(taken(id));
    await history.remove(id); // left over if an earlier document with this id was deleted by hand
    return get(id);
  });
}

// rev = the revision the client last saw; if the file moved on, refuse (409) unless force.
// who = the session that edits, for the history.
export function save(id, { name, content, rev, force }, who) {
  return locked(async () => {
    const cur = await get(id);
    if (!force && rev !== cur.rev) throw new StoreError(409, 'Changed elsewhere.');
    const next = { ...cur, name: cleanName(name ?? cur.name, id), content: String(content ?? cur.content) };
    if (Buffer.byteLength(next.content) > MAX_BYTES) throw new StoreError(413, TOO_LARGE);
    await history.record(id, cur, next, { who });
    return write(next);
  });
}

// Move a doc to a new id. Copy with EXCL so an existing target is never overwritten.
export function rename(id, wanted) {
  return locked(async () => {
    const cur = await get(id);
    const newId = cleanId(wanted);
    if (newId === id) return cur;
    await fs.copyFile(file(id), file(newId), fs.constants.COPYFILE_EXCL).catch(taken(newId));
    await fs.unlink(file(id));
    await history.move(id, newId);
    return get(newId);
  });
}

export function remove(id) {
  return locked(async () => {
    await get(id); // 404 for a bad or unknown id
    await fs.unlink(file(id));
    await history.remove(id);
  });
}

export async function version(id, start) {
  const found = await history.get(id, Number(start));
  if (!found) throw new StoreError(404, 'This version is no longer there.');
  return found;
}

// Bring back an earlier version as a new edit; the text it replaces stays in the history.
export function restore(id, start, who) {
  return locked(async () => {
    const cur = await get(id);
    const { name, content } = await version(id, start);
    const next = { ...cur, name, content };
    await history.record(id, cur, next, { who, split: true });
    return write(next);
  });
}

// Set (pw = scrypt hash) or remove (pw = null) a document's own password.
export function setSecurity(id, { pw, lock }) {
  return locked(async () => write({ ...(await get(id)), pw, lock }));
}
