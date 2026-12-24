const tg = window.Telegram?.WebApp;
const initData = tg?.initData || '';

// На GitHub Pages фронтенд обращается к API на Bothosting; локально — к своему origin.
function resolveApiBase() {
  const configured = String(window.AUCTION_API_BASE || '').replace(/\/+$/, '');
  if (configured) return configured;
  if (/\.github\.io$/i.test(window.location.hostname)) {
    return 'https://tg-auction.bothosting-sites.pages.dev';
  }
  return '';
}
const API_BASE = resolveApiBase();

const state = {
  user: null,
  products: [],
  categories: [],
  activeCategory: 'Все',
  search: '',
  sort: 'ending',
  clockOffset: 0,
  snipeWindowMs: 120000,
  activeProductId: null,
  activeDetail: null,
  balance: null,
  funds: null,
  myReport: null,
  reportSending: false,
  refreshTimer: null,
};

const $ = (id) => document.getElementById(id);

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return char;
    }
  });

// Абсолютный базовый адрес ассетов. Важно: даже если Telegram открыл /tg-auction
// без завершающего слэша, картинки должны браться из /tg-auction/images/, а не из /images/.
function resolveAssetBase() {
  try {
    const url = new URL(window.location.href);
    let pathname = url.pathname;
    if (!pathname.endsWith('/')) pathname += '/';
    if (/\.github\.io$/i.test(url.hostname) && pathname === '/') {
      pathname = '/tg-auction/';
    }
    return `${url.origin}${pathname}`;
  } catch {
    return 'https://zligostevdenis.github.io/tg-auction/';
  }
}
const ASSET_BASE = resolveAssetBase();

// Абсолютный URL картинки + версия, чтобы обойти кэш старых неудачных загрузок в WebView Telegram.
// PNG — основной формат (надёжнее в WebView Telegram), SVG остаётся запасным вариантом.
function imageUrl(path) {
  const raw = String(path || '');
  if (!raw) return '';
  try {
    const url = /^https?:\/\//i.test(raw)
      ? new URL(raw)
      : new URL(raw.replace(/^\/+/, ''), ASSET_BASE);
    if (/\.svg$/i.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\.svg$/i, '.png');
    }
    url.searchParams.set('v', '5');
    return url.href;
  } catch {
    return raw;
  }
}

// Если PNG не загрузился — пробуем исходный SVG, затем ещё раз с новым query.
window.addEventListener(
  'error',
  (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || img.dataset.retried) return;
    img.dataset.retried = '1';
    try {
      const url = new URL(img.src, window.location.href);
      if (/\.png$/i.test(url.pathname)) {
        url.pathname = url.pathname.replace(/\.png$/i, '.svg');
      }
      url.searchParams.set('retry', String(Date.now()));
      img.src = url.href;
    } catch {
      // ignore
    }
  },
  true,
);

const formatNum = (amount) => new Intl.NumberFormat('ru-RU').format(Number(amount) || 0);
const formatMoney = (amount) => `${formatNum(amount)} ₽`;

function plural(count, forms) {
  const n10 = count % 10;
  const n100 = count % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
  return forms[2];
}

function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');
}

function haptic(type = 'light') {
  try {
    if (!tg?.HapticFeedback) return;
    if (type === 'success' || type === 'error' || type === 'warning') {
      tg.HapticFeedback.notificationOccurred(type);
    } else {
      tg.HapticFeedback.impactOccurred('light');
    }
  } catch {
    // ignore
  }
}

function toast(message, type = 'info') {
  const container = $('toastContainer');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  const icon = type === 'success' ? '✅' : type === 'error' ? '⚠️' : 'ℹ️';
  const iconSpan = document.createElement('span');
  iconSpan.textContent = icon;
  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  node.append(iconSpan, textSpan);
  container.append(node);
  setTimeout(() => {
    node.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    node.style.opacity = '0';
    node.style.transform = 'translateY(-6px)';
    setTimeout(() => node.remove(), 220);
  }, 3600);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (initData) headers['X-Telegram-Init-Data'] = initData;
  const devUser = new URLSearchParams(window.location.search).get('dev_user');
  if (!initData && devUser) headers['X-Dev-User-Id'] = devUser;
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `Ошибка сервера (${response.status})`);
    error.status = response.status;
    error.code = payload?.error?.code;
    error.details = payload?.error?.details;
    throw error;
  }
  return payload;
}

