const express = require('express');
const path = require('path');
const errorHandler = require('./middleware/errorHandler');
const { config, redisSub, initializeCache, initializeSubscriber, seedDemoData, enableKeyspaceNotifications } = require('./cache');
const { startEngine } = require('./cron/engine');
const { requestedFeatures } = require('./features');

const app = express();
const adminFeaturesEnabled = process.env.ENABLE_ADMIN_FEATURES === 'true';
const { redisCliEnabled, cronRequested } = requestedFeatures(process.env, config.mode);
let cronEnabled = false;
app.use(express.json());

// API routes
app.get('/api/features', (req, res) => {
  res.json({ adminFeaturesEnabled: redisCliEnabled && cronEnabled, redisCliEnabled, cronEnabled });
});
app.use('/api/redis-cli', (req, res, next) => {
  if (!redisCliEnabled) {
    return res.status(403).json({ error: 'Redis CLI is disabled. See the README for trusted use.' });
  }
  next();
});
app.use('/api/cron', (req, res, next) => {
  if (!cronRequested) {
    return res.status(403).json({ error: 'Cron is disabled. See the README for trusted use.' });
  }
  if (!cronEnabled) {
    return res.status(503).json({ error: 'Cron is unavailable; check server logs and Redis permissions.' });
  }
  next();
});
app.use('/', require('./routes/health'));
app.use('/api/leaderboard', require('./routes/leaderboard'));
app.use('/api/counters', require('./routes/counters'));
app.use('/api/cache-demo', require('./routes/cacheDemo'));
app.use('/api/stats', require('./routes/stats'));
app.use('/api/cron', require('./routes/cron'));
app.use('/api/redis-cli', require('./routes/redisCli'));

// Serve static build output
const distPath = path.join(__dirname, '..', 'dist');
app.use(express.static(distPath));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path === '/health') return next();
  res.sendFile(path.join(distPath, 'index.html'), (err) => {
    if (err) next();
  });
});

app.use(errorHandler);

const PORT = process.env.PORT || 3000;
initializeCache().then(() => app.listen(PORT, '0.0.0.0', async () => {
  console.log('PulseBoard running on port ' + PORT);
  await seedDemoData();
  console.log('Demo data seeded into cache');
  if (redisCliEnabled) console.warn('Redis console enabled: restrict access to trusted users');
  if (adminFeaturesEnabled && config.mode === 'managed-identity' && !cronRequested) {
    console.warn('Legacy admin flag enables only Redis CLI in managedRedis mode; cron requires ENABLE_CRON_ENGINE=true');
  }
  if (cronRequested) {
    console.warn('Cron enabled: restrict access to trusted users; jobs can execute shell and HTTP actions');
    let subscriberAuth;
    try {
      subscriberAuth = await initializeSubscriber();
      await enableKeyspaceNotifications();
      await startEngine(available => { cronEnabled = available; });
    } catch (err) {
      console.error('Cron engine unavailable:', err.message);
      subscriberAuth?.stop();
      redisSub.disconnect();
    }
  }
})).catch(err => {
  console.error('Cache initialization failed:', err.message);
  process.exitCode = 1;
});
