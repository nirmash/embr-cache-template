const express = require('express');
const path = require('path');
const errorHandler = require('./middleware/errorHandler');
const { initializeCache, seedDemoData, enableKeyspaceNotifications } = require('./cache');
const { startEngine } = require('./cron/engine');

const app = express();
const adminFeaturesEnabled = process.env.ENABLE_ADMIN_FEATURES === 'true';
app.use(express.json());

// API routes
app.get('/api/features', (req, res) => {
  res.json({ adminFeaturesEnabled });
});
app.use(['/api/cron', '/api/redis-cli'], (req, res, next) => {
  if (!adminFeaturesEnabled) {
    return res.status(403).json({ error: 'Admin features are disabled. See the README for trusted local use.' });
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
  if (adminFeaturesEnabled) {
    console.warn('Privileged cron and Redis console enabled: trusted local users only');
    await enableKeyspaceNotifications();
    startEngine();
  }
})).catch(err => {
  console.error('Cache initialization failed:', err.message);
  process.exitCode = 1;
});
