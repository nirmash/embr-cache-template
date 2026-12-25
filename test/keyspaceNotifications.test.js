const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '../scripts/enable-keyspace-notifications.sh');
const fakeAz = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const dir = process.env.FAKE_AZ_DIR;
fs.appendFileSync(path.join(dir, 'calls'), JSON.stringify(args) + '\\n');
const method = args[args.indexOf('--method') + 1];
if (method === 'put') {
  const body = args[args.indexOf('--body') + 1];
  fs.copyFileSync(body.slice(1), path.join(dir, 'body.json'));
} else if (method === 'get') {
  const counter = path.join(dir, 'count');
  const count = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
  fs.writeFileSync(counter, String(count + 1));
  const value = count === 0 ? 'K$' : process.env.FAKE_EVENTS || 'Ex';
  const state = count > 0 && process.env.FAKE_FAIL ? 'Failed'
    : count === 1 && process.env.FAKE_UPDATING ? 'Updating' : 'Succeeded';
  console.log(JSON.stringify({ properties: {
    provisioningState: state, resourceState: 'Running', redisVersion: '7',
    clientProtocol: 'Encrypted', port: 10000, notifyKeyspaceEvents: value,
    persistence: { aofEnabled: true }
  }}));
} else process.exit(1);
`;

function runFixture(t, extraEnv = {}, events) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulseboard-keyspace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'az'), fakeAz, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const args = ['sub-id', 'resource group', 'cache-name'];
  if (events !== undefined) args.push(events);
  const result = spawnSync(script, args, {
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv, PATH: `${dir}:${process.env.PATH}`, FAKE_AZ_DIR: dir },
  });
  return { dir, result };
}

test('keyspace update PUT preserves writable database properties and verifies the result', t => {
  const { dir, result } = runFixture(t, { FAKE_UPDATING: 'true' });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(fs.readFileSync(path.join(dir, 'body.json'), 'utf8'));
  assert.deepEqual(body, { properties: {
    clientProtocol: 'Encrypted', port: 10000, notifyKeyspaceEvents: 'Ex',
    persistence: { aofEnabled: true },
  } });
  const calls = fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls.map(args => args[args.indexOf('--method') + 1]), ['get', 'put', 'get', 'get']);
  assert.match(calls[0][calls[0].indexOf('--url') + 1], /resourceGroups\/resource%20group\/.*api-version=2026-10-01-preview$/);
});

test('keyspace update reports a failed operation or a mismatched result', t => {
  const failed = runFixture(t, { FAKE_FAIL: 'true' });
  assert.notEqual(failed.result.status, 0);
  assert.match(failed.result.stderr, /Failed/);
  const mismatch = runFixture(t, { FAKE_EVENTS: 'Kx' }, 'KEA');
  assert.notEqual(mismatch.result.status, 0);
  assert.match(mismatch.result.stderr, /do not match/);
});
