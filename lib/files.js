// How documents look on disk: markdown with a tiny front matter, one `key: json` line each.
// `pw` (a scrypt hash) and `lock` are only present when a document has its own password;
// `lock` is "edit" (viewing stays open) or "view" (viewing is locked too).
import fs from 'node:fs/promises';
import path from 'node:path';

export const DIR = path.resolve(process.env.DATA_DIR || 'data');

export function serialize({ name, content, pw, lock }) {
  let head = `---\nname: ${JSON.stringify(name)}\n`;
  if (pw) head += `pw: ${JSON.stringify(pw)}\nlock: ${JSON.stringify(lock)}\n`;
  return `${head}---\n${content}`;
}

export function parse(raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  for (const line of m ? m[1].split('\n') : []) {
    const i = line.indexOf(': ');
    if (i < 1) continue;
    const key = line.slice(0, i),
      value = line.slice(i + 2);
    try {
      meta[key] = JSON.parse(value);
    } catch {
      meta[key] = value;
    }
  }
  const pw = meta.pw || null;
  const lock = pw && (meta.lock === 'view' ? 'view' : 'edit');
  return { name: meta.name ?? '', pw, lock, content: m ? raw.slice(m[0].length) : raw };
}

// For .catch(): `value` when the file or folder is not there; other errors stay errors.
export const unlessMissing = (value) => (e) => {
  if (e.code === 'ENOENT') return value;
  throw e;
};

// Readers see the old file or the new one, never half of it. So does whoever starts the server again after a
// crash or a full disk.
export async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(tmp, data, { flush: true });
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}
