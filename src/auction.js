import crypto from 'node:crypto';
import { INITIAL_BALANCE } from './constants.js';
import { displayName } from './utils.js';

export class AuctionError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'AuctionError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function getProductBids(data, productId) {
  return data.bids.filter((bid) => bid.productId === productId);
}

function pickTopBid(bids) {
  let top = null;
  for (const bid of bids) {
    if (!top || bid.amount > top.amount) top = bid;
  }
  return top;
}

export function getProductState(data, product, now = Date.now()) {
  const productBids = getProductBids(data, product.id);
  const top = pickTopBid(productBids);
  const endsAtMs = new Date(product.endsAt).getTime();
  const ended = now >= endsAtMs;
  const currentBid = top ? top.amount : product.startingBid;
  const minNextBid = top ? top.amount + product.minIncrement : product.startingBid;
  return {
    productBids,
    top,
    endsAtMs,
    ended,
    currentBid,
    minNextBid,
    bidCount: productBids.length,
  };
}

export function serializeProduct(data, product, userId = null, now = Date.now()) {
  const state = getProductState(data, product, now);
  const numericUserId = userId == null ? null : Number(userId);
  const userBids = numericUserId == null
    ? []
    : state.productBids.filter((bid) => Number(bid.userId) === numericUserId);
  const myBid = userBids.length ? Math.max(...userBids.map((bid) => bid.amount)) : null;
  const isLeading = numericUserId != null && state.top != null && Number(state.top.userId) === numericUserId;

  return {
    id: product.id,
    name: product.name,
    category: product.category,
    shortDescription: product.shortDescription,
    description: product.description,
    specs: product.specs || {},
    image: product.image,
    condition: product.condition || 'Новый',
    startingBid: product.startingBid,
    minIncrement: product.minIncrement,
    currentBid: state.currentBid,
    hasBids: state.bidCount > 0,
    minNextBid: state.minNextBid,
    bidCount: state.bidCount,
    endsAt: product.endsAt,
    ended: state.ended,
    featured: Boolean(product.featured),
    leaderName: state.top ? state.top.userName : null,
    isLeading,
    myBid,
    isWinner: state.ended && isLeading,
    winnerName: state.ended && state.top ? state.top.userName : null,
    timeLeftMs: Math.max(0, state.endsAtMs - now),
  };
}

export function listProducts(store, userId = null, now = Date.now()) {
  return store.data.products.map((product) => serializeProduct(store.data, product, userId, now));
}

/**
 * Финансовая сводка пользователя:
 * balance — свободные деньги на балансе;
 * held — сумма текущих лидирующих ставок по активным лотам (уже списана с баланса);
 * spent — сумма выигранных лотов (списана с баланса навсегда).
 */
export function getUserFunds(store, userId, now = Date.now()) {
  const numericUserId = Number(userId);
  const record = store.data.users[String(userId)];
  const balance =
    typeof record?.balance === 'number' ? record.balance : INITIAL_BALANCE;
  let held = 0;
  let spent = 0;
  for (const product of store.data.products) {
    const state = getProductState(store.data, product, now);
    if (!state.top || Number(state.top.userId) !== numericUserId) continue;
    if (state.ended) spent += state.top.amount;
    else held += state.top.amount;
  }
  return {
    balance,
    held,
    spent,
    initialBalance: INITIAL_BALANCE,
    total: balance + held + spent,
  };
}

export function getProductDetails(store, productId, userId = null, now = Date.now()) {
  const product = store.data.products.find((item) => item.id === productId);
  if (!product) {
    throw new AuctionError(404, 'NOT_FOUND', 'Лот не найден.');
  }
  const serialized = serializeProduct(store.data, product, userId, now);
  const state = getProductState(store.data, product, now);
  const numericUserId = userId == null ? null : Number(userId);
  const bids = [...state.productBids]
    .sort((a, b) => {
      const timeDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return timeDiff !== 0 ? timeDiff : b.amount - a.amount;
    })
    .slice(0, 40)
    .map((bid) => ({
      id: bid.id,
      amount: bid.amount,
      userName: bid.userName,
      createdAt: bid.createdAt,
      isMine: numericUserId != null && Number(bid.userId) === numericUserId,
      isTop: state.top != null && bid.id === state.top.id,
    }));
  return { ...serialized, bids };
}

