// IndexedDB の接続・スキーマ移行・エラー分類

export const DB_NAME = 'quicktask';
export const DB_VERSION = 2;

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
  /** 2026-12-05: タスクに色（color）を追加。これまでのタスクは「色なし」にする（更新日時は変えない） */
  2(_db, tx) {
    const request = tx.objectStore('tasks').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.value && typeof cursor.value === 'object' && !('color' in cursor.value)) cursor.update({ ...cursor.value, color: null });
      cursor.continue();
    };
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

/**
 * 読み書きトランザクションを実行する。work(store) が同期的に例外を投げた場合も中断して reject する。
 * 書き込みを出したら commit() で即座に確定させる（自動確定を待つ間にページが閉じられて失われるのを防ぐ）。
 * トランザクションの完了（oncomplete）を待ってから resolve する。中断した場合は何も変更されない。
 * @param {IDBDatabase} db
 * @param {string|string[]} storeName 複数のストアを 1 つのトランザクションで書く場合は配列（work には先頭のストアと tx を渡す）
 * @param {(store: IDBObjectStore, fail: (error: Error) => void, commit: () => void, tx: IDBTransaction) => void} work
 * @param {(error: unknown) => Error} [passThrough] work から投げられた例外のうち、分類せずにそのまま返すもの
 */
export function writeTransaction(db, storeName, work, passThrough = () => null) {
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(storeName, 'readwrite');
    } catch (error) {
      reject(classifyWriteError(error));
      return;
    }
    let failure = null;
    const fail = (error) => {
      failure = error;
      try {
        tx.abort();
      } catch {
        // 既に終了している場合
      }
    };
    const commit = () => {
      try {
        tx.commit?.();
      } catch {
        // 既に中断・確定している場合
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = (event) => event.preventDefault?.(); // onabort でまとめて処理する
    tx.onabort = () => reject(failure ?? classifyWriteError(tx.error));
    try {
      work(tx.objectStore(Array.isArray(storeName) ? storeName[0] : storeName), fail, commit, tx);
    } catch (error) {
      fail(passThrough(error) ?? classifyWriteError(error));
    }
  });
}

/**
 * 読み取り専用トランザクションで値を読む。read(store) が返したリクエスト（または配列）の結果を返す。
 * @param {IDBDatabase} db
 * @param {string} storeName
 * @param {(store: IDBObjectStore) => IDBRequest|IDBRequest[]} read
 */
export function readTransaction(db, storeName, read) {
  return new Promise((resolve, reject) => {
    let tx;
    let requests;
    try {
      tx = db.transaction(storeName, 'readonly');
      requests = read(tx.objectStore(storeName));
    } catch (error) {
      reject(classifyWriteError(error));
      return;
    }
    tx.oncomplete = () => resolve(Array.isArray(requests) ? requests.map((r) => r.result) : requests.result);
    tx.onerror = (event) => event.preventDefault?.();
    tx.onabort = () => reject(classifyWriteError(tx.error));
  });
}
