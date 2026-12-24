import test from 'node:test';
import assert from 'node:assert/strict';
import { limiter, visitor } from '../lib/limits.js';

test('a visitor is an IPv4 address or an IPv6 network', () => {
  assert.equal(visitor('1.2.3.4'), '1.2.3.4');
  assert.equal(visitor('::ffff:1.2.3.4'), '::ffff:1.2.3.4');
  assert.equal(visitor('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), visitor('2001:db8:1:2::1'));
  assert.notEqual(visitor('2001:db8:1:2::1'), visitor('2001:db8:1:3::1'));
  assert.equal(visitor('::1'), '0:0:0:0');
});

test('counts up to the limit, gives back, and starts over after the window', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const limit = limiter(2, 1000);
  assert.deepEqual([limit.take('a'), limit.take('a'), limit.take('a'), limit.take('b')], [true, true, false, true]);
  limit.giveBack('a');
  assert.equal(limit.take('a'), true);
  t.mock.timers.tick(1001);
  assert.equal(limit.take('a'), true);
  assert.equal(limiter(0).take('a'), true, '0 means no limit');
});