function serverNow() {
  return Date.now() + state.clockOffset;
}

function timeParts(endsAt) {
  const diff = new Date(endsAt).getTime() - serverNow();
  if (!Number.isFinite(diff) || diff <= 0) {
    return { ended: true, text: 'завершён', diff: 0 };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  let text;
  if (days > 0) text = `${days} д ${hours} ч`;
  else if (hours > 0) text = `${hours} ч ${minutes} м`;
  else if (minutes > 0) text = `${minutes} м ${seconds} с`;
  else text = `${seconds} с`;
  return { ended: false, text, diff, urgent: diff < 10 * 60 * 1000 };
}

function formatUntil(iso) {
  const date = new Date(iso);
  const now = new Date(serverNow());
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return `сегодня, ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return `завтра, ${time}`;
  return `${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}, ${time}`;
}

function formatRelative(iso) {
  const diff = serverNow() - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 60000) return 'только что';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) return `${minutes} ${plural(minutes, ['минуту', 'минуты', 'минут'])} назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${plural(hours, ['час', 'часа', 'часов'])} назад`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${plural(days, ['день', 'дня', 'дней'])} назад`;
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function initTelegram() {
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    try {
      tg.setHeaderColor?.('secondary_bg_color');
    } catch {
      // older Telegram clients
    }
    try {
      tg.setBackgroundColor?.('bg_color');
    } catch {
      // older Telegram clients
    }
  } catch {
    // ignore
  }
}

/* ---------- Data loading ---------- */

async function loadProducts() {
  const data = await api('/api/products');
  state.products = data.products;
  state.categories = data.categories;
  state.clockOffset = new Date(data.serverTime).getTime() - Date.now();
  state.snipeWindowMs = data.snipeWindowMs ?? 120000;
  if (data.funds) applyFunds(data.funds);
  renderChips();
  renderGrid();
  updateStats();
}

async function loadMyBids({ silent = false } = {}) {
  try {
    const report = await api('/api/me/bids');
    state.myReport = report;
    if (report.funds) applyFunds(report.funds);
    updateMyBidsBadge();
    updateStats();
    if (isOverlayOpen('bids')) renderBidsSheet(report);
  } catch (error) {
    if (!silent) console.warn('Не удалось загрузить мои ставки:', error.message);
  }
}

/* ---------- Rendering: catalog ---------- */

function visibleProducts() {
  const query = state.search.trim().toLowerCase();
  let list = state.products.filter((product) => {
    const matchesCategory =
      state.activeCategory === 'Все' || product.category === state.activeCategory;
    if (!matchesCategory) return false;
    if (!query) return true;
    const haystack = `${product.name} ${product.category} ${product.shortDescription}`.toLowerCase();
    return haystack.includes(query);
  });

  list = [...list];
  switch (state.sort) {
    case 'price-asc':
      list.sort((a, b) => a.currentBid - b.currentBid);
      break;
    case 'price-desc':
      list.sort((a, b) => b.currentBid - a.currentBid);
      break;
    case 'bids':
      list.sort((a, b) => b.bidCount - a.bidCount || new Date(a.endsAt) - new Date(b.endsAt));
      break;
    case 'ending':
    default:
      list.sort(
        (a, b) =>
          Number(a.ended) - Number(b.ended) ||
          new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime(),
      );
      break;
  }
  return list;
}

function renderChips() {
  const container = $('chips');
  const categories = ['Все', ...state.categories];
  container.innerHTML = categories
    .map(
      (category) =>
        `<button class="chip ${category === state.activeCategory ? 'active' : ''}" type="button" role="tab" aria-selected="${category === state.activeCategory}" data-category="${esc(category)}">${esc(category)}</button>`,
    )
    .join('');
}

function cardCta(product) {
  if (product.ended) {
    if (product.isWinner) return '🏆 Вы выиграли лот';
    return 'Торги завершены';
  }
  if (product.isLeading) return '✓ Вы лидируете';
  if (product.hasBids) return '⚡️ Перебить ставку';
  return 'Сделать ставку';
}

function renderCard(product) {
  const timer = timeParts(product.endsAt);
  const priceLabel = product.ended
    ? 'Финальная цена'
    : product.isLeading
      ? 'Ваша ставка'
      : product.hasBids
        ? 'Текущая ставка'
        : 'Стартовая цена';
  const timerClass = timer.urgent ? 'urgent' : '';
  const bidsLabel = product.bidCount
    ? `<strong>${product.bidCount} ${plural(product.bidCount, ['ставка', 'ставки', 'ставок'])}</strong>`
    : '<strong>Ставок нет</strong>';
  const leaderLabel =
    product.ended && product.winnerName
      ? `🏆 ${esc(product.winnerName)}`
      : product.isLeading
        ? 'Вы — лидер'
        : product.leaderName
          ? `Лидер: ${esc(product.leaderName)}`
          : 'Успейте первым';

  return `
    <article class="card" data-id="${esc(product.id)}" tabindex="0" role="button" aria-label="${esc(product.name)}">
      <div class="card-media">
        <img src="${esc(imageUrl(product.image))}" alt="${esc(product.name)}" width="800" height="500" decoding="async" />
        <div class="card-tags">
          <span class="tag ${product.featured ? 'hot' : ''}">${product.featured ? '🔥 Хит торгов' : esc(product.category)}</span>
          <span class="tag card-timer ${timerClass}" data-timer="${esc(product.id)}">⏳ ${timer.text}</span>
        </div>
      </div>
      <div class="card-body">
        <div class="card-category">${esc(product.category)}</div>
        <h3 class="card-title">${esc(product.name)}</h3>
        <div class="card-spec">${esc(product.shortDescription)}</div>
        <div class="card-footer">
          <div>
            <span class="price-label">${priceLabel}</span>
            <span class="price-value">${formatNum(product.currentBid)}<small>₽</small></span>
          </div>
          <div class="card-bids">
            ${bidsLabel}
            <br />
            ${product.leaderName && !product.ended && !product.isLeading ? `<span>${leaderLabel}</span>` : `<span>${leaderLabel}</span>`}
          </div>
        </div>
        <span class="card-cta ${product.ended ? 'is-ended' : product.isLeading ? 'is-leading' : ''}">${cardCta(product)}</span>
      </div>
    </article>
  `;
}

function renderGrid() {
  const grid = $('grid');
  const empty = $('emptyState');
  const products = visibleProducts();
  if (!products.length) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  grid.innerHTML = products.map(renderCard).join('');
}

function updateStats() {
  const products = state.products;
  const active = products.filter((product) => !product.ended).length;
  const totalBids = products.reduce((sum, product) => sum + (product.bidCount || 0), 0);
  const leading = state.myReport
    ? state.myReport.summary.leading
    : products.filter((product) => product.isLeading && !product.ended).length;
  $('statLots').textContent = String(active);
  $('statBids').textContent = String(totalBids);
  $('statMine').textContent = String(leading);
}

function updateMyBidsBadge() {
  const badge = $('myBidsBadge');
  const outbid = state.myReport?.summary?.outbid || 0;
  if (outbid > 0) {
    badge.textContent = outbid > 9 ? '9+' : String(outbid);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function renderUser() {
  if (!state.user) return;
  $('userChip').hidden = false;
  const name = state.user.displayName || state.user.firstName || 'Пользователь';
  $('userName').textContent = name;
  $('userAvatar').textContent = initials(name);
  renderBalance();
}

function applyFunds(funds) {
  if (!funds) return;
  if (typeof funds.balance === 'number') state.balance = funds.balance;
  state.funds = funds;
  renderBalance();
}

function renderBalance() {
  if (typeof state.balance !== 'number') return;
  const chip = $('balanceChip');
  chip.hidden = false;
  $('balanceValue').textContent = formatMoney(state.balance);
  chip.classList.toggle('low', state.balance <= 0);
}

/* ---------- Timers ---------- */

function tickTimers() {
  let crossedEnd = false;
  document.querySelectorAll('[data-timer]').forEach((element) => {
    const product = state.products.find((item) => item.id === element.dataset.timer);
    if (!product) return;
    const timer = timeParts(product.endsAt);
    element.textContent = `⏳ ${timer.text}`;
    element.classList.toggle('urgent', Boolean(timer.urgent));
    if (timer.ended && !product.ended) {
      product.ended = true;
      product.isWinner = Boolean(product.isLeading);
      crossedEnd = true;
    }
  });

  document.querySelectorAll('[data-modal-timer]').forEach((element) => {
    const detail = state.activeDetail;
    if (!detail || detail.id !== element.dataset.modalTimer) return;
    const timer = timeParts(detail.endsAt);
    element.textContent = timer.ended ? 'Завершён' : timer.text;
    if (timer.ended && !detail.ended) {
      crossedEnd = true;
    }
  });

  if (crossedEnd) {
    renderGrid();
    updateStats();
    if (state.activeProductId) refreshActiveProduct();
  }
}

/* ---------- Product modal ---------- */

function isOverlayOpen(name) {
  return $(name === 'product' ? 'productOverlay' : 'bidsOverlay').classList.contains('open');
}

function updateBodyScroll() {
  const anyOpen = document.querySelector('.overlay.open');
  document.body.classList.toggle('no-scroll', Boolean(anyOpen));
}

function openOverlay(name) {
  const element = $(name === 'product' ? 'productOverlay' : 'bidsOverlay');
  element.classList.add('open');
  element.setAttribute('aria-hidden', 'false');
  updateBodyScroll();
}

function closeOverlay(name) {
  const element = $(name === 'product' ? 'productOverlay' : 'bidsOverlay');
  element.classList.remove('open');
  element.setAttribute('aria-hidden', 'true');
  if (name === 'product') {
    state.activeProductId = null;
    state.activeDetail = null;
  }
  updateBodyScroll();
}

function mergeProduct(fresh) {
  const index = state.products.findIndex((item) => item.id === fresh.id);
  if (index === -1) return;
  const { bids, ...rest } = fresh;
  state.products[index] = { ...state.products[index], ...rest };
}

async function openProduct(productId) {
  const base = state.products.find((item) => item.id === productId);
  if (!base) return;
  state.activeProductId = productId;
  state.activeDetail = null;
  $('productContent').innerHTML = `
    <div class="product-hero"><img src="${esc(imageUrl(base.image))}" alt="${esc(base.name)}" width="800" height="500" /></div>
    <div class="sheet-content">
      <div class="card-category">${esc(base.category)}</div>
      <h2 style="margin: 4px 0 16px; font-size: 21px; line-height: 1.18;">${esc(base.name)}</h2>
      <div class="skeleton" style="height: 210px;"></div>
    </div>
  `;
  openOverlay('product');
  await refreshActiveProduct();
}

async function refreshActiveProduct() {
  const productId = state.activeProductId;
  if (!productId) return;
  try {
    const data = await api(`/api/products/${encodeURIComponent(productId)}`);
    if (state.activeProductId !== productId) return;
    if (data.funds) applyFunds(data.funds);
    state.activeDetail = data.product;
    mergeProduct(data.product);
    renderProductModal(data.product);
    renderGrid();
    updateStats();
  } catch (error) {
    if (state.activeProductId !== productId) return;
    toast(error.message || 'Не удалось загрузить лот', 'error');
  }
}

function statusInfo(product) {
  if (product.ended) {
    if (product.isWinner) {
      return {
        dot: 'ended',
        text: `🏆 Поздравляем, вы выиграли этот лот за ${formatMoney(product.currentBid)}!`,
      };
    }
    if (product.winnerName) {
      return {
        dot: 'ended',
        text: `Торги завершены. Победитель: ${esc(product.winnerName)} · ${formatMoney(product.currentBid)}`,
      };
    }
    return { dot: 'ended', text: 'Торги завершены — ставок не было.' };
  }
  if (product.isLeading) {
    return {
      dot: 'leading',
      text: `Вы лидируете со ставкой ${formatMoney(product.myBid)}. Если вас перебьют — бот пришлёт уведомление.`,
    };
  }
  if (product.myBid) {
    return {
      dot: 'outbid',
      text: `Ваша ставка ${formatMoney(product.myBid)} перебита. Лидер: ${esc(product.leaderName)} (${formatMoney(product.currentBid)}).`,
    };
  }
  if (product.hasBids) {
    return {
      dot: '',
      text: `Текущая ставка — ${formatMoney(product.currentBid)}. Лидер: ${esc(product.leaderName)}. Сделайте ставку от ${formatMoney(product.minNextBid)}.`,
    };
  }
  return {
    dot: '',
    text: `Ставок пока нет. Стартовая цена — ${formatMoney(product.startingBid)}. Сделайте первую ставку.`,
  };
}

function bidFormHtml(product) {
  const minNext = product.minNextBid;
  const step = product.minIncrement;
  const snipeMinutes = Math.round(state.snipeWindowMs / 60000);
  const balance = typeof state.balance === 'number' ? state.balance : 0;
  const balanceLine = `
    <div class="balance-line">
      <span>💰 Доступный баланс</span>
      <strong>${formatMoney(balance)}</strong>
    </div>
  `;
  if (balance < minNext) {
    return `
      ${balanceLine}
      <div class="insufficient-note">
        Недостаточно средств для ставки: доступно ${formatMoney(balance)}, минимальная ставка — ${formatMoney(minNext)}.
        Если вашу ставку в другом лоте перебьют, деньги вернутся на баланс автоматически.
      </div>
    `;
  }
  const quick = [minNext, minNext + step, minNext + step * 2].filter((amount) => amount <= balance);
  return `
    <form class="bid-form" id="bidForm" novalidate>
      ${balanceLine}
      <div class="bid-input-row">
        <div class="bid-input-wrap">
          <input
            id="bidInput"
            type="number"
            inputmode="numeric"
            min="${minNext}"
            max="${balance}"
            step="${step}"
            value="${minNext}"
            aria-label="Сумма ставки"
          />
        </div>
        <button class="primary-btn" type="submit" id="placeBidBtn">Сделать ставку</button>
      </div>
      <div class="quick-bids">
        ${quick
          .map(
            (amount, index) =>
              `<button class="quick-bid" type="button" data-amount="${amount}">${
                index === 0 ? `Мин. ${formatMoney(amount)}` : `+${index} ${plural(index, ['шаг', 'шага', 'шагов'])} · ${formatMoney(amount)}`
              }</button>`,
          )
          .join('')}
      </div>
      <div class="bid-hint">
        Минимальная ставка: ${formatMoney(minNext)} · шаг ${formatMoney(step)}${
          snipeMinutes > 0
            ? `. Ставка в последние ${snipeMinutes} ${plural(snipeMinutes, ['минуту', 'минуты', 'минут'])} продлевает торги.`
            : '.'
        }
      </div>
    </form>
  `;
}

function bidHistoryHtml(product) {
  const bids = Array.isArray(product.bids) ? product.bids : [];
  if (!bids.length) {
    return '<div class="empty-state" style="padding: 20px 14px; margin-top: 4px;">Ставок ещё нет — сделайте первую.</div>';
  }
  return bids
    .map((bid) => {
      const name = bid.isMine ? 'Вы' : bid.userName;
      return `
        <div class="bid-row ${bid.isTop ? 'top' : ''} ${bid.isMine ? 'mine' : ''}">
          <div class="bid-row-avatar">${esc(initials(name))}</div>
          <div class="bid-row-main">
            <strong>${esc(name)}</strong>
            <span>${formatRelative(bid.createdAt)}</span>
          </div>
          <div class="bid-row-amount">
            ${formatMoney(bid.amount)}
            ${bid.isTop ? '<small>лидер</small>' : ''}
          </div>
        </div>
      `;
    })
    .join('');
}

function renderProductModal(product) {
  const status = statusInfo(product);
  const timer = timeParts(product.endsAt);
  const specs = Object.entries(product.specs || {})
    .map(
      ([label, value]) =>
        `<div class="spec-item"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`,
    )
    .join('');
  const canBid = !product.ended && !product.isLeading;
  const historyCount = Array.isArray(product.bids) ? product.bids.length : product.bidCount;

  $('productContent').innerHTML = `
    <div class="product-hero">
      <img src="${esc(imageUrl(product.image))}" alt="${esc(product.name)}" width="800" height="500" />
    </div>
    <div class="sheet-content">
      <div class="product-head">
        <div>
          <div class="card-category">${esc(product.category)} · ${esc(product.condition)}</div>
          <h2>${esc(product.name)}</h2>
        </div>
      </div>
      <p class="product-desc">${esc(product.description)}</p>
      <div class="specs-grid">${specs}</div>

      <div class="auction-panel">
        <div class="auction-top">
          <div class="auction-metric">
            <span>${product.hasBids ? 'Текущая ставка' : 'Стартовая цена'}</span>
            <strong>${formatMoney(product.currentBid)}</strong>
          </div>
          <div class="auction-metric">
            <span>Мин. ставка</span>
            <strong class="accent">${product.ended ? '—' : formatMoney(product.minNextBid)}</strong>
          </div>
          <div class="auction-metric">
            <span>${product.ended ? 'Статус' : 'До конца'}</span>
            <strong data-modal-timer="${esc(product.id)}">${product.ended ? 'Завершён' : timer.text}</strong>
          </div>
        </div>
        <div class="auction-status">
          <span class="status-dot ${status.dot}"></span>
          <span>${status.text}</span>
        </div>
        ${canBid ? bidFormHtml(product) : ''}
      </div>

      <div class="section-title">
        <h3>История ставок</h3>
        <span>${historyCount} ${plural(historyCount, ['ставка', 'ставки', 'ставок'])}</span>
      </div>
      <div class="bid-history">${bidHistoryHtml(product)}</div>
    </div>
  `;

  const form = document.getElementById('bidForm');
  if (form) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitBid();
    });
    document.querySelectorAll('#productContent .quick-bid').forEach((button) => {
      button.addEventListener('click', () => {
        const input = document.getElementById('bidInput');
        if (input) {
          input.value = button.dataset.amount;
          input.focus();
        }
        haptic('light');
      });
    });
  }
}

