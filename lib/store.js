// Flat-file store: data/<id>.md with a tiny front matter holding the name.
// Plain files on purpose: easy to back up, and `git init data/` adds history later.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const DIR = path.resolve(process.env.DATA_DIR || 'data');
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const RESERVED = new Set(['api', 'assets', 'vendor', 'health', 'new']);
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export class StoreError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const file = (id) => path.join(DIR, `${id}.md`);
export const validId = (id) => ID_RE.test(id) && !RESERVED.has(id);
const randomId = () => Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

// Front matter: one `key: json` line each. `pw` (a scrypt hash) and `lock` are only present when a
// document has its own password; `lock` is "edit" (viewing stays open) or "view" (viewing is locked too).
function serialize(name, content, pw = null, lock = null) {
  let head = `---\nname: ${JSON.stringify(name)}\n`;
  if (pw) head += `pw: ${JSON.stringify(pw)}\nlock: ${JSON.stringify(lock || 'edit')}\n`;
  return `${head}---\n${content}`;
}

function parse(raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  if (m) for (const line of m[1].split('\n')) {
    const i = line.indexOf(': ');
    if (i < 1) continue;
    try { meta[line.slice(0, i)] = JSON.parse(line.slice(i + 2)); } catch { meta[line.slice(0, i)] = line.slice(i + 2); }
  }
  return { name: meta.name ?? '', pw: meta.pw || null, lock: meta.pw ? (meta.lock === 'view' ? 'view' : 'edit') : null, content: m ? raw.slice(m[0].length) : raw };
}

async function read(id) {
  if (!validId(id)) throw new StoreError(404, 'Not found');
  let raw, stat;
  try { [raw, stat] = await Promise.all([fs.readFile(file(id), 'utf8'), fs.stat(file(id))]); }
  catch (e) { if (e.code === 'ENOENT') throw new StoreError(404, 'Not found'); throw e; }
  return { id, ...parse(raw), rev: String(stat.mtimeMs), updated: stat.mtime.toISOString() };
}

// Serialize writes so the rev check and the write can't interleave.
let queue = Promise.resolve();
const locked = (fn) => (queue = queue.then(fn, fn));

export const get = read;

export async function list() {
  await fs.mkdir(DIR, { recursive: true });
  const files = (await fs.readdir(DIR)).filter((f) => f.endsWith('.md'));
  const docs = await Promise.all(files.map((f) => read(f.slice(0, -3)).catch(() => null)));
  return docs.filter(Boolean)
    .map(({ id, name, updated, lock }) => ({ id, name, updated, lock }))
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

export function create({ id, name }) {
  return locked(async () => {
    await fs.mkdir(DIR, { recursive: true });
    id = id ? String(id).trim().toLowerCase() : randomId();
    if (!validId(id)) throw new StoreError(400, 'Id must be 2-64 chars: a-z, 0-9, dashes (not starting with a dash).');
    name = String(name || '').trim().slice(0, 200) || id;
    try { await fs.writeFile(file(id), serialize(name, ''), { flag: 'wx' }); }
    catch (e) { if (e.code === 'EEXIST') throw new StoreError(409, `"${id}" already exists.`); throw e; }
    return read(id);
  });
}

async function writeDoc(id, name, content, pw, lock) {
  const tmp = `${file(id)}.${process.pid}.tmp`;
  await fs.writeFile(tmp, serialize(name, content, pw, lock));
  await fs.rename(tmp, file(id));
}

// rev = the revision the client last saw; if the file moved on, refuse (409) unless force.
export function save(id, { name, content, rev, force }) {
  return locked(async () => {
    const cur = await read(id);
    if (!force && rev !== cur.rev) throw new StoreError(409, 'Changed elsewhere.', { current: cur });
    const nextName = String(name ?? cur.name).trim().slice(0, 200) || id;
    const nextContent = String(content ?? cur.content);
    await writeDoc(id, nextName, nextContent, cur.pw, cur.lock);
    return read(id);
  });
}

// Move a doc to a new id. Copy with EXCL so an existing target is never overwritten.
export function rename(id, newId) {
  return locked(async () => {
    const cur = await read(id);
    newId = String(newId || '').trim().toLowerCase();
    if (!validId(newId)) throw new StoreError(400, 'Id must be 2-64 chars: a-z, 0-9, dashes (not starting with a dash).');
    if (newId === id) return cur;
    try { await fs.copyFile(file(id), file(newId), fs.constants.COPYFILE_EXCL); }
    catch (e) { if (e.code === 'EEXIST') throw new StoreError(409, `"${newId}" already exists.`); throw e; }
    await fs.unlink(file(id));
    return read(newId);
  });
}

// Set (pw = scrypt hash) or remove (pw = null) a document's own password.
export function setSecurity(id, { pw, lock }) {
  return locked(async () => {
    const cur = await read(id);
    await writeDoc(id, cur.name, cur.content, pw, pw ? lock : null);
    return read(id);
  });
}
