import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuthError, validateInitData } from './telegramAuth.js';
import {
  AuctionError,
  getProductDetails,
  getUserFunds,
  getUserReport,
  listProducts,
  placeBid,
} from './auction.js';
import { displayName } from './utils.js';
import { createRateLimiter } from './rateLimit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function getInitData(req) {
  const direct = req.get('x-telegram-init-data');
  if (direct) return direct;
  const auth = req.get('authorization') || '';
  if (/^tma\s+/i.test(auth)) return auth.replace(/^tma\s+/i, '').trim();
  return '';
}

function devUserFromRequest(req) {
  const headerId = req.get('x-dev-user-id');
  const queryId = typeof req.query.dev_user === 'string' ? req.query.dev_user : '';
  const rawId = headerId || queryId || '1000001';
  const numericId = Number(rawId);
  const id = Number.isFinite(numericId) && numericId > 0 ? Math.trunc(numericId) : 1000001;
  const headerName = req.get('x-dev-user-name');
  const name = headerName || (id === 1000001 ? 'Демо-пользователь' : `Пользователь ${id}`);
  return {
    id,
    firstName: name,
    lastName: '',
    username: '',
    languageCode: 'ru',
    isPremium: false,
  };
}

function resolveUser(req, config) {
  const initData = getInitData(req);
  if (initData) {
    if (!config.botToken) {
      if (config.devMode) return devUserFromRequest(req);
      throw new AuthError('Авторизация Mini App недоступна: не настроен BOT_TOKEN.');
    }
    try {
      return validateInitData(initData, config.botToken, {
        maxAgeSeconds: config.initDataMaxAgeSeconds,
      }).user;
    } catch (error) {
      if (config.devMode) return devUserFromRequest(req);
      throw error;
    }
  }
  if (config.devMode) return devUserFromRequest(req);
  return null;
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createApp({ config, store, botService = null, logger = console }) {
  const app = express();
  app.disable('x-powered-by');
  // За HTTPS-прокси Bothost/туннелем доверяем одному хопу X-Forwarded-For.
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'",
    );
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(express.json({ limit: '16kb' }));

  // CORS для Mini App, размещённого на GitHub Pages: API находится на Bothosting.
  const allowedOrigins = new Set(config.allowedOrigins || []);
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin) {
      res.setHeader('Vary', 'Origin');
      if (allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, X-Telegram-Init-Data, X-Dev-User-Id, X-Dev-User-Name, Authorization',
        );
        res.setHeader('Access-Control-Max-Age', '600');
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    message: 'Слишком много запросов. Подождите минуту и попробуйте снова.',
  });
  const bidLimiter = createRateLimiter({
    windowMs: 30_000,
    max: 10,
    message: 'Слишком много ставок подряд. Подождите полминуты и попробуйте снова.',
  });
  const reportLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 3,
    message: 'Отчёт уже отправлен. Повторите попытку через минуту.',
  });

  function enforceLimit(limiter, key, res) {
    const result = limiter.check(String(key));
    if (result.allowed) return;
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
    throw new HttpError(429, 'RATE_LIMITED', result.message);
  }

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      time: new Date().toISOString(),
      products: store.data.products.length,
    });
  });

  const api = express.Router();

  api.use((req, res, next) => {
    try {
      const telegramUser = resolveUser(req, config);
      req.telegramUser = telegramUser;
      const rateKey = telegramUser
        ? `user:${telegramUser.id}`
        : `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
      enforceLimit(apiLimiter, rateKey, res);
      if (telegramUser) {
        req.profile = store.upsertUser(telegramUser);
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  function requireUser(req) {
    if (!req.telegramUser) {
      throw new AuthError('Откройте приложение через Telegram-бота, чтобы участвовать в аукционе.');
    }
    return req.telegramUser;
  }

  api.get('/me', (req, res) => {
    const user = requireUser(req);
    const funds = getUserFunds(store, user.id);
    res.json({
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.username,
        displayName: displayName(user),
        balance: funds.balance,
        funds,
      },
      devMode: Boolean(config.devMode),
      appUrl: config.appUrl,
    });
  });

  api.get('/products', (req, res) => {
    const now = Date.now();
    const userId = req.telegramUser?.id ?? null;
    const products = listProducts(store, userId, now);
    const categories = [...new Set(products.map((product) => product.category))];
    const funds = req.telegramUser ? getUserFunds(store, userId, now) : null;
    res.json({
      products,
      categories,
      serverTime: new Date(now).toISOString(),
      snipeWindowMs: config.auctionSnipeWindowMs,
      funds,
      balance: funds?.balance ?? null,
    });
  });

  api.get('/products/:id', (req, res) => {
    const now = Date.now();
    const userId = req.telegramUser?.id ?? null;
    const product = getProductDetails(store, req.params.id, userId, now);
    const funds = req.telegramUser ? getUserFunds(store, userId, now) : null;
    res.json({
      product,
      funds,
      balance: funds?.balance ?? null,
      serverTime: new Date(now).toISOString(),
    });
  });

  api.post(
    '/products/:id/bids',
    asyncHandler(async (req, res) => {
      const user = requireUser(req);
      enforceLimit(bidLimiter, user.id, res);
      const profile = req.profile;
      let amount = req.body?.amount;
      if (typeof amount === 'string' && amount.trim() !== '') {
        amount = Number(amount.replace(',', '.').trim());
      }
      const bidder = {
        id: user.id,
        firstName: profile.firstName,
        lastName: profile.lastName,
        username: profile.username,
      };
      const result = placeBid(store, {
        productId: req.params.id,
        user: bidder,
        amount,
        snipeWindowMs: config.auctionSnipeWindowMs,
      });

      if (result.previousLeader && botService && store.hasUser(result.previousLeader.userId)) {
        Promise.resolve(
          botService.notifyOutbid({
            product: result.product,
            previousLeader: result.previousLeader,
            bid: result.bid,
            bidderName: displayName(bidder),
            extended: result.extended,
          }),
        ).catch((error) => {
          logger.error(`[api] Ошибка уведомления о перебитой ставке: ${error.message}`);
        });
      }

      const product = getProductDetails(store, req.params.id, user.id);
      const funds = getUserFunds(store, user.id);
      res.status(201).json({
        ok: true,
        bid: result.bid,
        product,
        extended: result.extended,
        balance: result.balance,
        funds,
        outbidNotified: Boolean(result.previousLeader),
      });
    }),
  );

  api.get('/me/bids', (req, res) => {
    const user = requireUser(req);
    res.json(getUserReport(store, user.id));
  });

  api.post(
    '/me/report',
    asyncHandler(async (req, res) => {
      const user = requireUser(req);
      enforceLimit(reportLimiter, user.id, res);
      if (!botService) {
        throw new HttpError(
          503,
          'BOT_UNAVAILABLE',
          'Отправка отчёта в Telegram недоступна: бот не настроен.',
        );
      }
      try {
        await botService.sendReport(user.id);
      } catch (error) {
        logger.warn(`[api] Не удалось отправить отчёт пользователю ${user.id}: ${error?.message}`);
        throw new HttpError(
          409,
          'REPORT_FAILED',
          'Не удалось отправить сообщение. Откройте чат с ботом, отправьте /start и попробуйте снова.',
        );
      }
      res.json({ ok: true });
    }),
  );

  app.use('/api', api);

  app.use(
    express.static(publicDir, {
      index: false,
      maxAge: config.devMode ? 0 : '1h',
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Метод не найден.' },
      });
    }
    next();
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (res.headersSent) return res.end();
    if (error instanceof AuthError) {
      return res.status(401).json({
        error: { code: error.code, message: error.message },
      });
    }
    if (error instanceof AuctionError) {
      return res.status(error.status).json({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      });
    }
    if (error instanceof HttpError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message },
      });
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: { code: 'INVALID_JSON', message: 'Некорректный JSON в запросе.' },
      });
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'Слишком большой запрос.' },
      });
    }
    logger.error('[api] Внутренняя ошибка:', error);
    return res.status(500).json({
      error: { code: 'INTERNAL', message: 'Внутренняя ошибка сервера.' },
    });
  });

  return app;
}
