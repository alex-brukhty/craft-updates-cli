import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, toCsv } from '../src/csv.js';

test('round-trips quotes, commas, newlines and spaces', () => {
  const rows = [['name', 'path'], ['a,b', 'say "hi"'], ['multi\nline', ' padded ']];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test('handles CRLF, BOM and blank lines', () => {
  assert.deepEqual(parseCsv('﻿name,ip\r\nx,1.1.1.1\r\n\r\n'), [['name', 'ip'], ['x', '1.1.1.1']]);
});

test('no trailing newline', () => {
  assert.deepEqual(parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]);
});

test('rejects unterminated quote', () => {
  assert.throws(() => parseCsv('a,"b\n'), /unterminated/);
});
