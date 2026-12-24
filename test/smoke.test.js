const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');

const root = process.env.PULSEBOARD_TEST_ROOT || path.resolve(__dirname, '..');

test('Builder publication refuses a missing or source-overwriting destination', () => {
  for (const destination of ['', root, path.dirname(root), path.parse(root).root]) {
    const result = spawnSync(process.execPath, ['scripts/build-builder.js'], {
      cwd: root,
      env: { ...process.env, DESTINATION_DIR: destination },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /DESTINATION_DIR (is required|must not be)/);
  }
});

test('production cache configuration fails explicitly without leaking invalid URLs', () => {
  for (const [url, expected] of [
    ['', 'REDIS_URL is required in production'],
    ['redis://example.invalid:6379', 'Remote Redis connections require TLS'],
    ['https://example.invalid', 'REDIS_URL must use redis:// or rediss://'],
    ['not-a-url-with-private-value', 'REDIS_URL must be a valid Redis connection URL'],
  ]) {
    const result = spawnSync(process.execPath, ['-e', 'require("./server/cache")'], {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'production', REDIS_URL: url },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes(expected), result.stderr);
    assert.ok(!result.stderr.includes('not-a-url-with-private-value'));
  }
});

test('single web server serves the UI and gates privileged APIs without Redis', { timeout: 20000 }, async t => {
  // Hold a loopback port with a non-Redis fixture so no real cache can be used.
  const unavailableRedis = net.createServer(socket => socket.destroy());
  unavailableRedis.listen(0, '127.0.0.1');
  await once(unavailableRedis, 'listening');
  t.after(() => unavailableRedis.close());

  const reservation = net.createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));

  let logs = '';
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      REDIS_URL: `redis://127.0.0.1:${unavailableRedis.address().port}`,
      ENABLE_ADMIN_FEATURES: 'false',
      ENABLE_REDIS_CLI: 'false',
      ENABLE_CRON_ENGINE: 'false',
      REDIS_CONFIGURE_NOTIFICATIONS: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', data => { logs += data; });
  server.stderr.on('data', data => { logs += data; });
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = once(server, 'exit');
      server.kill('SIGTERM');
      await exited;
    }
  });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) assert.fail(logs);
    try {
      const res = await fetch(base + '/api/features');
      assert.deepEqual(await res.json(), { adminFeaturesEnabled: false, redisCliEnabled: false, cronEnabled: false });
      ready = true;
      break;
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      await delay(50);
    }
  }
  assert.ok(ready, logs);

  const index = readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  const home = await fetch(base);
  assert.equal(home.status, 200);
  assert.equal(await home.text(), index);
  const assetPath = index.match(/src="([^"]+\.js)"/)[1];
  const asset = await fetch(base + assetPath);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /javascript/);
  const spa = await fetch(base + '/dashboard');
  assert.equal(await spa.text(), index);
  assert.equal((await fetch(base + '/api/unknown')).status, 404);

  for (const [method, endpoint] of [
    ['GET', '/api/cron'],
    ['POST', '/api/cron'],
    ['POST', '/api/cron/example/toggle'],
    ['DELETE', '/api/cron/example'],
    ['GET', '/api/cron/example/logs'],
    ['POST', '/api/redis-cli'],
  ]) {
    const res = await fetch(base + endpoint, { method });
    assert.equal(res.status, 403, endpoint);
    assert.match((await res.json()).error, /disabled/);
  }
  const health = await fetch(base + '/health');
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { status: 'unhealthy' });
  assert.ok(!logs.includes('Cron engine started'));
});

test('console opt-in leaves cron gated and blocks commands that disrupt the shared connection', { timeout: 20000 }, async t => {
  const unavailableRedis = net.createServer(socket => socket.destroy());
  unavailableRedis.listen(0, '127.0.0.1');
  await once(unavailableRedis, 'listening');
  t.after(() => unavailableRedis.close());

  const reservation = net.createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));

  let logs = '';
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(port),
      REDIS_URL: `redis://127.0.0.1:${unavailableRedis.address().port}`,
      ENABLE_ADMIN_FEATURES: 'false', ENABLE_REDIS_CLI: 'true', ENABLE_CRON_ENGINE: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', data => { logs += data; });
  server.stderr.on('data', data => { logs += data; });
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = once(server, 'exit');
      server.kill('SIGTERM');
      await exited;
    }
  });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) assert.fail(logs);
    try {
      const res = await fetch(base + '/api/features');
      assert.deepEqual(await res.json(), { adminFeaturesEnabled: false, redisCliEnabled: true, cronEnabled: false });
      ready = true;
      break;
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      await delay(50);
    }
  }
  assert.ok(ready, logs);
  assert.equal((await fetch(base + '/api/cron')).status, 403);
  for (const command of ['AUTH test', 'SELECT 1', 'CLIENT KILL ID 1', 'SUBSCRIBE demo', 'QUIT']) {
    const res = await fetch(base + '/api/redis-cli', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command }),
    });
    assert.equal(res.status, 200);
    assert.match((await res.json()).error, /blocked for safety/);
  }
  assert.equal(server.exitCode, null, logs);
});
