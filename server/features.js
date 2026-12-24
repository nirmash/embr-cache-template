function requestedFeatures(env, cacheMode) {
  const legacy = env.ENABLE_ADMIN_FEATURES === 'true';
  return {
    redisCliEnabled: legacy || env.ENABLE_REDIS_CLI === 'true',
    cronRequested: env.ENABLE_CRON_ENGINE === 'true' || (legacy && cacheMode === 'url'),
  };
}

module.exports = { requestedFeatures };
