import fs from 'node:fs';
import path from 'node:path';
import { createSeedData } from './seed.js';
import { INITIAL_BALANCE } from './constants.js';

export class Store {
  constructor(filePath) {
    this.filePath = path.resolve(filePath);
    this.data = null;
  }

  load(now = Date.now()) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (fs.existsSync(this.filePath)) {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      try {
        this.data = JSON.parse(raw);
      } catch (error) {
        throw new Error(`Не удалось прочитать файл данных ${this.filePath}: ${error.message}`);
      }
      this.data.products ||= [];
      this.data.bids ||= [];
      this.data.users ||= {};
      this.data.meta ||= {};

      // Миграция для пользователей, созданных до появления баланса.
      let migrated = false;
      for (const user of Object.values(this.data.users)) {
        if (typeof user.balance !== 'number') {
          user.balance = INITIAL_BALANCE;
          migrated = true;
        }
      }
      if (migrated) this.save();
    } else {
      this.data = createSeedData(now);
      this.save();
    }
    return this.data;
  }

  save() {
    if (!this.data) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const payload = JSON.stringify(this.data, null, 2);
    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup errors
      }
      fs.writeFileSync(this.filePath, payload, 'utf8');
    }
  }

  upsertUser(user) {
    const id = String(user.id);
    const incoming = {
      id: Number(user.id),
      firstName: user.firstName ?? user.first_name ?? '',
      lastName: user.lastName ?? user.last_name ?? '',
      username: user.username ?? '',
      languageCode: user.languageCode ?? user.language_code ?? '',
      isPremium: Boolean(user.isPremium ?? user.is_premium),
    };
    const existing = this.data.users[id];
    if (!existing) {
      this.data.users[id] = {
        ...incoming,
        balance: INITIAL_BALANCE,
        createdAt: new Date().toISOString(),
      };
      this.save();
      return this.data.users[id];
    }

    let changed = false;
    for (const [key, value] of Object.entries(incoming)) {
      if (existing[key] !== value) {
        existing[key] = value;
        changed = true;
      }
    }
    if (typeof existing.balance !== 'number') {
      existing.balance = INITIAL_BALANCE;
      changed = true;
    }
    if (changed) this.save();
    return existing;
  }

  hasUser(userId) {
    return Boolean(this.data.users[String(userId)]);
  }
}
