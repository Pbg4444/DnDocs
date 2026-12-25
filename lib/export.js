// Documents as a zip: <id>.md for each, and the pictures they show in i/. Each file is only read when its turn
// comes, so that a big download does not have to fit into memory.
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import yazl from 'yazl';
import { serialize, unlessMissing } from './files.js';
import * as images from './images.js';
import * as store from './store.js';

// `docs`: { id, updated, pictures: [name] } of each. `out` is where the zip goes, and may close early.
export async function zip(docs, out) {
  const file = new yazl.ZipFile();
  let current = null;
  // A file that is gone by now becomes an empty one: better than a download that breaks off.
  const add = (name, options, read) =>
    file.addReadStreamLazy(name, options, async (done) => {
      try {
        current = (await read()) || Readable.from([]);
        if (out.destroyed) current.destroy();
        else done(null, current);
      } catch (e) {
        done(e);
      }
    });

  for (const { id, updated } of docs)
    add(`${id}.md`, { mtime: new Date(updated) }, async () => {
      const doc = await store.get(id).catch((e) => {
        if (e.status !== 404) throw e;
      });
      // relative links work in any markdown app, and also back on this server
      const text = doc && serialize({ name: doc.name, content: doc.content.replaceAll('](/i/', '](i/') });
      return text && Readable.from([Buffer.from(text)]);
    });
  const shown = new Set(docs.flatMap((d) => d.pictures));
  for (const name of (await images.all()).filter((name) => shown.has(name)))
    add(`i/${name}`, { compress: name.endsWith('.svg') }, async () =>
      (await fs.open(path.join(images.FOLDER, name)).catch(unlessMissing()))?.createReadStream(),
    );

  file.on('error', (e) => {
    console.error(e);
    out.destroy();
  });
  out.on('close', () => current?.destroy()); // finished, or the visitor cancelled it
  file.outputStream.pipe(out);
  file.end();
}
