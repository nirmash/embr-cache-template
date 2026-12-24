const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const root = process.env.PULSEBOARD_TEST_ROOT || path.resolve(__dirname, '..');
const { readConfig } = require(path.join(root, 'server/cache/config'));
const { createManagedIdentityAuth, REDIS_SCOPE } = require(path.join(root, 'server/cache/managedIdentity'));

const principal = '11111111-2222-3333-4444-555555555555';
const mapped = {
  REDIS_HOST: 'test.westus2.redis.azure.net',
  REDIS_PORT: '10000',
  REDIS_USERNAME: principal,
  REDIS_TLS: 'true',
};

test('Connections mappings select managed identity and reject mixed/incomplete configuration', () => {
  assert.deepEqual(readConfig(mapped), {
    mode: 'managed-identity', host: mapped.REDIS_HOST, port: 10000, username: principal,
  });
  assert.throws(() => readConfig({ ...mapped, REDIS_URL: '' }), /Remove REDIS_URL/);
  for (const override of [
    { REDIS_HOST: 'rediss://host' },
    { REDIS_PORT: '0' },
    { REDIS_PORT: '65536' },
    { REDIS_TLS: 'false' },
    { REDIS_USERNAME: 'client-id-not-principal' },
    { REDIS_USERNAME: '00000000-0000-0000-0000-000000000000' },
    { REDIS_HOST: undefined },
  ]) {
    assert.throws(() => readConfig({ ...mapped, ...override }), /managedRedis requires/);
  }
  assert.equal(readConfig({ ...mapped, ENABLE_ADMIN_FEATURES: 'true' }).mode, 'managed-identity');
  assert.equal(readConfig({ ...mapped, ENABLE_REDIS_CLI: 'true', ENABLE_CRON_ENGINE: 'true' }).mode, 'managed-identity');
  assert.equal(readConfig({}).url, 'redis://127.0.0.1:6379');
  assert.throws(() => readConfig({ REDIS_URL: 'rediss://' }), /include a hostname/);
});

function fixture() {
  let clock = 1700000000000;
  let pending;
  const cancelled = [];
  const scheduled = [];
  const calls = [];
  const errors = [];
  const redis = {
    status: 'wait',
    options: {},
    async connect() { calls.push(['connect']); this.status = 'ready'; },
    async auth(...args) { calls.push(['auth', ...args]); },
    disconnect() { calls.push(['disconnect']); this.status = 'end'; },
  };
  const credential = {
    async getToken(scope) {
      calls.push(['token', scope]);
      return {
        token: 'unsigned-test.' + Buffer.from(JSON.stringify({ oid: principal, time: clock })).toString('base64url') + '.not-a-signature',
        expiresOnTimestamp: clock + 120000,
      };
    },
  };
  const auth = createManagedIdentityAuth({
    redis, credential, username: principal,
    now: () => clock,
    schedule(callback, milliseconds) {
      pending = { callback, milliseconds, unref() {} };
      scheduled.push(pending);
      return pending;
    },
    cancel(timer) { if (timer) cancelled.push(timer); },
    onError(err) { errors.push(err); },
  });
  return {
    auth, redis, credential, calls, errors, cancelled, scheduled,
    get pending() { return pending; },
    now() { return clock; },
    advance(milliseconds) { clock += milliseconds; },
  };
}

test('identity tokens authenticate startup, renew live AUTH and update reconnect credentials', async () => {
  const f = fixture();
  await f.auth.start();
  assert.deepEqual(f.calls, [['token', REDIS_SCOPE], ['connect']]);
  assert.equal(f.redis.options.username, principal);
  const first = f.redis.options.password;
  assert.ok(f.pending.milliseconds > 0 && f.pending.milliseconds < 120000);
  f.advance(f.pending.milliseconds);
  await f.pending.callback();
  assert.notEqual(f.redis.options.password, first);
  assert.deepEqual(f.calls.at(-1), ['auth', principal, f.redis.options.password]);
  f.auth.stop();
  assert.ok(f.cancelled.includes(f.pending));
});

test('subscriber credentials can be renewed through a reconnect strategy', async () => {
  const f = fixture();
  const renewed = [];
  const auth = createManagedIdentityAuth({
    redis: f.redis, credential: f.credential, username: principal,
    now: f.now,
    reauthenticate: async (client, token) => renewed.push([client, token]),
    schedule(callback) { f.callback = callback; return { unref() {} }; },
  });
  await auth.start();
  const previous = f.redis.options.password;
  f.advance(1000);
  await f.callback();
  assert.equal(renewed.length, 1);
  assert.equal(renewed[0][0], f.redis);
  assert.equal(renewed[0][1], f.redis.options.password);
  assert.notEqual(f.redis.options.password, previous);
  assert.ok(!f.calls.some(([name]) => name === 'auth'));
  auth.stop();
});

test('identity mismatch or an expiring token cannot authenticate Redis', async () => {
  for (const kind of ['mismatch', 'expiry', 'malformed']) {
    const f = fixture();
    const getToken = f.credential.getToken;
    f.credential.getToken = async scope => {
      const token = await getToken(scope);
      if (kind === 'mismatch') token.token = 'test.' + Buffer.from('{"oid":"different"}').toString('base64url') + '.test';
      if (kind === 'expiry') token.expiresOnTimestamp = 0;
      if (kind === 'malformed') token.token = 'not-a-token';
      return token;
    };
    await assert.rejects(f.auth.start(), /principal|expires too soon/);
    assert.ok(!f.calls.some(([name]) => name === 'connect' || name === 'auth'));
    assert.equal(f.pending, undefined);
  }
});

test('failed renewal is reported, expires closed and reconnects only with a new token', async () => {
  const f = fixture();
  await f.auth.start();
  const getToken = f.credential.getToken;
  f.credential.getToken = async () => { throw new Error('test identity endpoint unavailable'); };
  f.advance(120001);
  await f.pending.callback();
  assert.equal(f.errors.length, 1);
  assert.equal(f.redis.status, 'end');
  assert.equal(f.pending.milliseconds, 30000);
  f.credential.getToken = getToken;
  await f.pending.callback();
  assert.equal(f.redis.status, 'ready');
  assert.deepEqual(f.calls.at(-1), ['connect']);
  f.auth.stop();
});

test('token expiry closes the connection even while credential renewal is still pending', async () => {
  const f = fixture();
  await f.auth.start();
  const expiration = f.scheduled.find(timer => timer.milliseconds === 120000);
  const getToken = f.credential.getToken;
  let complete;
  f.credential.getToken = () => new Promise(resolve => { complete = resolve; });
  const renewal = f.pending.callback();
  f.advance(120000);
  expiration.callback();
  assert.equal(f.redis.status, 'end');
  assert.match(f.errors[0].message, /token expired/);
  complete(await getToken(REDIS_SCOPE));
  await renewal;
  assert.equal(f.redis.status, 'ready');
  f.auth.stop();
});
