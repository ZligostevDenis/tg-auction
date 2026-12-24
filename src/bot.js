import { Bot, GrammyError, HttpError, InlineKeyboard } from 'grammy';
import { getUserReport } from './auction.js';
import { INITIAL_BALANCE } from './constants.js';
import {
  displayName,
  escapeHtml,
  formatDateTime,
  formatMoney,
  formatTimeLeft,
} from './utils.js';

function isHttps(url) {
  return /^https:\/\//i.test(url || '');
}

function addOpenAppButton(keyboard, appUrl, text) {
  if (isHttps(appUrl)) {
    keyboard.webApp(text, appUrl);
  } else {
    keyboard.url(text, appUrl);
  }
}

function openAppKeyboard(appUrl, text = '🖥 Открыть витрину') {
  const keyboard = new InlineKeyboard();
  addOpenAppButton(keyboard, appUrl, text);
  return keyboard;
}

function buildReportMessage(store, userId, user, appUrl) {
  const report = getUserReport(store, userId);
  const { summary, items } = report;
  const lines = [];

  lines.push('📊 <b>Отчёт по вашим ставкам</b>');
  lines.push(`👤 ${escapeHtml(displayName(user))}`);
  if (report.funds) {
    const fundsParts = [`💰 Доступный баланс: <b>${formatMoney(report.funds.balance)}</b>`];
    if (report.funds.held > 0) {
      fundsParts.push(`в активных ставках: ${formatMoney(report.funds.held)}`);
    }
    if (report.funds.spent > 0) {
      fundsParts.push(`потрачено: ${formatMoney(report.funds.spent)}`);
    }
    lines.push(fundsParts.join(' · '));
  }
  lines.push('');

  if (summary.total === 0) {
    lines.push('У вас пока нет ставок.');
    lines.push('');
    lines.push('Откройте витрину, выберите комплектующий и сделайте первую ставку — как только её перебьют, я сразу напишу.');
  } else {
    lines.push(
      `Лотов: <b>${summary.total}</b> · ставок: <b>${summary.totalBids}</b> · ` +
        `лидируете: <b>${summary.leading}</b> · перебито: <b>${summary.outbid}</b> · ` +
        `побед: <b>${summary.won}</b>`,
    );

    const groups = [
      {
        status: 'leading',
        title: '🟢 <b>Вы лидируете</b>',
        render: (item) =>
          `• <b>${escapeHtml(item.name)}</b> — ${formatMoney(item.myBid)}\n` +
          `   до ${formatDateTime(item.endsAt)}`,
      },
      {
        status: 'outbid',
        title: '🔴 <b>Вашу ставку перебили</b>',
        render: (item) =>
          `• <b>${escapeHtml(item.name)}</b>\n` +
          `   ваша: ${formatMoney(item.myBid)} · сейчас: <b>${formatMoney(item.currentBid)}</b> (лидер: ${escapeHtml(item.leaderName)})\n` +
          `   следующая ставка от ${formatMoney(item.minNextBid)} · до ${formatDateTime(item.endsAt)}`,
      },
      {
        status: 'won',
        title: '🏆 <b>Победы в завершённых лотах</b>',
        render: (item) =>
          `• <b>${escapeHtml(item.name)}</b> — ${formatMoney(item.myBid)} · 🏆 победа`,
      },
      {
        status: 'lost',
        title: '⚪️ <b>Завершённые без победы</b>',
        render: (item) =>
          `• <b>${escapeHtml(item.name)}</b> — ваша ${formatMoney(item.myBid)} · итог ${formatMoney(item.currentBid)} (победитель: ${escapeHtml(item.leaderName)})`,
      },
    ];

    const maxPerGroup = 8;
    for (const group of groups) {
      const groupItems = items.filter((item) => item.status === group.status);
      if (!groupItems.length) continue;
      lines.push('');
      lines.push(`${group.title} (${groupItems.length})`);
      for (const item of groupItems.slice(0, maxPerGroup)) {
        lines.push(group.render(item));
      }
      if (groupItems.length > maxPerGroup) {
        lines.push(`…и ещё ${groupItems.length - maxPerGroup} лот(ов).`);
      }
    }

    lines.push('');
    lines.push(`🕒 Отчёт сформирован: ${formatDateTime(report.generatedAt)}`);
  }

  let text = lines.join('\n');
  if (text.length > 3900) {
    text = `${text.slice(0, 3870)}\n…отчёт сокращён`;
  }

  const keyboard = new InlineKeyboard();
  addOpenAppButton(keyboard, appUrl, '🖥 Открыть витрину');
  keyboard.row().text('🔄 Обновить отчёт', 'report');
  if (!isHttps(appUrl)) {
    // В локальной разработке кнопка web_app недоступна — остаётся обычная ссылка.
  }

  return { text, keyboard };
}