async function submitBid() {
  const detail = state.activeDetail;
  if (!detail) return;
  const input = document.getElementById('bidInput');
  const button = document.getElementById('placeBidBtn');
  if (!input || !button) return;
  const raw = input.value.trim();
  const amount = Number(raw);
  if (!raw || !Number.isFinite(amount) || !Number.isInteger(amount) || amount <= 0) {
    toast('Введите целую сумму ставки в рублях.', 'error');
    haptic('error');
    return;
  }
  if (amount < detail.minNextBid) {
    toast(`Ставка должна быть не ниже ${formatMoney(detail.minNextBid)}.`, 'error');
    haptic('error');
    return;
  }
  if (typeof state.balance === 'number' && amount > state.balance) {
    toast(`Недостаточно средств. Доступный баланс — ${formatMoney(state.balance)}.`, 'error');
    haptic('error');
    return;
  }

  button.disabled = true;
  button.textContent = 'Отправляем…';
  input.disabled = true;
  try {
    const data = await api(`/api/products/${encodeURIComponent(detail.id)}/bids`, {
      method: 'POST',
      body: JSON.stringify({ amount }),
    });
    const fresh = data.product;
    if (data.funds) applyFunds(data.funds);
    else if (typeof data.balance === 'number') {
      state.balance = data.balance;
      renderBalance();
    }
    mergeProduct(fresh);
    state.activeDetail = fresh;
    if (state.activeProductId === fresh.id) renderProductModal(fresh);
    renderGrid();
    updateStats();
    loadMyBids({ silent: true });
    haptic('success');
    if (fresh.ended) {
      toast('Торги завершены — ставка не принята.', 'error');
    } else if (data.extended) {
      toast('Ставка принята! Торги продлены на 2 минуты.', 'success');
    } else {
      toast('Ставка принята — вы лидируете!', 'success');
    }
  } catch (error) {
    haptic('error');
    toast(error.message || 'Не удалось сделать ставку.', 'error');
    if (error.code === 'INSUFFICIENT_FUNDS') {
      if (typeof error.details?.balance === 'number') {
        state.balance = error.details.balance;
        renderBalance();
      }
      loadMyBids({ silent: true });
    }
    const shouldRefresh = ['BID_TOO_LOW', 'AUCTION_ENDED', 'ALREADY_LEADING', 'INSUFFICIENT_FUNDS'].includes(
      error.code,
    );
    if (shouldRefresh) {
      await refreshActiveProduct();
    } else {
      button.disabled = false;
      button.textContent = 'Сделать ставку';
      input.disabled = false;
    }
  }
}

