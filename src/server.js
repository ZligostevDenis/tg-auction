import { config, validateConfig } from './config.js';
import { Store } from './store.js';
import { createApp } from './app.js';
import { createBotService } from './bot.js';
import { closeExpiredAuctions } from './auction.js';

async function main() {
  validateConfig();

  const store = new Store(config.dataFile);
  store.load();
  console.log(
    `[app] Данные загружены: ${store.data.products.length} лотов, ${store.data.bids.length} ставок (${config.dataFile})`,
  );

  let botService = null;
  if (config.botToken) {
    botService = createBotService({
      token: config.botToken,
      config,
      store,
      logger: console,
    });
    try {
      await botService.start();
    } catch (error) {
      console.error(`[bot] Не удалось запустить бота: ${error.message}`);
      if (!config.devMode) {
        console.error('[bot] Проверьте BOT_TOKEN. Сервер продолжает работать без Telegram-бота.');
      }
    }
  } else {
    console.warn(
      '[bot] BOT_TOKEN не задан (DEV_MODE). Бот и отправка отчётов в Telegram отключены.',
    );
  }

  const app = createApp({ config, store, botService, logger: console });

  let closing = false;
  const closeExpired = () => {
    if (!botService) return;
    try {
      const finished = closeExpiredAuctions(store);
      for (const item of finished) {
        Promise.resolve(botService.notifyWinner(item)).catch((error) => {
          console.error(`[auction] Ошибка уведомления победителя: ${error.message}`);
        });
      }
    } catch (error) {
      console.error(`[auction] Ошибка закрытия лотов: ${error.message}`);
    }
  };
  const closeTimer = setInterval(closeExpired, Math.max(5000, config.auctionCloseCheckMs));
  closeTimer.unref?.();
  closeExpired();

  const server = app.listen(config.port, config.host, () => {
    console.log(`[app] Сервер запущен: host=${config.host}, port=${config.port}`);
    console.log(`[app] Публичный URL Mini App (APP_URL): ${config.appUrl}`);
    if (config.devMode) {
      console.warn('[app] ВНИМАНИЕ: включён DEV_MODE — не используйте его в продакшене.');
    }
  });

  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`\n[app] Получен сигнал ${signal}, останавливаем сервер...`);
    clearInterval(closeTimer);
    if (botService) {
      try {
        await botService.stop();
      } catch {
        // ignore
      }
    }
    server.close(() => {
      try {
        store.save();
      } catch {
        // ignore
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[app] Фатальная ошибка запуска:', error);
  process.exit(1);
});