export function placeBid(store, params) {
  const {
    productId,
    user,
    amount,
    now = Date.now(),
    snipeWindowMs = 120000,
  } = params;
  const data = store.data;
  const product = data.products.find((item) => item.id === productId);
  if (!product) {
    throw new AuctionError(404, 'NOT_FOUND', 'Лот не найден.');
  }
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new AuctionError(400, 'INVALID_AMOUNT', 'Укажите сумму ставки числом.');
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new AuctionError(400, 'INVALID_AMOUNT', 'Ставка должна быть целым положительным числом рублей.');
  }
  if (amount > 100_000_000) {
    throw new AuctionError(400, 'INVALID_AMOUNT', 'Слишком большая сумма ставки.');
  }

  const state = getProductState(data, product, now);
  if (state.ended) {
    throw new AuctionError(409, 'AUCTION_ENDED', 'Торги по этому лоту уже завершены.');
  }

  const numericUserId = Number(user.id);
  if (state.top && Number(state.top.userId) === numericUserId) {
    throw new AuctionError(409, 'ALREADY_LEADING', 'Вы уже лидируете в этом лоте. Дождитесь ставки соперника.');
  }

  if (amount < state.minNextBid) {
    const message = state.top
      ? `Ставка должна быть не ниже ${state.minNextBid.toLocaleString('ru-RU')} ₽ (текущая + шаг ${product.minIncrement.toLocaleString('ru-RU')} ₽).`
      : `Минимальная ставка — ${state.minNextBid.toLocaleString('ru-RU')} ₽.`;
    throw new AuctionError(400, 'BID_TOO_LOW', message, {
      minNextBid: state.minNextBid,
      currentBid: state.currentBid,
      minIncrement: product.minIncrement,
    });
  }

  // Гарантируем запись пользователя: новый пользователь получает стартовый баланс.
  let userRecord = data.users[String(numericUserId)];
  if (!userRecord) {
    userRecord = store.upsertUser({
      id: numericUserId,
      firstName: user.firstName ?? '',
      lastName: user.lastName ?? '',
      username: user.username ?? '',
    });
  }
  if (typeof userRecord.balance !== 'number') {
    userRecord.balance = INITIAL_BALANCE;
  }
  if (userRecord.balance < amount) {
    throw new AuctionError(
      400,
      'INSUFFICIENT_FUNDS',
      `Недостаточно средств на балансе: доступно ${userRecord.balance.toLocaleString('ru-RU')} ₽, для ставки нужно ${amount.toLocaleString('ru-RU')} ₽.`,
      { balance: userRecord.balance, required: amount },
    );
  }

  const createdAt = new Date(now).toISOString();
  const bid = {
    id: crypto.randomUUID(),
    productId: product.id,
    userId: numericUserId,
    userName: displayName(user),
    username: user.username || '',
    amount,
    createdAt,
  };

  // Замораживаем сумму новой ставки и возвращаем средства предыдущему лидеру.
  userRecord.balance -= amount;
  if (state.top && Number(state.top.userId) !== numericUserId) {
    const previousLeaderRecord = data.users[String(state.top.userId)];
    if (previousLeaderRecord) {
      if (typeof previousLeaderRecord.balance !== 'number') {
        previousLeaderRecord.balance = INITIAL_BALANCE;
      }
      previousLeaderRecord.balance += state.top.amount;
    }
  }
  data.bids.push(bid);

  let extended = false;
  if (snipeWindowMs > 0 && state.endsAtMs - now < snipeWindowMs) {
    product.endsAt = new Date(now + snipeWindowMs).toISOString();
    extended = true;
  }

  store.save();

  const previousLeader = state.top && Number(state.top.userId) !== numericUserId
    ? {
        userId: Number(state.top.userId),
        userName: state.top.userName,
        amount: state.top.amount,
      }
    : null;

  return {
    bid: {
      id: bid.id,
      amount: bid.amount,
      createdAt: bid.createdAt,
      userName: bid.userName,
    },
    product: serializeProduct(data, product, numericUserId, now),
    previousLeader,
    extended,
    balance: userRecord.balance,
  };
}

export function getUserReport(store, userId, now = Date.now()) {
  const data = store.data;
  const numericUserId = Number(userId);
  const byProduct = new Map();

  for (const bid of data.bids) {
    if (Number(bid.userId) !== numericUserId) continue;
    const entry = byProduct.get(bid.productId) || [];
    entry.push(bid);
    byProduct.set(bid.productId, entry);
  }

  const items = [];
  for (const [productId, userBids] of byProduct.entries()) {
    const product = data.products.find((item) => item.id === productId);
    if (!product) continue;
    const state = getProductState(data, product, now);
    if (!state.top) continue;
    const myBid = Math.max(...userBids.map((bid) => bid.amount));
    const isLeading = Number(state.top.userId) === numericUserId;
    let status;
    if (state.ended) {
      status = isLeading ? 'won' : 'lost';
    } else {
      status = isLeading ? 'leading' : 'outbid';
    }
    items.push({
      productId: product.id,
      name: product.name,
      category: product.category,
      image: product.image,
      myBid,
      myBidCount: userBids.length,
      currentBid: state.currentBid,
      minNextBid: state.minNextBid,
      bidCount: state.bidCount,
      leaderName: state.top.userName,
      endsAt: product.endsAt,
      ended: state.ended,
      status,
      isLeading,
    });
  }

  const order = { leading: 0, outbid: 1, won: 2, lost: 3 };
  items.sort((a, b) => {
    const byStatus = order[a.status] - order[b.status];
    if (byStatus !== 0) return byStatus;
    return new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime();
  });

  const summary = {
    total: items.length,
    leading: items.filter((item) => item.status === 'leading').length,
    outbid: items.filter((item) => item.status === 'outbid').length,
    won: items.filter((item) => item.status === 'won').length,
    lost: items.filter((item) => item.status === 'lost').length,
    totalBids: byProduct.size ? [...byProduct.values()].reduce((sum, list) => sum + list.length, 0) : 0,
  };

  const funds = getUserFunds(store, numericUserId, now);

  return {
    generatedAt: new Date(now).toISOString(),
    balance: funds.balance,
    funds,
    summary,
    items,
  };
}

export function closeExpiredAuctions(store, now = Date.now()) {
  let changed = false;
  const finished = [];
  for (const product of store.data.products) {
    if (product.closedNotified) continue;
    const endsAtMs = new Date(product.endsAt).getTime();
    if (now < endsAtMs) continue;
    product.closedNotified = true;
    changed = true;
    const state = getProductState(store.data, product, now);
    if (state.top) {
      finished.push({
        product,
        winner: state.top,
        finalBid: state.top.amount,
      });
    }
  }
  if (changed) store.save();
  return finished;
}
