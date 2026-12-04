const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../experience');

test('an intake crisis cannot be cleared by a failed or contradictory caption response', () => {
  assert.equal(typeof core.resolveCopy, 'function');
  const result = core.resolveCopy('An indirect concern', { crisis: true }, { crisis: false });
  assert.equal(result.crisis, true);
  assert.equal(result.severity, 'heavy');
  assert.deepEqual(result.home, ['Still here.', 'You don’t have to carry this alone.']);
});

test('a crisis recognized earlier in the session survives subsequent fallback copy', () => {
  assert.equal(typeof core.resolveCopy, 'function');
  assert.equal(core.resolveCopy('An indirect concern', {}, {}, true).crisis, true);
});

test('heavy wording survives unavailable intake and captions', () => {
  assert.equal(typeof core.resolveCopy, 'function');
  const result = core.resolveCopy('My father died', {}, {});
  assert.equal(result.severity, 'heavy');
  assert.equal(result.lines[0], 'That’s heavy.');
  assert.doesNotMatch(result.home.join(' '), /smaller|handle/i);
});

test('pausing freezes progress and resuming excludes time spent paused', () => {
  assert.equal(typeof core.createClock, 'function');
  let now = 0;
  const clock = core.createClock(() => now);
  clock.start(); now = 4000; clock.pause('user'); now = 14000;
  assert.equal(clock.elapsed(), 4);
  clock.resume('user'); now = 17000;
  assert.equal(clock.elapsed(), 7);
});

test('returning to a visible tab preserves an explicit user pause', () => {
  assert.equal(typeof core.createClock, 'function');
  let now = 0; const clock = core.createClock(() => now);
  clock.start(); now = 2000; clock.pause('user'); clock.pause('hidden');
  now = 12000; clock.resume('hidden');
  assert.equal(clock.paused, true);
  assert.equal(clock.elapsed(), 2);
  clock.resume('user'); now = 15000;
  assert.equal(clock.elapsed(), 5);
  clock.reset(); assert.equal(clock.running, false);
});

test('an early return always keeps the exact home destination', () => {
  assert.equal(typeof core.returnKeys, 'function');
  const keys = core.returnKeys(3.38, [[1, 28], [9, 5.4], [10, 3.3]]);
  assert.deepEqual(keys[0], [0,3.38]);
  assert.equal(keys.at(-1)[1],3.3);
  assert.ok(keys.at(-1)[0] > 0 && keys.at(-1)[0] < 5);
});
