import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeServeTarget,
  normalizeServeTargets,
  normalizeTarget,
  normalizeVirtualPort,
  serveTargetRow,
} from '../src/serve.js';

test('virtual ports must be whole numbers in range', () => {
  assert.equal(normalizeVirtualPort(8080), 8080);
  assert.equal(normalizeVirtualPort(' 8080 '), 8080);
  assert.throws(() => normalizeVirtualPort(0), /1 to 65535/);
  assert.throws(() => normalizeVirtualPort(65_536), /1 to 65535/);
  assert.throws(() => normalizeVirtualPort('80a'), /1 to 65535/);
});

test('targets become canonical host:port or unix: paths', () => {
  assert.equal(normalizeTarget('8080'), 'localhost:8080');
  assert.equal(normalizeTarget('127.0.0.1:8080'), '127.0.0.1:8080');
  assert.equal(normalizeTarget('/run/app.sock'), 'unix:/run/app.sock');
  assert.equal(normalizeTarget('unix:/run/app.sock'), 'unix:/run/app.sock');
  assert.equal(normalizeTarget('[::1]:8080'), '[::1]:8080');
  assert.throws(() => normalizeTarget(''), /cannot be empty/);
  assert.throws(() => normalizeTarget('relative.sock'), /port, host:port/);
  assert.throws(() => normalizeTarget('host:0'), /target port/);
});

test('a serve mapping needs a virtual port and a target', () => {
  assert.equal(normalizeServeTarget({ virtual: '8080', target: '8081' }), '8080:localhost:8081');
  assert.equal(normalizeServeTarget('8080:127.0.0.1:8081'), '8080:127.0.0.1:8081');
  assert.equal(normalizeServeTarget('8080:/run/app.sock'), '8080:unix:/run/app.sock');
  assert.throws(() => normalizeServeTarget('8080'), /must contain/);
  assert.throws(() => normalizeServeTarget({ virtual: '', target: '8080' }), /tunnel port/);
});

test('extra mappings are unique and never reuse the Harness door', () => {
  assert.deepEqual(normalizeServeTargets([{ virtual: '8080', target: '8081' }], 13_080), ['8080:localhost:8081']);
  assert.throws(
    () => normalizeServeTargets([{ virtual: '8080', target: '8081' }, { virtual: '8080', target: '8082' }], 13_080),
    /already used/,
  );
  assert.throws(() => normalizeServeTargets([{ virtual: '13080', target: '8081' }], 13_080), /already used/);
  assert.throws(() => normalizeServeTargets(new Array(33).fill('1:2')), /At most 32/);
});

test('a canonical mapping splits back into the two editable fields', () => {
  assert.deepEqual(serveTargetRow('8080:unix:/run/app.sock'), { virtual: '8080', target: 'unix:/run/app.sock' });
});