/* ---------- My bids sheet ---------- */

function renderMyBidItem(item) {
  const statusLabels = {
    leading: 'Лидируете',
    outbid: 'Ставка перебита',
    won: 'Победа',
    lost: 'Торги завершены',
  };
  let infoLine = '';
  if (item.status === 'leading') {
    infoLine = `до ${formatUntil(item.endsAt)} · лидер вы`;
  } else if (item.status === 'outbid') {
    infoLine = `сейчас ${formatMoney(item.currentBid)} · лидер ${esc(item.leaderName)}`;
  } else if (item.status === 'won') {
    infoLine = `победа на торгах · ${formatUntil(item.endsAt)}`;
  } else {
    infoLine = `итог ${formatMoney(item.currentBid)} · победитель ${esc(item.leaderName)}`;
  }
  return `
    <button class="my-bid-item" type="button" data-product-id="${esc(item.productId)}">
      <img class="my-bid-thumb" src="${esc(imageUrl(item.image))}" alt="" width="62" height="50" />
      <div class="my-bid-info">
        <strong>${esc(item.name)}</strong>
        <span>${infoLine}</span>
      </div>
      <div class="my-bid-right">
        <strong>${formatMoney(item.myBid)}</strong>
        <span class="status-pill ${item.status}">${statusLabels[item.status] || ''}</span>
      </div>
    </button>
  `;
}

