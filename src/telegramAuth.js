import crypto from 'node:crypto';

export class AuthError extends Error {
  constructor(message = 'Требуется авторизация через Telegram.') {
    super(message);
    this.name = 'AuthError';
    this.status = 401;
    this.code = 'UNAUTHORIZED';
  }
}

/**
 * Валидация initData Telegram Web App согласно документации:
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function validateInitData(initData, botToken, options = {}) {
  if (!initData || typeof initData !== 'string') {
    throw new AuthError('Отсутствуют данные авторизации Telegram.');
  }
  if (!botToken) {
    throw new AuthError('Авторизация Mini App недоступна: не настроен BOT_TOKEN.');
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    throw new AuthError('Некорректные данные авторизации Telegram.');
  }
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const provided = Buffer.from(hash, 'hex');
  const expected = Buffer.from(calculatedHash, 'hex');
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    throw new AuthError('Подпись данных Telegram недействительна.');
  }

  const authDate = Number(params.get('auth_date'));
  const nowSeconds = Math.floor(Date.now() / 1000);
  const maxAge = Number(options.maxAgeSeconds ?? 86400);
  if (!Number.isFinite(authDate) || authDate <= 0) {
    throw new AuthError('Не указано время авторизации Telegram.');
  }
  if (nowSeconds - authDate > maxAge) {
    throw new AuthError('Сессия Mini App устарела. Перезапустите приложение.');
  }
  if (authDate - nowSeconds > 300) {
    throw new AuthError('Некорректное время авторизации Telegram.');
  }

  let user;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    user = null;
  }
  if (!user || typeof user !== 'object' || !Number.isInteger(Number(user.id))) {
    throw new AuthError('В данных Telegram отсутствует пользователь.');
  }

  return {
    user: {
      id: Number(user.id),
      firstName: user.first_name || '',
      lastName: user.last_name || '',
      username: user.username || '',
      languageCode: user.language_code || '',
      isPremium: Boolean(user.is_premium),
    },
    authDate,
    queryId: params.get('query_id') || null,
    startParam: params.get('start_param') || null,
  };
}

export function signInitData(user, botToken, options = {}) {
  const authDate = Math.floor((options.now ?? Date.now()) / 1000);
  const params = new URLSearchParams();
  params.set('auth_date', String(authDate));
  params.set('query_id', options.queryId || 'AAHdF6IQAAAAAN0XohDhrOrc');
  params.set(
    'user',
    JSON.stringify({
      id: user.id,
      first_name: user.firstName || user.first_name || 'Test',
      last_name: user.lastName || user.last_name || '',
      username: user.username || 'test_user',
      language_code: 'ru',
    }),
  );
  if (options.startParam) params.set('start_param', options.startParam);

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}
