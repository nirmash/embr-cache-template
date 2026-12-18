function readConfig(env = process.env) {
  const mapped = ['REDIS_HOST', 'REDIS_PORT', 'REDIS_USERNAME', 'REDIS_TLS']
    .some(name => env[name] !== undefined);
  if (mapped) {
    if (env.REDIS_URL !== undefined) {
      throw new Error('Remove REDIS_URL before using managedRedis connection mappings');
    }
    if (!/^[a-z0-9.-]+$/i.test(env.REDIS_HOST || '') ||
        !/^\d+$/.test(env.REDIS_PORT || '') ||
        Number(env.REDIS_PORT) < 1 || Number(env.REDIS_PORT) > 65535 ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(env.REDIS_USERNAME || '') ||
        env.REDIS_USERNAME === '00000000-0000-0000-0000-000000000000' ||
        env.REDIS_TLS !== 'true') {
      throw new Error('managedRedis requires REDIS_HOST, REDIS_PORT, managed identity principal ID in REDIS_USERNAME and REDIS_TLS=true');
    }
    if (env.ENABLE_ADMIN_FEATURES === 'true') {
      throw new Error('Privileged demos require trusted local REDIS_URL mode, not managedRedis mode');
    }
    return {
      mode: 'managed-identity',
      host: env.REDIS_HOST,
      port: Number(env.REDIS_PORT),
      username: env.REDIS_USERNAME,
    };
  }
  if (env.NODE_ENV === 'production' && !env.REDIS_URL) {
    throw new Error('REDIS_URL is required in production unless managedRedis connection mappings are configured');
  }
  const url = env.REDIS_URL || 'redis://127.0.0.1:6379';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('REDIS_URL must be a valid Redis connection URL');
  }
  if (!['redis:', 'rediss:'].includes(parsed.protocol)) {
    throw new Error('REDIS_URL must use redis:// or rediss://');
  }
  if (!parsed.hostname) throw new Error('REDIS_URL must include a hostname');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) && parsed.protocol !== 'rediss:') {
    throw new Error('Remote Redis connections require TLS (rediss://)');
  }
  return { mode: 'url', url };
}

module.exports = { readConfig };
