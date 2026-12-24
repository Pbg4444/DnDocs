// How saves are grouped into versions: by session and by time.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dndocs-test-'));
const history = await import('../lib/history.js');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

const T0 = Date.parse('2026-01-01T12:00:00Z'),
  MIN = 60e3;
const doc = (content, updated = T0) => ({ name: 'n', content, updated: new Date(updated).toISOString() });
// plays a list of [minute, session, text] saves and returns the versions as [session, first minute, last minute, text]
async function play(id, edits, start = '') {
  let cur = doc(start);
  for (const [at, who, text, split] of edits) {
    const next = doc(text, T0 + at * MIN);
    await history.record(id, cur, next, { who, split, now: T0 + at * MIN });
    cur = next;
  }
  const versions = await history.list(id);
  return Promise.all(
    versions.map(async (v) => [
      v.who,
      Math.round((v.start - T0) / MIN),
      Math.round((v.end - T0) / MIN),
      (await history.get(id, v.start)).content,
    ]),
  );
}

test('one session without long pauses makes one version', async () => {
  assert.deepEqual(
    await play('one', [
      [1, 'aa', 'a'],
      [2, 'aa', 'ab'],
      [6, 'aa', 'abc'],
    ]),
    [['aa', 1, 6, 'abc']],
  );
});
test('a pause starts a new version', async () => {
  assert.deepEqual(
    await play('pause', [
      [1, 'aa', 'a'],
      [7, 'aa', 'ab'],
    ]),
    [
      ['aa', 1, 1, 'a'],
      ['aa', 7, 7, 'ab'],
    ],
  );
});
test('a long session is cut into pieces', async () => {
  const edits = Array.from({ length: 11 }, (_, i) => [i * 4, 'aa', 'x'.repeat(i + 1)]);
  assert.deepEqual(
    (await play('long', edits)).map((v) => v.slice(1, 3)),
    [
      [0, 28],
      [32, 40],
    ],
  );
});
test('another session starts a new version', async () => {
  assert.deepEqual(
    await play('two', [
      [1, 'aa', 'a'],
      [2, 'bb', 'b'],
      [3, 'aa', 'c'],
    ]),
    [
      ['aa', 1, 1, 'a'],
      ['bb', 2, 2, 'b'],
      ['aa', 3, 3, 'c'],
    ],
  );
});
test('removing most of the text keeps the version that had it', async () => {
  const long = 'word '.repeat(100);
  assert.deepEqual(
    (
      await play('wipe', [
        [1, 'aa', long],
        [2, 'aa', ''],
      ])
    ).map((v) => v[3]),
    [long, ''],
  );
});
test('text from before the history, or changed on disk, is kept', async () => {
  assert.deepEqual(await play('old', [[1, 'aa', 'new']], 'old'), [
    ['', 0, 0, 'old'],
    ['aa', 1, 1, 'new'],
  ]);
  await history.record('old', doc('by hand', T0 + 2 * MIN), doc('next'), { who: 'aa', now: T0 + 3 * MIN });
  const texts = await Promise.all(
    (await history.list('old')).map(async (v) => (await history.get('old', v.start)).content),
  );
  assert.deepEqual(texts, ['old', 'new', 'by hand', 'next']);
});
test('saving without a change adds nothing', async () => {
  assert.equal(
    (
      await play('same', [
        [1, 'aa', 'a'],
        [20, 'aa', 'a'],
      ])
    ).length,
    1,
  );
});
test('versions in the same millisecond stay apart', async () => {
  assert.equal(
    (
      await play('fast', [
        [1, 'aa', 'a'],
        [1, 'bb', 'b'],
        [1, 'cc', 'c'],
      ])
    ).length,
    3,
  );
});
test('only the newest versions are kept', async () => {
  const versions = await play(
    'many',
    Array.from({ length: history.KEEP + 5 }, (_, i) => [i, i % 2 ? 'aa' : 'bb', `v${i}`]),
  );
  assert.equal(versions.length, history.KEEP);
  assert.equal(versions[0][3], 'v5');
});
