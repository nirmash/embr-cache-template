const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const root = process.env.PULSEBOARD_TEST_ROOT || path.resolve(__dirname, '..');
const { requestedFeatures } = require(path.join(root, 'server/features'));

test('privileged feature flags keep managed cron separate from the console', () => {
  for (const [mode, env, cli, cron] of [
    ['url', {}, false, false],
    ['managed-identity', {}, false, false],
    ['url', { ENABLE_ADMIN_FEATURES: 'true' }, true, true],
    ['managed-identity', { ENABLE_ADMIN_FEATURES: 'true' }, true, false],
    ['managed-identity', { ENABLE_REDIS_CLI: 'true' }, true, false],
    ['managed-identity', { ENABLE_CRON_ENGINE: 'true' }, false, true],
    ['managed-identity', { ENABLE_REDIS_CLI: 'true', ENABLE_CRON_ENGINE: 'true' }, true, true],
    ['url', { ENABLE_REDIS_CLI: 'true' }, true, false],
  ]) {
    assert.deepEqual(requestedFeatures(env, mode), { redisCliEnabled: cli, cronRequested: cron });
  }
});
