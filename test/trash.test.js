import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dndocs-test-'));
const store = await import('../lib/store.js');
const trash = await import('../lib/trash.js');
const images = await import('../lib/images.js');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

test('pictures nobody uses go after 30 days', async () => {
  const DAY = 24 * 60 * 60e3;
  const used = await images.add(Buffer.from('a'), 'svg');
  await images.add(Buffer.from('b'), 'png');
  await store.create({ id: 'doc' });
  await store.save('doc', { content: `![](/i/${used})`, force: true }, 'me');
  await store.save('doc', { content: 'only the history shows it now', force: true }, 'somebody else');
  await store.tidy(Date.now() + 10 * DAY);
  assert.equal(fs.readdirSync(images.FOLDER).length, 2);
  await store.tidy(Date.now() + 31 * DAY);
  assert.deepEqual(fs.readdirSync(images.FOLDER), [used]);
  assert.equal((await images.space()).bytes, 1);
});

test('a picture stays when it cannot be known whether it is still used', async () => {
  const LATER = Date.now() + 31 * 24 * 60 * 60e3;
  const kept = await images.add(Buffer.from('c'), 'png');
  const loop = path.join(process.env.DATA_DIR, 'loop.md');
  fs.symlinkSync('loop.md', loop); // cannot be read
  await assert.rejects(store.tidy(LATER), /ELOOP/);
  assert.ok(fs.existsSync(path.join(images.FOLDER, kept)));
  fs.unlinkSync(loop);
  await store.tidy(LATER);
  assert.ok(!fs.existsSync(path.join(images.FOLDER, kept)));
});

test('cleaning up does not take the pictures of a document that is being renamed', async () => {
  const LATER = Date.now() + 31 * 24 * 60 * 60e3;
  const ids = ['aa-moving', 'zz-moving'];
  await store.create({ id: ids[0] });
  for (let round = 0; round < 10; round++) {
    const picture = await images.add(Buffer.from('d'), 'png');
    await store.save(ids[0], { content: `![](/i/${picture})`, force: true }, 'me');
    for (let i = 0; i < 6; i++) await store.create({ id: `filler-${round}-${i}` });
    const tidy = store.tidy(LATER);
    for (let i = 0; i < 5; i++) await store.rename(ids[0], ids.reverse()[0]);
    await tidy;
    assert.ok(fs.existsSync(path.join(images.FOLDER, picture)), `round ${round}`);
  }
});

test('the trash is emptied after 30 days', async () => {
  const DAY = 24 * 60 * 60e3;
  await store.create({ id: 'old' });
  await store.remove('old');
  await store.tidy(Date.now() + (trash.KEEP_DAYS - 1) * DAY);
  assert.equal((await trash.list()).length, 1);
  await store.tidy(Date.now() + (trash.KEEP_DAYS + 1) * DAY);
  assert.equal((await trash.list()).length, 0);
});
