import test from 'node:test';
import assert from 'node:assert/strict';
import { changes, diffLines, merge } from '../src/diff.js';

const random = (n) => Math.floor(Math.random() * n);
const text = () => Array.from({ length: random(9) }, () => ['', 'a', 'b', 'ab', 'ba'][random(5)]).join('\n');

test('diffLines and changes: they turn one text into the other', () => {
  for (let i = 0; i < 5000; i++) {
    const [a, b] = [text(), text()];
    const lines = diffLines(a, b);
    const side = (not) =>
      lines
        .filter(([kind]) => kind !== not)
        .map(([, line]) => line)
        .join('\n');
    assert.deepEqual([side('+'), side('-')], [a, b]);
    let done = '',
      at = 0;
    for (const { from, to, insert } of changes(a, b)) {
      assert.ok(from >= at && to >= from, 'in order');
      done += a.slice(at, from) + insert;
      at = to;
    }
    assert.equal(done + a.slice(at), b, JSON.stringify([a, b]));
  }
});

test('changes: only what differs', () => {
  assert.deepEqual(changes('one\ntwo\nthree', 'one\ntwo!\nthree'), [{ from: 7, to: 7, insert: '!' }]);
  assert.deepEqual(changes('one\ntwo\nthree', 'new\none\ntwo'), [
    { from: 0, to: 0, insert: 'new\n' },
    { from: 7, to: 13, insert: '' },
  ]);
  assert.deepEqual(changes('same', 'same'), []);
});

test('merge: keeps both when different lines changed', () => {
  assert.equal(merge('a\nb\nc', 'A\nb\nc', 'a\nb\nC'), 'A\nb\nC');
  assert.equal(merge('a\nb\nc', 'a\nB\nc', 'A\nb\nC'), 'A\nB\nC', 'in between');
  assert.equal(merge('a\nb\nc', 'new\na\nb\nc', 'a\nb\nc\nmore'), 'new\na\nb\nc\nmore');
  assert.equal(merge('one\ntwo', 'one\nnew\ntwo', 'one\ntwo!'), 'one\nnew\ntwo!', 'added right above');
  assert.equal(merge('one\ntwo', 'one\ntwo\nnew', 'one\ntwo!'), 'one\ntwo!\nnew', 'added right below');
  assert.equal(merge('a', 'b', 'b'), 'b', 'the same change twice');
  assert.equal(merge('a', 'b', 'a'), 'b');
  assert.equal(merge('a', 'a', 'b'), 'b');
});

test('merge: the same line, or the same place, needs a person', () => {
  assert.equal(merge('the cat', 'the bat', 'the car'), null);
  assert.equal(merge('', 'mine', 'theirs'), null);
  assert.equal(merge('a\n', 'a\nmine\n', 'a\ntheirs\n'), null);
  assert.equal(merge('a\nb\nc', 'a\nc', 'a\nB\nc'), null, 'deleted here, changed there');
});

test('merge: random edits of separate lines', () => {
  for (let i = 0; i < 5000; i++) {
    const lines = Array.from({ length: 8 }, (_, n) => `line ${n}`);
    const who = lines.map(() => random(3)); // nobody, me, them
    const edit = (n) => [[], [`x${n}`], [`y${n}`, `z${n}`]][random(3)];
    const edits = lines.map((_, n) => edit(n));
    const put = (...people) => lines.flatMap((l, n) => (people.includes(who[n]) ? edits[n] : [l])).join('\n');
    assert.equal(merge(put(), put(1), put(2)), put(1, 2));
    assert.equal(merge(put(), put(2), put(1)), put(1, 2));
  }
});
