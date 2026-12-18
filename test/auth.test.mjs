import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  CAPABILITY_COOKIE_PREFIX,
  authorityFor,
  createCapabilitySession,
} from '../src/auth.js';
import { makeHostContext } from './helpers/host-context.mjs';

/**
 * A Connection service that keeps the same contract the real one exposes:
 * one Peer factory, a provider registry with removable registrations, and an
 * admission path that walks the registered providers.
 * @param {{ failRegistration?: boolean }} [options] - failure injection.
 */
function makeConnection({ failRegistration = false } = {}) {
  const providers = [];
  const peers = [];
  const events = [];
  const calls = { createPeer: 0, register: 0, unregister: 0 };
  const authentication = {
    register(provider) {
      calls.register += 1;
      events.push('register');
      if (failRegistration) throw new Error('connection: authentication registry is disposed');
      providers.push(provider);
      let removed = false;
      return async () => {
        if (removed) return;
        removed = true;
        calls.unregister += 1;
        events.push('unregister');
        const index = providers.indexOf(provider);
        if (index !== -1) providers.splice(index, 1);
      };
    },
  };
  const connection = {
    authentication,
    createPeer(options) {
      calls.createPeer += 1;
      events.push('createPeer');
      const peer = {
        options,
        disposed: 0,
        signal: { aborted: false },
        async dispose() {
          this.disposed += 1;
          this.signal.aborted = true;
          events.push('dispose');
        },
      };
      peers.push(peer);
      return peer;
    },
    admit(request) {
      for (const provider of [...providers]) {
        const peer = provider.authenticate(request);
        if (peer !== undefined) return { peer };
      }
      return { rejection: 401 };
    },
  };
  return { connection, authentication, providers, peers, events, calls };
}

/** Build one plugin activation over a fake Connection service. */
function setup(options) {
  const fake = makeConnection(options);
  const ctx = makeHostContext(
    { connection: fake.connection },
    ['connection', 'connection.authentication'],
  );
  const session = createCapabilitySession(ctx);
  const host = '127.0.0.1:3080';
  return { ...fake, ctx, session, host, pair: session.cookiePairFor({ host }) };
}

/** Split a Set-Cookie pair without assuming the secret has no padding. */
function splitPair(pair) {
  const equals = pair.indexOf('=');
  return { name: pair.slice(0, equals), value: pair.slice(equals + 1) };
}

test('registers one provider and reuses one owner Peer for a valid cookie', () => {
  const { connection, providers, peers, calls, host, pair } = setup();

  assert.equal(calls.createPeer, 1);
  assert.equal(calls.register, 1);
  assert.equal(peers.length, 1);
  assert.deepEqual(peers[0].options, { principal: { kind: 'owner' } });
  assert.equal(providers.length, 1);

  const request = { headers: { host, cookie: pair } };
  assert.equal(providers[0].authenticate(request), peers[0]);
  assert.deepEqual(connection.admit(request), { peer: peers[0] });
  assert.equal(connection.admit(request).peer, peers[0]);
});

test('derives the cookie name from the Host authority, so two listeners do not collide', () => {
  const { session } = setup();

  const first = session.cookieNameFor({ host: '127.0.0.1:3080' });
  const second = session.cookieNameFor({ host: '127.0.0.1:3081' });

  assert.notEqual(first, second, 'different authorities must not share a cookie name');
  assert.equal(
    first,
    `${CAPABILITY_COOKIE_PREFIX}${createHash('sha256').update('127.0.0.1:3080').digest('base64url')}`,
  );
  assert.equal(
    session.cookieNameFor({ host: 'LOCALHOST:3080' }),
    session.cookieNameFor({ host: 'localhost:3080' }),
    'the authority is normalized like DSH does',
  );
  assert.equal(authorityFor({ host: 'LOCALHOST:3080' }), 'localhost:3080');
});

test('the capability is one fresh 32-byte base64url secret and stays out of serialized state', () => {
  const first = setup();
  const second = setup();
  const value = splitPair(first.pair).value;

  assert.match(value, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(value, 'base64url').byteLength, 32);
  assert.notEqual(value, splitPair(second.pair).value);
  assert.equal(first.pair, `${splitPair(first.pair).name}=${value}`);
  assert.equal(JSON.stringify(first.session).includes(value), false);
  assert.equal(JSON.stringify(first.session), '{}');
});

