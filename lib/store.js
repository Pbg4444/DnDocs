// Flat-file store: data/<id>.md with a tiny front matter holding the name.
// Plain files on purpose: easy to read and back up. What belongs to a document but is not its text has
// a folder of its own: earlier versions (history.js), deleted documents (trash.js), old ids (forwards.js),
// pictures (images.js).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DIR, parse, serialize, unlessMissing, writeAtomic } from './files.js';
import * as history from './history.js';
import * as trash from './trash.js';
import * as forwards from './forwards.js';
import * as images from './images.js';

const MAX_BYTES = 1024 * 1024;
export const TOO_LARGE = 'Document too large (1 MB max).';
const ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const RESERVED = new Set(['api', 'assets', 'vendor', 'health', 'new', 'trash']);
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

function text(value, what) {
  if (value !== null && typeof value === 'object') throw new StoreError(400, `${what} must be text.`);
  return String(value ?? '');
}
function cleanId(input) {
  const id = text(input, 'The id').trim().toLowerCase();
  if (RESERVED.has(id)) throw new StoreError(400, `"${id}" is reserved. Please choose another id.`);
  if (!validId(id)) throw new StoreError(400, 'Id must be 2-64 chars: a-z, 0-9, dashes (not starting with a dash).');
  return id;
}
const cleanName = (name, id) => text(name, 'The name').trim().slice(0, 200) || id;
// Comes from the text itself. Times will not do: some disks and network shares only keep whole seconds.
const revision = (raw) => crypto.createHash('sha256').update(raw).digest('hex').slice(0, 20);

export async function get(id) {
  if (!validId(id)) throw new StoreError(404, 'Not found');
  const [raw, stat] = await Promise.all([fs.readFile(file(id), 'utf8'), fs.stat(file(id))]).catch((e) => {
    throw e.code === 'ENOENT' ? new StoreError(404, 'Not found') : e;
  });
  return { id, ...parse(raw), rev: revision(raw), updated: stat.mtime.toISOString() };
}

const exists = (id) =>
  fs.access(file(id)).then(
    () => true,
    () => false,
  );

// Where a document that was at this id is now, if it was renamed.
export const movedTo = async (id) => (validId(id) && !(await exists(id)) ? forwards.to(id) : null);

// What `pick` returns for each document, latest first, without those it returns nothing for. It gets one
// document at a time and should only keep what is needed: all texts together can be more than fits in memory.
export async function all(pick) {
  const names = await fs.readdir(DIR).catch(unlessMissing([]));
  const ids = names.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  const found = [];
  const work = async () => {
    for (let id = ids.pop(); id; id = ids.pop()) {
      const doc = await get(id).catch((e) => {
        if (e.status !== 404) console.error(`Left out ${id}.md, which cannot be read: ${e.message}`);
      });
      const picked = doc && pick(doc);
      if (picked) found.push({ updated: doc.updated, picked });
    }
  };
  await Promise.all(Array.from({ length: 16 }, work)); // a few at a time: there is a limit to open files
  return found.sort((a, b) => b.updated.localeCompare(a.updated)).map((f) => f.picked);
}

// Serialize writes so the rev check and the write can't interleave.
let queue = Promise.resolve();
const locked = (fn) => (queue = queue.then(fn, fn));

async function write(doc) {
  await writeAtomic(file(doc.id), serialize(doc));
  return get(doc.id);
}

async function mustBeFree(id) {
  if (await exists(id)) throw new StoreError(409, `"${id}" already exists.`);
}

export function create({ id: wanted, name }) {
  return locked(async () => {
    await fs.mkdir(DIR, { recursive: true });
    const id = wanted ? cleanId(wanted) : randomId();
    const doc = { id, name: cleanName(name, id), content: '' };
    await mustBeFree(id);
    // a new document starts clean: nothing an earlier one with this id left behind belongs to it
    await history.remove(id);
    await forwards.remove(id);
    await forwards.clear(id);
    return write(doc);
  });
}

// rev = the revision the client last saw; if the file moved on, refuse (409) unless force.
// who = the session that edits, for the history.
export function save(id, { name, content, rev, force }, who) {
  return locked(async () => {
    const cur = await get(id);
    if (!force && rev !== cur.rev) throw new StoreError(409, 'Changed elsewhere.');
    const next = {
      ...cur,
      name: cleanName(name ?? cur.name, id),
      content: text(content ?? cur.content, 'The content'),
    };
    if (Buffer.byteLength(next.content) > MAX_BYTES) throw new StoreError(413, TOO_LARGE);
    await history.record(id, cur, next, { who });
    return write(next);
  });
}

// Move a doc to a new id.
export function rename(id, wanted) {
  return locked(async () => {
    const cur = await get(id);
    const newId = cleanId(wanted);
    if (newId === id) return cur;
    await mustBeFree(newId);
    await fs.rename(file(id), file(newId));
    await history.move(id, newId);
    await forwards.add(id, newId);
    return get(newId);
  });
}

export const oldIds = (id) => forwards.from(id);

// Its old addresses no longer lead to it.
export const stopForwards = (id) => locked(() => forwards.clear(id));

export function remove(id) {
  return locked(async () => {
    await get(id); // 404 for a bad or unknown id
    await trash.put(id, file(id));
  });
}

async function deleted(key) {
  const found = await trash.get(key);
  if (!found) throw new StoreError(404, 'This document is no longer in the trash.');
  return found;
}

// Bring back a deleted document. If its id was taken in the meantime it gets a number.
export function undelete(key) {
  return locked(async () => {
    const { id: wanted } = await deleted(key);
    let id = wanted;
    for (let n = 2; await exists(id); n++) id = `${wanted.slice(0, 58)}-${n}`;
    await trash.takeOut(key, id, file(id));
    await forwards.remove(id);
    return get(id);
  });
}

// Delete for good, with the pictures that no other document shows.
export const purge = (key) => locked(async () => forget((await deleted(key)).key));
async function forget(key) {
  const pictures = [...(await images.usedIn(trash.folder(key)))];
  await trash.remove(key);
  await images.removeUnused(pictures);
}

const KEEP = trash.KEEP_DAYS * 24 * 60 * 60e3;
export async function tidy(now = Date.now()) {
  for (const { key, deleted: when } of await trash.list()) if (now - when > KEEP) await locked(() => forget(key));
  // pictures taken out of their document long ago
  const unused = await images.unused(await images.olderThan(KEEP, now));
  if (unused.length) await locked(() => images.removeUnused(unused)); // looks again: now nothing can move meanwhile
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
