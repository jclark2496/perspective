const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validate, HEAVY, getLines } = require('../api/lines');

test('generated text cannot replace the authored ending for a heavy concern', () => {
  const result = validate({ crisis: false, ack: 'That feels heavy today.',
    earth: 'Eight billion people have days like this.', dot: 'Here is where today is happening.',
    galaxy: 'Two hundred billion stars are turning.', universe: '13.8 billion years surround this moment.',
    home: 'Still here. Your grief is smaller now.' }, HEAVY);
  assert.equal(result.home[0], 'This still matters.\nIt doesn’t have to become your whole world.');
});

test('a blank entry receives a neutral acknowledgment, without inventing a concern', async () => {
  const result = await getLines({ problem: '' });
  assert.equal(result.lines[0], 'A moment, right here.');
  assert.equal(result.home[0], 'This still matters.\nIt doesn’t have to become your whole world.');
});

test('a heavy concern remains heavy when a request labels it light', async () => {
  process.env.LINES_PROVIDER = 'static';
  const result = await getLines({ problem: 'My father died', severity: 'light' });
  assert.equal(result.severity, 'heavy');
  assert.equal(result.lines[0], 'That’s heavy.');
});