test('accepts exactly one matching cookie and rejects every other shape', () => {
  const { providers, peers, session, host, pair } = setup();
  const other = setup();
  const authenticate = (headers) => providers[0].authenticate({ headers });
  const { name, value } = splitPair(pair);

  assert.equal(authenticate({ host, cookie: pair }), peers[0]);
  assert.equal(
    authenticate({ host, cookie: `theme=dark; ${pair}` }),
    peers[0],
    'unrelated cookies do not interfere',
  );
  assert.equal(authenticate({ host }), undefined, 'missing cookie');
  assert.equal(authenticate({ host, cookie: `${name}=${splitPair(other.pair).value}` }), undefined, 'wrong secret');
  assert.equal(authenticate({ host, cookie: `${name}=` }), undefined, 'empty value');
  assert.equal(authenticate({ host, cookie: `${name}=${value.slice(0, -1)}` }), undefined, 'short value');
  assert.equal(authenticate({ host, cookie: `${name}=${value}A` }), undefined, 'oversized value');
  assert.equal(authenticate({ host, cookie: `${pair}; ${pair}` }), undefined, 'duplicate cookie');
  assert.equal(authenticate({ host, cookie: [pair, pair] }), undefined, 'duplicate cookie headers');
  assert.equal(authenticate({ host, cookie: `${name}x=${value}` }), undefined, 'another name carrying the secret');
  assert.equal(
    authenticate({ host, cookie: session.cookiePairFor({ host: '127.0.0.1:3081' }) }),
    undefined,
    'a cookie issued for another authority is not accepted',
  );
});

test('reads cookie headers from Fetch Headers and plain objects alike', () => {
  const { providers, peers, host, pair } = setup();
  const authenticate = (headers) => providers[0].authenticate({ headers });

  assert.equal(authenticate(new Headers({ host, cookie: pair })), peers[0]);
  assert.equal(authenticate({ host, cookie: pair }), peers[0]);
  assert.equal(authenticate({ Host: host, Cookie: pair }), peers[0], 'plain header names are case-insensitive');
  assert.equal(authenticate({ host, cookie: [pair] }), peers[0]);
  assert.equal(
    authenticate(new Headers([['cookie', pair], ['cookie', pair]])),
    undefined,
    'duplicate Fetch Cookie headers are still duplicate',
  );
});

test('skips issuance and acceptance when the Host is missing or invalid', () => {
  const { providers, session, host, pair } = setup();
  const authenticate = (headers) => providers[0].authenticate({ headers });

  assert.equal(session.cookiePairFor({}), undefined);
  assert.equal(session.cookiePairFor({ host: 'bad host' }), undefined);
  assert.equal(session.cookiePairFor({ host: 'user@host' }), undefined);
  assert.equal(session.cookieNameFor({}), undefined);
  assert.equal(authenticate({ cookie: pair }), undefined, 'no Host');
  assert.equal(authenticate({ host: 'bad host', cookie: pair }), undefined, 'invalid Host');
  assert.equal(authorityFor(null), undefined);
  assert.equal(authorityFor(undefined), undefined);
});

test('withdraws the provider and disposes the owner Peer when the plugin unloads', async () => {
  const { connection, providers, peers, session, host, pair, calls } = setup();
  const peer = peers[0];

  await session.dispose();

  assert.equal(providers.length, 0);
  assert.equal(peer.disposed, 1);
  assert.equal(calls.unregister, 1);
  assert.deepEqual(connection.admit({ headers: { host, cookie: pair } }), { rejection: 401 });
  assert.equal(session.cookiePairFor({ host }), undefined);
  assert.equal(session.authenticate({ headers: { host, cookie: pair } }), undefined);

  await session.dispose();
  assert.equal(peer.disposed, 1, 'disposal is idempotent');
  assert.equal(calls.unregister, 1);
});

test('releases the Peer when provider registration fails', async () => {
  const fake = makeConnection({ failRegistration: true });
  const ctx = makeHostContext(
    { connection: fake.connection },
    ['connection', 'connection.authentication'],
  );

  assert.throws(() => createCapabilitySession(ctx), /registry is disposed/);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fake.peers.length, 1);
  assert.equal(fake.peers[0].disposed, 1);
});
