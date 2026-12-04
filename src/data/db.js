// IndexedDB の接続・スキーマ移行・エラー分類

export const DB_NAME = 'quicktask';
export const DB_VERSION = 1;

/**
 * スキーマ移行。キーは移行後のバージョン番号。
 * onupgradeneeded で oldVersion + 1 から順に適用する（1つのトランザクション内で実行されるため、失敗時は旧状態のまま）。
 */
const MIGRATIONS = {
  1(db) {
    const tasks = db.createObjectStore('tasks', { keyPath: 'id' });
    tasks.createIndex('status', 'status');
    tasks.createIndex('dueDate', 'dueDate');
    tasks.createIndex('scheduledDate', 'scheduledDate');
    tasks.createIndex('updatedAt', 'updatedAt');
    db.createObjectStore('meta', { keyPath: 'key' });
  },
};

/**
 * 保存に関するエラー。kind で原因を分類し、画面の文言を切り替える。
 * - unsupported: IndexedDB がない / denied: サイトデータの保存が禁止 / version: より新しい版のデータ
 * - blocked: 他のタブが古い版で開いている / timeout: 応答なし / quota: 容量不足 / write: 書き込み失敗 / unknown
 */
export class StorageError extends Error {
  constructor(kind, cause) {
    super(cause ? `${kind}: ${cause.name ?? 'Error'}: ${cause.message ?? ''}` : kind);
    this.name = 'StorageError';
    this.kind = kind;
    this.technical = cause ? `${cause.name ?? 'Error'}: ${cause.message ?? String(cause)}` : '';
  }
}

function classifyOpenError(error) {
  const name = error?.name ?? '';
  const message = error?.message ?? '';
  if (name === 'VersionError') return new StorageError('version', error);
  if (name === 'QuotaExceededError') return new StorageError('quota', error);
  if (name === 'SecurityError' || /denied|permission/i.test(message)) return new StorageError('denied', error);
  if (name === 'InvalidStateError') return new StorageError('denied', error);
  return new StorageError('unknown', error);
}

export function classifyWriteError(error) {
  if (error instanceof StorageError) return error;
  if (error?.name === 'QuotaExceededError') return new StorageError('quota', error);
  return new StorageError('write', error);
}

/**
 * データベースを開く。
 * @param {{onVersionChange?: () => void, timeoutMs?: number}} options
 * @returns {Promise<IDBDatabase>}
 */
export function openDatabase({ onVersionChange, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      reject(new StorageError('unsupported'));
      return;
    }
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      fn(value);
      return true;
    };
    const timer = setTimeout(() => settle(reject, new StorageError('timeout')), timeoutMs);

    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      settle(reject, classifyOpenError(error));
      return;
    }

    request.onupgradeneeded = (event) => {
      const db = request.result;
      for (let v = event.oldVersion + 1; v <= DB_VERSION; v++) MIGRATIONS[v](db, request.transaction);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        onVersionChange?.();
      };
      // タイムアウトや blocked で既に失敗扱いにした後で開けた場合は、接続を残さない
      if (!settle(resolve, db)) db.close();
    };
    request.onerror = (event) => {
      event.preventDefault?.();
      settle(reject, classifyOpenError(request.error));
    };
    request.onblocked = () => settle(reject, new StorageError('blocked'));
  });
}
