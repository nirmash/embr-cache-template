const Redis = require('ioredis');
const { readConfig } = require('./config');
const { createManagedIdentityAuth } = require('./managedIdentity');
const { once } = require('node:events');

const config = readConfig();
const redisOptions = { connectTimeout: 5000, commandTimeout: 5000, maxRetriesPerRequest: 1 };
const managedOptions = {
  ...redisOptions, host: config.host, port: config.port,
  tls: { servername: config.host }, lazyConnect: true,
};
const redis = config.mode === 'url'
  ? new Redis(config.url, redisOptions)
  : new Redis(managedOptions);
redis.on('error', (err) => console.error('Redis error:', err.message));

// Dedicated subscriber connection for keyspace notifications
const redisSub = config.mode === 'url'
  ? new Redis(config.url, { ...redisOptions, lazyConnect: true, autoResubscribe: false })
  : new Redis({ ...managedOptions, autoResubscribe: false });
redisSub.on('error', (err) => console.error('Redis sub error:', err.message));

async function initializeCache() {
  if (config.mode === 'url') return;
  const { ManagedIdentityCredential } = require('@azure/identity');
  const auth = createManagedIdentityAuth({
    redis, credential: new ManagedIdentityCredential(), username: config.username,
  });
  try {
    await auth.start();
  } catch (err) {
    auth.stop();
    redis.disconnect();
    throw err;
  }
}

async function initializeSubscriber() {
  if (config.mode === 'url') return;
  const { ManagedIdentityCredential } = require('@azure/identity');
  let reconnecting = false;
  const channel = `__keyevent@${redis.options.db}__:expired`;
  const auth = createManagedIdentityAuth({
    redis: redisSub,
    credential: new ManagedIdentityCredential(),
    username: config.username,
    async afterConnect(client) {
      if (reconnecting) await client.subscribe(channel);
      reconnecting = true;
    },
    async reauthenticate(client) {
      const ended = once(client, 'end');
      client.disconnect();
      await ended;
      await client.connect();
      await client.subscribe(channel);
    },
  });
  try {
    await auth.start();
    return auth;
  } catch (err) {
    auth.stop();
    redisSub.disconnect();
    throw err;
  }
}

async function enableKeyspaceNotifications() {
  if (config.mode === 'managed-identity') {
    console.log('Managed Redis cron requires database notifyKeyspaceEvents including Ex; CONFIG SET is not supported');
    return;
  }
  if (process.env.REDIS_CONFIGURE_NOTIFICATIONS !== 'true') {
    console.log('Cron requires notify-keyspace-events=Ex on Redis; automatic CONFIG SET is disabled');
    return;
  }
  try {
    await redis.config('SET', 'notify-keyspace-events', 'Ex');
  } catch (err) {
    console.warn('Could not enable keyspace notifications (may need server config):', err.message);
  }
}

const DEMO_PLAYERS = [
  { name: 'Aria', score: 9450 },
  { name: 'Marcus', score: 8720 },
  { name: 'Zoe', score: 8100 },
  { name: 'Kai', score: 7650 },
  { name: 'Luna', score: 7200 },
  { name: 'Felix', score: 6800 },
  { name: 'Nova', score: 6350 },
  { name: 'Atlas', score: 5900 },
  { name: 'Iris', score: 5400 },
  { name: 'Orion', score: 4950 },
];

async function seedDemoData() {
  try {
    const exists = await redis.exists('leaderboard');
    if (!exists) {
      const pipeline = redis.pipeline();
      for (const p of DEMO_PLAYERS) {
        pipeline.zadd('leaderboard', p.score, p.name);
      }
      pipeline.set('counter:page_views', 1247);
      pipeline.set('counter:api_calls', 8432);
      pipeline.set('counter:cache_hits', 6218);
      pipeline.set('counter:errors', 23);
      await pipeline.exec();
    }
  } catch (err) {
    console.error('Failed to seed demo data:', err.message);
  }
}

module.exports = { config, redis, redisSub, initializeCache, initializeSubscriber, seedDemoData, enableKeyspaceNotifications };
