import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dndocs-test-'));
const store = await import('../lib/store.js');
const trash = await import('../lib/trash.js');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

test('the trash is emptied after 30 days', async () => {
  const DAY = 24 * 60 * 60e3;
  await store.create({ id: 'old' });
  await store.remove('old');
  await store.emptyOldTrash(Date.now() + (trash.KEEP_DAYS - 1) * DAY);
  assert.equal((await trash.list()).length, 1);
  await store.emptyOldTrash(Date.now() + (trash.KEEP_DAYS + 1) * DAY);
  assert.equal((await trash.list()).length, 0);
});
