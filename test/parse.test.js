import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUpdates } from '../src/craft.js';
import { shq } from '../src/ssh.js';

test('parses craft update output', () => {
  const out = `Fetching available updates ... done
You’ve got 2 available updates:

    - craft 5.5.0 => 5.5.1
    - feed-me 6.4.0 => 6.5.0 (critical)

Run \`craft update all\` or \`craft update <handle>\` to perform an update.`;
  assert.deepEqual(parseUpdates(out), [
    { handle: 'craft', from: '5.5.0', to: '5.5.1', note: '' },
    { handle: 'feed-me', from: '6.4.0', to: '6.5.0', note: '(critical)' },
  ]);
});

test('no updates', () => {
  assert.deepEqual(parseUpdates('Fetching available updates ... done\nYou’re all up to date!'), []);
});

test('shell quoting', () => {
  assert.equal(shq("it's"), `'it'\\''s'`);
});
