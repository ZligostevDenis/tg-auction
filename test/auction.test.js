import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Store } from '../src/store.js';
import {
  AuctionError,
  closeExpiredAuctions,
  getProductDetails,
  getUserFunds,
  getUserReport,
  listProducts,
  placeBid,
} from '../src/auction.js';
import { createApp } from '../src/app.js';
import { AuthError, signInitData, validateInitData } from '../src/telegramAuth.js';

function tempStore() {
  const file = path.join(os.tmpdir(), `tg-auction-test-${crypto.randomUUID()}.json`);
  const store = new Store(file);
  store.load(1_800_000_000_000);
  return { store, file };
}

test('store seeds catalog and persists changes', () => {
  const { store, file } = tempStore();
  try {
    assert.equal(store.data.products.length, 10);
    assert.ok(store.data.bids.length > 0);
    assert.ok(fs.existsSync(file));

    store.upsertUser({ id: 42, firstName: 'Иван', username: 'ivan' });
    assert.equal(store.hasUser(42), true);
    assert.equal(store.hasUser(43), false);
    assert.equal(store.data.users['42'].balance, 1_000_000);

    const reloaded = new Store(file);
    reloaded.load();
    assert.equal(reloaded.data.users['42'].firstName, 'Иван');
    assert.equal(reloaded.data.users['42'].balance, 1_000_000);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('placeBid validates minimum, increment, own leading and notifies previous leader', () => {
  const { store, file } = tempStore();
  try {
    const now = Date.parse('2026-12-24T10:00:00.000Z');
    const user1 = { id: 101, firstName: 'Анна' };
    const user2 = { id: 102, firstName: 'Борис' };

    // Lotto without seed bids: start at startingBid.
    assert.throws(
      () => placeBid(store, { productId: 'samsung-990-pro-2tb', user: user1, amount: 11999, now }),
      (error) => error instanceof AuctionError && error.code === 'BID_TOO_LOW',
    );

    const first = placeBid(store, {
      productId: 'samsung-990-pro-2tb',
      user: user1,
      amount: 12000,
      now,
    });
    assert.equal(first.product.currentBid, 12000);
    assert.equal(first.product.minNextBid, 12250);
    assert.equal(first.product.isLeading, true);
    assert.equal(first.previousLeader, null);
    assert.equal(first.balance, 988_000);

    assert.throws(
      () =>
        placeBid(store, {
          productId: 'samsung-990-pro-2tb',
          user: user1,
          amount: 12500,
          now: now + 1000,
        }),
      (error) => error instanceof AuctionError && error.code === 'ALREADY_LEADING',
    );

    assert.throws(
      () =>
        placeBid(store, {
          productId: 'samsung-990-pro-2tb',
          user: user2,
          amount: 12200,
          now: now + 2000,
        }),
      (error) =>
        error instanceof AuctionError &&
        error.code === 'BID_TOO_LOW' &&
        error.details.minNextBid === 12250,
    );

    const second = placeBid(store, {
      productId: 'samsung-990-pro-2tb',
      user: user2,
      amount: 12250,
      now: now + 3000,
    });
    assert.equal(second.product.currentBid, 12250);
    assert.equal(second.product.isLeading, true);
    assert.equal(second.product.leaderName, 'Борис');
    assert.deepEqual(second.previousLeader, { userId: 101, userName: 'Анна', amount: 12000 });
    // Средства Анны вернулись после перебитой ставки, а ставка Бориса списана с баланса.
    assert.equal(second.balance, 987_750);
    assert.equal(store.data.users['101'].balance, 1_000_000);

    const detailsUser1 = getProductDetails(store, 'samsung-990-pro-2tb', 101, now + 4000);
    assert.equal(detailsUser1.isLeading, false);
    assert.equal(detailsUser1.myBid, 12000);
    assert.equal(detailsUser1.minNextBid, 12500);
    assert.equal(detailsUser1.bids.length, 2);
    assert.equal(detailsUser1.bids[0].isMine, false);
    assert.equal(detailsUser1.bids[0].isTop, true);

    const reportUser1 = getUserReport(store, 101, now + 4000);
    assert.equal(reportUser1.summary.outbid, 1);
    assert.equal(reportUser1.items[0].status, 'outbid');
    assert.equal(reportUser1.items[0].currentBid, 12250);
    assert.equal(reportUser1.funds.balance, 1_000_000);
    assert.equal(reportUser1.funds.held, 0);

    const reportUser2 = getUserReport(store, 102, now + 4000);
    assert.equal(reportUser2.summary.leading, 1);
    assert.equal(reportUser2.items[0].status, 'leading');
    assert.equal(reportUser2.funds.balance, 987_750);
    assert.equal(reportUser2.funds.held, 12250);
    assert.equal(reportUser2.funds.total, 1_000_000);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('bid in last 2 minutes extends auction and ended auctions reject bids', () => {
  const { store, file } = tempStore();
  try {
    const product = store.data.products.find((item) => item.id === 'kingston-fury-32gb');
    const now = new Date(product.endsAt).getTime() - 30_000;
    const result = placeBid(store, {
      productId: product.id,
      user: { id: 201, firstName: 'Дина' },
      amount: product.startingBid + 1000,
      now,
      snipeWindowMs: 120000,
    });
    assert.equal(result.extended, true);
    assert.equal(new Date(product.endsAt).getTime(), now + 120000);

    const afterEnd = now + 200000;
    assert.throws(
      () =>
        placeBid(store, {
          productId: product.id,
          user: { id: 202, firstName: 'Егор' },
          amount: 999999,
          now: afterEnd,
        }),
      (error) => error instanceof AuctionError && error.code === 'AUCTION_ENDED',
    );

    const finished = closeExpiredAuctions(store, afterEnd);
    assert.equal(finished.length, 1);
    assert.equal(finished[0].winner.userId, 201);
    assert.equal(closeExpiredAuctions(store, afterEnd + 1000).length, 0);

    const report = getUserReport(store, 201, afterEnd + 2000);
    assert.equal(report.items[0].status, 'won');
    assert.equal(report.summary.won, 1);
    // Выигранная ставка остаётся списанной с баланса.
    assert.equal(report.funds.balance, 1_000_000 - 9500);
    assert.equal(report.funds.held, 0);
    assert.equal(report.funds.spent, 9500);
    assert.equal(report.funds.total, 1_000_000);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('new users get 1,000,000 RUB and cannot bid above available balance', () => {
  const { store, file } = tempStore();
  try {
    const now = Date.parse('2026-12-24T10:00:00.000Z');
    const spender = { id: 301, firstName: 'Глеб' };
    const rival = { id: 302, firstName: 'Дарья' };

    const first = placeBid(store, {
      productId: 'keychron-q1-pro',
      user: spender,
      amount: 992_000,
      now,
    });
    assert.equal(first.balance, 8000);

    assert.throws(
      () =>
        placeBid(store, {
          productId: 'corsair-rm850x',
          user: spender,
          amount: 9500,
          now: now + 1000,
        }),
      (error) =>
        error instanceof AuctionError &&
        error.code === 'INSUFFICIENT_FUNDS' &&
        error.details.balance === 8000 &&
        error.details.required === 9500,
    );

    // Соперник перебивает ставку — деньги Глеба возвращаются на баланс.
    const outbid = placeBid(store, {
      productId: 'keychron-q1-pro',
      user: rival,
      amount: 992_250,
      now: now + 2000,
    });
    assert.equal(outbid.balance, 7750);
    assert.equal(store.data.users['301'].balance, 1_000_000);

    const nextBid = placeBid(store, {
      productId: 'corsair-rm850x',
      user: spender,
      amount: 9500,
      now: now + 3000,
    });
    assert.equal(nextBid.balance, 990_500);

    const funds = getUserFunds(store, 301, now + 3000);
    assert.equal(funds.balance, 990_500);
    assert.equal(funds.held, 9500);
    assert.equal(funds.initialBalance, 1_000_000);
    assert.equal(funds.total, 1_000_000);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('listProducts marks personal leading state and hides other users bids', () => {
  const { store, file } = tempStore();
  try {
    const products = listProducts(store, 900000003, Date.parse('2026-12-24T00:00:00.000Z'));
    const gpu = products.find((item) => item.id === 'rtx-5070-ti');
    // Seed leader is demo user 900000002.
    assert.equal(gpu.isLeading, false);
    assert.equal(gpu.currentBid, 82000);
    assert.equal(gpu.minNextBid, 83000);
    const cpu = products.find((item) => item.id === 'ryzen-7-9800x3d');
    assert.equal(cpu.isLeading, true);
    assert.equal(cpu.myBid, 40000);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('telegram initData validation accepts valid signature and rejects tampering', () => {
  const token = '123456:TEST_TOKEN';
  const initData = signInitData(
    { id: 777, firstName: 'Ольга', lastName: 'Тестова', username: 'olga' },
    token,
    { now: Date.now() },
  );
  const parsed = validateInitData(initData, token, { maxAgeSeconds: 3600 });
  assert.equal(parsed.user.id, 777);
  assert.equal(parsed.user.firstName, 'Ольга');

  const tampered = initData.replace('777', '778');
  assert.throws(
    () => validateInitData(tampered, token, { maxAgeSeconds: 3600 }),
    (error) => error instanceof AuthError,
  );

  const expired = signInitData({ id: 5, firstName: 'Старый' }, token, {
    now: Date.now() - 48 * 3600 * 1000,
  });
  assert.throws(
    () => validateInitData(expired, token, { maxAgeSeconds: 3600 }),
    (error) => error instanceof AuthError,
  );
});

test('HTTP API requires Telegram auth, accepts bids and triggers outbid/report notifications', async () => {
  const { store, file } = tempStore();
  const token = '123456:TEST_TOKEN';
  const outbidCalls = [];
  const reportCalls = [];
  const botService = {
    async notifyOutbid(payload) {
      outbidCalls.push(payload);
      return true;
    },
    async sendReport(userId) {
      reportCalls.push(userId);
    },
  };
  const config = {
    botToken: token,
    appUrl: 'https://zligostevdenis.github.io/tg-auction',
    allowedOrigins: ['https://zligostevdenis.github.io', 'null'],
    devMode: false,
    initDataMaxAgeSeconds: 3600,
    auctionSnipeWindowMs: 120000,
  };
  const app = createApp({ config, store, botService, logger: { error() {}, warn() {}, log() {} } });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const init1 = signInitData({ id: 501, firstName: 'Кирилл' }, token);
  const init2 = signInitData({ id: 502, firstName: 'Лена' }, token);
  const call = async (urlPath, { initData, method = 'GET', body } = {}) => {
    const headers = {};
    if (initData) headers['X-Telegram-Init-Data'] = initData;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(baseUrl + urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    return { status: response.status, data, headers: response.headers };
  };

  try {
    let response = await call('/api/me');
    assert.equal(response.status, 401);
    assert.equal(response.data.error.code, 'UNAUTHORIZED');

    response = await call('/api/me', { initData: init1 });
    assert.equal(response.status, 200);
    assert.equal(response.data.user.id, 501);
    assert.equal(response.data.user.balance, 1_000_000);
    assert.equal(response.data.user.funds.balance, 1_000_000);

    response = await call('/api/products', { initData: init1 });
    assert.equal(response.status, 200);
    assert.equal(response.data.products.length, 10);
    const lot = response.data.products.find((item) => item.id === 'corsair-rm850x');
    assert.equal(lot.currentBid, 9500);
    assert.equal(lot.minNextBid, 9500);

    response = await call('/api/products/corsair-rm850x/bids', {
      initData: init1,
      method: 'POST',
      body: { amount: 9000 },
    });
    assert.equal(response.status, 400);
    assert.equal(response.data.error.code, 'BID_TOO_LOW');

    response = await call('/api/products/corsair-rm850x/bids', {
      initData: init1,
      method: 'POST',
      body: { amount: 9500 },
    });
    assert.equal(response.status, 201);
    assert.equal(response.data.product.isLeading, true);
    assert.equal(response.data.product.minNextBid, 9750);
    assert.equal(response.data.balance, 990_500);
    assert.equal(response.data.funds.held, 9500);
    assert.equal(outbidCalls.length, 0);

    response = await call('/api/products/corsair-rm850x/bids', {
      initData: init2,
      method: 'POST',
      body: { amount: 9750 },
    });
    assert.equal(response.status, 201);
    assert.equal(response.data.outbidNotified, true);
    assert.equal(response.data.balance, 990_250);
    assert.equal(outbidCalls.length, 1);
    assert.equal(outbidCalls[0].previousLeader.userId, 501);
    assert.equal(outbidCalls[0].previousLeader.amount, 9500);
    assert.equal(outbidCalls[0].bid.amount, 9750);
    assert.equal(outbidCalls[0].bidderName, 'Лена');

    // Кириллу вернули замороженные 9500 ₽ после того, как его ставку перебили.
    response = await call('/api/me', { initData: init1 });
    assert.equal(response.status, 200);
    assert.equal(response.data.user.balance, 1_000_000);
    assert.equal(response.data.user.funds.held, 0);

    // Лена тратит почти весь баланс на другой лот, после чего не может сделать ставку.
    response = await call('/api/products/keychron-q1-pro/bids', {
      initData: init2,
      method: 'POST',
      body: { amount: 990_000 },
    });
    assert.equal(response.status, 201);
    assert.equal(response.data.balance, 250);

    response = await call('/api/products/samsung-990-pro-2tb/bids', {
      initData: init2,
      method: 'POST',
      body: { amount: 12000 },
    });
    assert.equal(response.status, 400);
    assert.equal(response.data.error.code, 'INSUFFICIENT_FUNDS');
    assert.equal(response.data.error.details.balance, 250);

    response = await call('/api/me/bids', { initData: init1 });
    assert.equal(response.status, 200);
    assert.equal(response.data.summary.outbid, 1);
    assert.equal(response.data.items[0].productId, 'corsair-rm850x');
    assert.equal(response.data.funds.balance, 1_000_000);

    response = await call('/api/me/report', { initData: init1, method: 'POST' });
    assert.equal(response.status, 200);
    assert.deepEqual(reportCalls, [501]);

    // Повторная отправка отчёта ограничена по частоте.
    for (let i = 0; i < 2; i += 1) {
      response = await call('/api/me/report', { initData: init1, method: 'POST' });
      assert.equal(response.status, 200);
    }
    response = await call('/api/me/report', { initData: init1, method: 'POST' });
    assert.equal(response.status, 429);
    assert.equal(response.data.error.code, 'RATE_LIMITED');
    assert.ok(Number(response.headers.get('retry-after')) >= 1);

    response = await call('/api/health');
    assert.equal(response.status, 200);
    assert.equal(response.data.products, 10);

    const page = await fetch(baseUrl + '/');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.match(await page.text(), /PC Аукцион/);

    const apiResponse = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://zligostevdenis.github.io' },
    });
    assert.equal(apiResponse.status, 200);
    assert.equal(apiResponse.headers.get('cache-control'), 'no-store');
    assert.equal(
      apiResponse.headers.get('access-control-allow-origin'),
      'https://zligostevdenis.github.io',
    );

    const preflight = await fetch(`${baseUrl}/api/products/rtx-5070-ti/bids`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://zligostevdenis.github.io',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-telegram-init-data',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(
      preflight.headers.get('access-control-allow-origin'),
      'https://zligostevdenis.github.io',
    );
    assert.match(preflight.headers.get('access-control-allow-headers') || '', /X-Telegram-Init-Data/i);

    const forbiddenOrigin = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(forbiddenOrigin.status, 200);
    assert.equal(forbiddenOrigin.headers.get('access-control-allow-origin'), null);

    // Bothosting добавляет CSP sandbox, поэтому запросы со страницы приходят с Origin: null.
    const sandboxedOrigin = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'null' },
    });
    assert.equal(sandboxedOrigin.status, 200);
    assert.equal(sandboxedOrigin.headers.get('access-control-allow-origin'), 'null');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(file, { force: true });
  }
});