function renderBidsSheet(report) {
  const { summary, items } = report;
  const funds = report.funds || {
    balance: state.balance ?? 0,
    held: 0,
    spent: 0,
    initialBalance: 1000000,
  };
  const sideParts = [];
  if (funds.held > 0) sideParts.push(`В активных ставках: <strong>${formatMoney(funds.held)}</strong>`);
  if (funds.spent > 0) sideParts.push(`Потрачено на победы: <strong>${formatMoney(funds.spent)}</strong>`);
  if (!sideParts.length) {
    sideParts.push(`Стартовый баланс: <strong>${formatMoney(funds.initialBalance ?? 1000000)}</strong>`);
  }
  const content = $('bidsContent');
  content.innerHTML = `
    <div class="my-bids-head">
      <h2>Мои ставки</h2>
      <p>Следите за лидерством и перебитыми ставками. Этот же отчёт бот присылает по команде /bids.</p>
    </div>
    <div class="my-bids-body">
      <div class="balance-banner">
        <div class="balance-banner-main">
          <span>Доступный баланс</span>
          <strong>${formatMoney(funds.balance ?? 0)}</strong>
        </div>
        <div class="balance-banner-side">${sideParts.join('<br />')}</div>
      </div>
      <div class="summary-row">
        <div class="summary-card leading"><strong>${summary.leading}</strong><span>Лидирую</span></div>
        <div class="summary-card outbid"><strong>${summary.outbid}</strong><span>Перебито</span></div>
        <div class="summary-card"><strong>${summary.won}</strong><span>Побед</span></div>
        <div class="summary-card"><strong>${summary.totalBids}</strong><span>Всего ставок</span></div>
      </div>
      ${
        items.length
          ? items.map(renderMyBidItem).join('')
          : `<div class="empty-state" style="margin-bottom: 12px;">
               <strong>У вас пока нет ставок</strong>
               Выберите лот на витрине и сделайте первую ставку — если её перебьют, бот сразу напишет.
             </div>`
      }
      <button class="primary-btn full report-btn" id="sendReportBtn" type="button" ${
        state.reportSending ? 'disabled' : ''
      }>${state.reportSending ? 'Отправляем…' : '📨 Отправить отчёт в Telegram-бот'}</button>
    </div>
  `;
}

