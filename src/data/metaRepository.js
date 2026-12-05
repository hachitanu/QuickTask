// 設定・記録の読み書き（IndexedDB の meta ストア。{ key, value } の形）
// 例: lastExportAt（最終バックアップ日時、ISO）

import { readTransaction, writeTransaction } from './db.js';

export function createMetaRepository(db) {
  return {
    /** @returns {Promise<unknown>} 値がなければ null */
    async get(key) {
      const record = await readTransaction(db, 'meta', (store) => store.get(key));
      return record?.value ?? null;
    },

    async set(key, value) {
      await writeTransaction(db, 'meta', (store, _fail, commit) => {
        store.put({ key, value });
        commit();
      });
    },
  };
}
