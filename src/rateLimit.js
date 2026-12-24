/**
 * Простой ограничитель частоты запросов в памяти процесса.
 * Ключ — обычно ID пользователя Telegram; окно фиксированное.
 */
export function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();
  let lastCleanup = Date.now();

  function cleanup(now) {
    if (now - lastCleanup < windowMs) return;
    lastCleanup = now;
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }

  return {
    check(key, now = Date.now()) {
      cleanup(now);
      let entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(key, entry);
      }
      entry.count += 1;
      if (entry.count > max) {
        return {
          allowed: false,
          retryAfterMs: Math.max(0, entry.resetAt - now),
          message,
        };
      }
      return { allowed: true, retryAfterMs: 0 };
    },
    reset() {
      hits.clear();
    },
  };
}
