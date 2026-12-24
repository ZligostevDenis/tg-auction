import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

function envBool(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());
}

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

// Bothost сам передаёт домен в DOMAIN; локально/в Docker можно задать APP_URL.
function resolveAppUrl() {
  const explicit = String(process.env.APP_URL || '').trim();
  if (explicit) return trimSlash(explicit);
  const domain = String(process.env.DOMAIN || '').trim();
  if (domain) {
    const withProtocol = /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
    return trimSlash(withProtocol);
  }
  return 'http://localhost:3000';
}

// В контейнере и на Bothost постоянные данные лежат в /app/data.
function resolveDataFile() {
  const explicit = String(process.env.DATA_FILE || '').trim();
  if (explicit) return explicit;
  const dataDir = String(process.env.DATA_DIR || '').trim();
  if (dataDir) return path.join(dataDir, 'db.json');
  if (fs.existsSync('/app/data')) return '/app/data/db.json';
  return './data/db.json';
}

function parseOrigins(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function resolveAllowedOrigins(appUrl) {
  const origins = new Set(parseOrigins(process.env.ALLOWED_ORIGINS));
  try {
    origins.add(new URL(appUrl).origin);
  } catch {
    // ignore invalid APP_URL
  }
  // GitHub Pages (статический фронтенд Mini App) и адреса Bothosting.
  origins.add('https://zligostevdenis.github.io');
  origins.add('https://tg-auction.bothosting-sites.pages.dev');
  origins.add('https://tg-auction.bothosting.win');
  // Шлюз Bothosting отдаёт страницы в CSP sandbox, поэтому их origin для браузера — opaque "null".
  origins.add('null');
  return [...origins];
}

const appUrl = resolveAppUrl();

export const config = {
  botToken: (process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  appUrl,
  allowedOrigins: resolveAllowedOrigins(appUrl),
  host: (process.env.HOST || '0.0.0.0').trim() || '0.0.0.0',
  // Bothosting передаёт назначенный платформой порт в SERVER_PORT — он важнее PORT.
  port: Number(process.env.SERVER_PORT || process.env.PORT || 3000),
  dataFile: resolveDataFile(),
  devMode: envBool(process.env.DEV_MODE),
  disableBotPolling: envBool(process.env.DISABLE_BOT_POLLING),
  initDataMaxAgeSeconds: Number(process.env.INIT_DATA_MAX_AGE || 86400),
  auctionSnipeWindowMs: Number(process.env.AUCTION_SNIPE_WINDOW_MS || 120000),
  auctionCloseCheckMs: Number(process.env.AUCTION_CLOSE_CHECK_MS || 20000),
};

export function validateConfig() {
  if (!config.botToken && !config.devMode) {
    throw new Error(
      'BOT_TOKEN не задан. Укажите токен бота от @BotFather в переменной окружения BOT_TOKEN.',
    );
  }
  if (!Number.isInteger(config.port) || config.port <= 0 || config.port > 65535) {
    throw new Error('PORT должен быть целым числом от 1 до 65535.');
  }
}