async function openBidsSheet() {
  openOverlay('bids');
  if (state.myReport) {
    renderBidsSheet(state.myReport);
  } else {
    $('bidsContent').innerHTML = `
      <div class="my-bids-head"><h2>Мои ставки</h2></div>
      <div class="my-bids-body"><div class="skeleton" style="height: 150px;"></div></div>
    `;
  }
  try {
    const report = await api('/api/me/bids');
    state.myReport = report;
    if (report.funds) applyFunds(report.funds);
    updateMyBidsBadge();
    updateStats();
    if (isOverlayOpen('bids')) renderBidsSheet(report);
  } catch (error) {
    if (error.status === 401) {
      showAuthGate();
    } else {
      toast(error.message || 'Не удалось загрузить ставки.', 'error');
    }
  }
}

async function sendReport(triggerButton = null) {
  if (state.reportSending) return;
  state.reportSending = true;
  const originalText = triggerButton?.textContent;
  if (triggerButton) {
    triggerButton.disabled = true;
    triggerButton.textContent = 'Отправляем…';
  }
  try {
    await api('/api/me/report', { method: 'POST' });
    haptic('success');
    toast('Отчёт отправлен в чат с ботом.', 'success');
  } catch (error) {
    haptic('error');
    toast(error.message || 'Не удалось отправить отчёт.', 'error');
  } finally {
    state.reportSending = false;
    if (triggerButton && triggerButton.isConnected) {
      triggerButton.disabled = false;
      triggerButton.textContent = originalText || 'Отчёт в бот';
    }
    if (isOverlayOpen('bids') && state.myReport) renderBidsSheet(state.myReport);
  }
}

