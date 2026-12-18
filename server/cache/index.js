const Redis = require('ioredis');

if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL) {
  throw new Error('REDIS_URL is required in production; configure a dedicated Redis/Valkey instance');
}
const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
let parsedUrl;
try {
  parsedUrl = new URL(redisUrl);
} catch {
  throw new Error('REDIS_URL must be a valid Redis connection URL');
}
if (!['redis:', 'rediss:'].includes(parsedUrl.protocol)) {
  throw new Error('REDIS_URL must use redis:// or rediss://');
}
if (!['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname) && parsedUrl.protocol !== 'rediss:') {
  throw new Error('Remote Redis connections require TLS (rediss://)');
}

const redisOptions = { connectTimeout: 5000, commandTimeout: 5000, maxRetriesPerRequest: 1 };
const redis = new Redis(redisUrl, redisOptions);
redis.on('error', (err) => console.error('Redis error:', err.message));

// Dedicated subscriber connection for keyspace notifications
const redisSub = new Redis(redisUrl, { ...redisOptions, lazyConnect: true });
redisSub.on('error', (err) => console.error('Redis sub error:', err.message));

async function enableKeyspaceNotifications() {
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

module.exports = { redis, redisSub, seedDemoData, enableKeyspaceNotifications };
