/** Room codes as typed on the home page: display form, dash, spaces, invite links. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatRoomCode, parseRoomCode } from '../web/src/lib/room-code.ts';

test('formatRoomCode shows the code in two halves', () => {
  assert.equal(formatRoomCode('K7F2QX'), 'K7F-2QX');
});

test('parseRoomCode accepts the code with or without a dash, in any case', () => {
  for (const input of ['K7F2QX', 'K7F-2QX', 'k7f-2qx', ' k7f 2qx ', 'K7F - 2QX']) {
    assert.equal(parseRoomCode(input), 'K7F2QX', input);
  }
});

test('parseRoomCode accepts an invite link', () => {
  assert.equal(parseRoomCode('https://mellon.grpbingo.win/r/K7F2QX'), 'K7F2QX');
  assert.equal(parseRoomCode('https://mellon.grpbingo.win/r/k7f2qx/'), 'K7F2QX');
  assert.equal(parseRoomCode('http://localhost:3000/r/K7F2QX'), 'K7F2QX');
});

test('parseRoomCode rejects anything else', () => {
  for (const input of ['', 'K7F2Q', 'K7F2QXX', 'K7F-2Q', 'K7F--2QX-', 'O0I1LQ', 'https://example.com/K7F2QX', 'ab-cdef-gh']) {
    assert.equal(parseRoomCode(input), null, input);
  }
});
