// Documents as a zip: <id>.md for each, and the pictures they show in i/.
import path from 'node:path';
import yazl from 'yazl';
import { serialize } from './files.js';
import * as images from './images.js';

export async function zip(docs) {
  const file = new yazl.ZipFile();
  const pictures = new Set();
  for (const { id, name, content, updated } of docs) {
    for (const picture of images.namesIn(content)) pictures.add(picture);
    // relative links work in any markdown app, and also back on this server
    const text = serialize({ name, content: content.replaceAll('](/i/', '](i/') });
    file.addBuffer(Buffer.from(text), `${id}.md`, { mtime: new Date(updated) });
  }
  const there = await images.all();
  for (const picture of there)
    if (pictures.has(picture))
      file.addFile(path.join(images.FOLDER, picture), `i/${picture}`, { compress: picture.endsWith('.svg') });
  file.end();
  return file;
}