/* ---------- Auth gate ---------- */

function showAuthGate() {
  $('authGate').classList.remove('hidden');
  $('mainContent').classList.add('hidden');
  $('bottomNav').classList.add('hidden');
  closeOverlay('product');
  closeOverlay('bids');
}

/* ---------- Events ---------- */

function bindEvents() {
  $('searchInput').addEventListener('input', (event) => {
    state.search = event.target.value;
    renderGrid();
  });

  $('sortSelect').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderGrid();
  });

  $('chips').addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    state.activeCategory = chip.dataset.category;
    renderChips();
    renderGrid();
    haptic('light');
  });

  $('grid').addEventListener('click', (event) => {
    const card = event.target.closest('.card');
    if (card) openProduct(card.dataset.id);
  });

  $('grid').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest('.card');
    if (!card) return;
    event.preventDefault();
    openProduct(card.dataset.id);
  });

  $('navCatalog').addEventListener('click', () => {
    closeOverlay('product');
    closeOverlay('bids');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    haptic('light');
  });

  $('navMyBids').addEventListener('click', () => {
    openBidsSheet();
    haptic('light');
  });

  $('navReport').addEventListener('click', (event) => {
    sendReport(event.currentTarget);
  });

  $('bidsContent').addEventListener('click', (event) => {
    const reportButton = event.target.closest('#sendReportBtn');
    if (reportButton) {
      sendReport(reportButton);
      return;
    }
    const item = event.target.closest('.my-bid-item');
    if (item) {
      const productId = item.dataset.productId;
      closeOverlay('bids');
      openProduct(productId);
    }
  });

  document.querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', () => closeOverlay(button.dataset.close));
  });

  document.querySelectorAll('.overlay').forEach((overlay) => {
    overlay.addEventListener('click', (event) => {
      if (event.target !== overlay) return;
      closeOverlay(overlay.id === 'productOverlay' ? 'product' : 'bids');
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (isOverlayOpen('product')) closeOverlay('product');
    else if (isOverlayOpen('bids')) closeOverlay('bids');
  });
}

async function boot() {
  initTelegram();
  bindEvents();

  try {
    const me = await api('/api/me');
    state.user = me.user;
    if (me.user.funds) applyFunds(me.user.funds);
    else if (typeof me.user.balance === 'number') state.balance = me.user.balance;
    renderUser();
  } catch (error) {
    if (error.status === 401) {
      showAuthGate();
      return;
    }
    toast(error.message || 'Не удалось авторизоваться.', 'error');
  }

  try {
    await loadProducts();
    loadMyBids({ silent: true });
  } catch (error) {
    $('grid').innerHTML = '';
    const empty = $('emptyState');
    empty.innerHTML = `<strong>Не удалось загрузить витрину</strong>${esc(error.message || 'Попробуйте обновить приложение позже.')}`;
    empty.classList.remove('hidden');
  }

  state.refreshTimer = setInterval(tickTimers, 1000);
}

boot();
