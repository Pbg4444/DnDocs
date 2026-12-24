// Edit history: data/.history/<id>/<start>-<end>-<who>.md, one plain file per version.
// Autosave fires every second or so, so saves are grouped: the same session editing without a long
// pause keeps updating one version. `who` is an anonymous session tag, empty for text that reached
// the document outside the editor (or before it had a history).
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIR, parse, serialize, writeAtomic } from './files.js';

export const PAUSE = 5 * 60e3; // a longer pause starts a new version...
export const SPAN = 30 * 60e3; // ...and so does working on one version for this long
export const KEEP = 100; // versions per document; the oldest go first
const FILE_RE = /^(\d+)-(\d+)-([0-9a-f]*)\.md$/;

export const folder = (id) => path.join(DIR, '.history', id);
const same = (a, b) => a.name === b.name && a.content === b.content;
const lostMost = (was, now) => was.length > 200 && now.length < was.length / 2;

// Oldest first.
export async function list(id) {
  let files;
  try {
    files = await fs.readdir(folder(id));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return files
    .map((f) => f.match(FILE_RE))
    .filter(Boolean)
    .map(([file, start, end, who]) => ({ file, start: +start, end: +end, who }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .filter((v, i, all) => v.start !== all[i + 1]?.start); // a crash while updating can leave the older copy behind
}

const load = async (id, version) => parse(await fs.readFile(path.join(folder(id), version.file), 'utf8'));

export async function get(id, start) {
  const version = (await list(id)).find((v) => v.start === start);
  if (!version) return null;
  const { name, content } = await load(id, version);
  return { start, end: version.end, name, content };
}

// Remember that `who` changes the document from `before` to `after`. `split` forces a new version.
export async function record(id, before, after, { who, split = false, now = Date.now() }) {
  const versions = await list(id);
  let last = versions.at(-1),
    lastDoc = last && (await load(id, last));

  const put = async (doc, version, replaces) => {
    const file = `${version.start}-${version.end}-${version.who}.md`;
    await fs.mkdir(folder(id), { recursive: true });
    await writeAtomic(path.join(folder(id), file), serialize({ name: doc.name, content: doc.content }));
    if (!replaces) versions.push({ file });
    else if (replaces.file !== file) await fs.unlink(path.join(folder(id), replaces.file));
    return { ...version, file };
  };
  const unique = (time) => Math.max(time, last ? last.start + 1 : 0); // `start` identifies a version: keep it unique

  if (last ? !same(lastDoc, before) : before.content) {
    // text the history has not seen yet
    const start = unique(Date.parse(before.updated));
    last = await put(before, { start, end: start, who: '' });
    lastDoc = before;
  }
  if (same(before, after)) return;

  const grouped =
    last &&
    !split &&
    last.who === who &&
    now - last.end <= PAUSE &&
    now - last.start <= SPAN &&
    !lostMost(lastDoc.content, after.content); // wiping the text must not wipe the version that still has it
  if (grouped) await put(after, { ...last, end: Math.max(now, last.end) }, last);
  else {
    const start = unique(now);
    await put(after, { start, end: start, who });
  }

  for (const old of versions.slice(0, -KEEP)) await fs.unlink(path.join(folder(id), old.file));
}

export const remove = (id) => fs.rm(folder(id), { recursive: true, force: true });

export async function move(id, newId) {
  await remove(newId);
  await fs.rename(folder(id), folder(newId)).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
}