function buildOutbidMessage({ product, previousLeader, bid, bidderName, extended }) {
  const lines = [
    '⚡️ <b>Вашу ставку перебили!</b>',
    '',
    `Лот: <b>${escapeHtml(product.name)}</b>`,
    `Ваша ставка: ${formatMoney(previousLeader.amount)}`,
    `Новая ставка: <b>${formatMoney(bid.amount)}</b>`,
    `Лидер: ${escapeHtml(bidderName)}`,
    `Следующая ставка от: ${formatMoney(product.minNextBid)}`,
    `До конца торгов: ${formatTimeLeft(product.endsAt)}`,
  ];
  if (extended) {
    lines.push('');
    lines.push('⏱ Ставка сделана в последние минуты — торги продлены ещё на 2 минуты.');
  }
  lines.push('');
  lines.push('💸 Средства за вашу ставку возвращены на баланс.');
  lines.push('Верните лидерство, пока лот не ушёл сопернику.');
  return lines.join('\n');
}

export function createBotService({ token, config, store, logger = console }) {
  const bot = new Bot(token);
  const appUrl = config.appUrl;

  bot.catch((error) => {
    const ctx = error.ctx;
    const err = error.error;
    if (err instanceof GrammyError) {
      logger.error(`[bot] Telegram API error: ${err.description}`);
    } else if (err instanceof HttpError) {
      logger.error(`[bot] HTTP error: ${err.message}`);
    } else {
      logger.error('[bot] Unhandled error:', err);
    }
    if (ctx?.update?.update_id) {
      logger.error(`[bot] update_id=${ctx.update.update_id}`);
    }
  });

  bot.command('start', async (ctx) => {
    if (ctx.from) {
      store.upsertUser({
        id: ctx.from.id,
        firstName: ctx.from.first_name,
        lastName: ctx.from.last_name,
        username: ctx.from.username,
        languageCode: ctx.from.language_code,
        isPremium: ctx.from.is_premium,
      });
    }
    const name = escapeHtml(ctx.from?.first_name || 'друг');
    const keyboard = new InlineKeyboard();
    addOpenAppButton(keyboard, appUrl, '🖥 Открыть витрину аукциона');
    keyboard.row().text('📊 Мои ставки', 'report');
    const text =
      `👋 Привет, <b>${name}</b>!\n\n` +
      'Это магазин-аукцион комплектующих ПК. На витрине выбирайте видеокарты, процессоры, память и другие лоты, ' +
      'а затем делайте ставку — не ниже минимальной или текущей.\n\n' +
      `💰 Каждому новому пользователю начисляется стартовый баланс <b>${formatMoney(INITIAL_BALANCE)}</b>. ` +
      'Ставка оплачивается с баланса, а если вашу ставку перебьют — деньги автоматически вернутся.\n\n' +
      '🔔 Если вашу ставку перебьют, я сразу пришлю уведомление.\n' +
      '📊 Команда /bids или кнопка ниже покажет отчёт по всем вашим ставкам и балансу.\n\n' +
      'Ставка в последние 2 минуты продлевает торги, чтобы никто не выиграл в последнюю секунду.';
    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command('bids', async (ctx) => {
    if (!ctx.from) return;
    const user = store.upsertUser({
      id: ctx.from.id,
      firstName: ctx.from.first_name,
      lastName: ctx.from.last_name,
      username: ctx.from.username,
      languageCode: ctx.from.language_code,
      isPremium: ctx.from.is_premium,
    });
    const { text, keyboard } = buildReportMessage(store, ctx.from.id, user, appUrl);
    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command('help', async (ctx) => {
    const text =
      '<b>Как участвовать в аукционе</b>\n\n' +
      '1. Нажмите «Открыть витрину» — откроется Mini App с лотами.\n' +
      '2. Выберите комплектующий и сделайте ставку не ниже минимальной или текущей.\n' +
      '3. Если вас перебьют — бот пришлёт сообщение с новым лидером и ценой, а средства вернутся на баланс.\n' +
      '4. /bids — отчёт по всем вашим ставкам и балансу: где вы лидируете, а где ставку перебили.\n\n' +
      `Каждому новому пользователю начисляется ${formatMoney(INITIAL_BALANCE)}. Ставки оплачиваются с баланса; ` +
      'после победы сумма ставки остаётся списанной, а при перебитой ставке возвращается полностью.\n\n' +
      'Когда время лота истекает, победитель получает уведомление о победе.';
    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard(appUrl),
      link_preview_options: { is_disabled: true },
    });
  });

  bot.callbackQuery('report', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.from) return;
    const user = store.upsertUser({
      id: ctx.from.id,
      firstName: ctx.from.first_name,
      lastName: ctx.from.last_name,
      username: ctx.from.username,
      languageCode: ctx.from.language_code,
      isPremium: ctx.from.is_premium,
    });
    const { text, keyboard } = buildReportMessage(store, ctx.from.id, user, appUrl);
    try {
      await ctx.editMessageText(text, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      });
    } catch (error) {
      if (error instanceof GrammyError && /message is not modified/i.test(error.description)) {
        return;
      }
      await ctx.reply(text, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      });
    }
  });

  async function configureBot() {
    await bot.api.setMyCommands([
      { command: 'start', description: 'Открыть витрину аукциона' },
      { command: 'bids', description: 'Отчёт по моим ставкам' },
      { command: 'help', description: 'Как участвовать в аукционе' },
    ]);
    if (isHttps(appUrl)) {
      await bot.api.setChatMenuButton({
        menu_button: {
          type: 'web_app',
          text: '🖥 Аукцион',
          web_app: { url: appUrl },
        },
      });
    } else {
      logger.warn(
        '[bot] APP_URL не использует HTTPS — кнопка меню Mini App не установлена. ' +
          'Telegram открывает Mini App только по HTTPS.',
      );
    }
  }

  return {
    bot,

    async start() {
      if (config.disableBotPolling) {
        logger.log('[bot] Опрос Telegram отключён (DISABLE_BOT_POLLING=true).');
        return;
      }
      await bot.init();
      try {
        await configureBot();
      } catch (error) {
        logger.error(`[bot] Не удалось настроить меню/команды: ${error.message}`);
      }
      bot
        .start({
          drop_pending_updates: true,
          onStart: (info) => logger.log(`[bot] Бот @${info.username} запущен (long polling).`),
        })
        .catch((error) => {
          logger.error(`[bot] Ошибка запуска polling: ${error.message}`);
        });
    },

    async stop() {
      if (!config.disableBotPolling) {
        try {
          await bot.stop();
        } catch {
          // ignore stop errors on shutdown
        }
      }
    },

    async sendReport(userId) {
      const user = store.data.users[String(userId)] || { id: userId };
      const { text, keyboard } = buildReportMessage(store, userId, user, appUrl);
      await bot.api.sendMessage(userId, text, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      });
    },

    async notifyOutbid({ product, previousLeader, bid, bidderName, extended }) {
      if (!previousLeader || !store.hasUser(previousLeader.userId)) return false;
      const text = buildOutbidMessage({
        product,
        previousLeader,
        bid,
        bidderName,
        extended,
      });
      try {
        await bot.api.sendMessage(previousLeader.userId, text, {
          parse_mode: 'HTML',
          reply_markup: openAppKeyboard(appUrl, '⚡️ Перебить ставку'),
          link_preview_options: { is_disabled: true },
        });
        return true;
      } catch (error) {
        logger.warn(
          `[bot] Не удалось уведомить пользователя ${previousLeader.userId} о перебитой ставке: ${error.message}`,
        );
        return false;
      }
    },

    async notifyWinner({ product, winner, finalBid }) {
      if (!winner || !store.hasUser(winner.userId)) return false;
      const text =
        '🏆 <b>Поздравляем с победой на аукционе!</b>\n\n' +
        `Лот: <b>${escapeHtml(product.name)}</b>\n` +
        `Ваша финальная ставка: <b>${formatMoney(finalBid)}</b>\n` +
        `Торги завершены: ${formatDateTime(product.endsAt)}\n\n` +
        'Сумма ставки списана с вашего баланса. Свяжитесь с продавцом в этом чате, чтобы согласовать доставку.';
      try {
        await bot.api.sendMessage(winner.userId, text, {
          parse_mode: 'HTML',
          reply_markup: openAppKeyboard(appUrl, '🖥 Открыть витрину'),
          link_preview_options: { is_disabled: true },
        });
        return true;
      } catch (error) {
        logger.warn(
          `[bot] Не удалось уведомить победителя ${winner.userId}: ${error.message}`,
        );
        return false;
      }
    },
  };
}
