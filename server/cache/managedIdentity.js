const REDIS_SCOPE = 'https://redis.azure.com/.default';

function createManagedIdentityAuth({
  redis, credential, username,
  reauthenticate = (client, token) => client.auth(username, token),
  afterConnect = async () => {},
  now = Date.now, schedule = setTimeout, cancel = clearTimeout,
  onError = err => console.error('Redis managed identity refresh failed:', err.message),
}) {
  let timer;
  let expiryTimer;
  let expiresAt = 0;
  let stopped = false;

  function later(callback, milliseconds) {
    timer = schedule(callback, milliseconds);
    timer.unref?.();
  }

  async function authenticate() {
    const token = await credential.getToken(REDIS_SCOPE);
    let principal;
    try {
      principal = JSON.parse(Buffer.from(token.token.split('.')[1], 'base64url').toString()).oid;
    } catch {
      throw new Error('Redis identity token has no valid principal');
    }
    if (typeof principal !== 'string' || principal.toLowerCase() !== username.toLowerCase()) {
      throw new Error('Redis token principal does not match the identity selected in Connections');
    }
    if (!Number.isFinite(token.expiresOnTimestamp) || token.expiresOnTimestamp <= now() + 60000) {
      throw new Error('Redis identity token expires too soon');
    }
    if (stopped) return;
    redis.options.username = username;
    redis.options.password = token.token;
    if (redis.status === 'wait' || redis.status === 'end') {
      await redis.connect();
      await afterConnect(redis);
    } else {
      await reauthenticate(redis, token.token);
    }
    expiresAt = token.expiresOnTimestamp;
    cancel(expiryTimer);
    expiryTimer = schedule(() => {
      if (stopped) return;
      onError(new Error('Redis managed identity token expired; closing connection'));
      redis.disconnect();
    }, Math.max(0, expiresAt - now()));
    expiryTimer.unref?.();
  }

  function queueRefresh() {
    later(refresh, Math.max(1000, Math.floor((expiresAt - now() - 60000) * 0.8)));
  }

  async function refresh() {
    try {
      await authenticate();
      if (!stopped) queueRefresh();
    } catch (err) {
      onError(err);
      if (stopped) return;
      if (now() >= expiresAt) redis.disconnect();
      later(refresh, expiresAt > now() ? Math.min(30000, expiresAt - now()) : 30000);
    }
  }

  return {
    async start() {
      await authenticate();
      if (!stopped) queueRefresh();
    },
    stop() {
      stopped = true;
      cancel(timer);
      cancel(expiryTimer);
    },
  };
}

module.exports = { createManagedIdentityAuth, REDIS_SCOPE };
