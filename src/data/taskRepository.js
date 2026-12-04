// タスクの読み書き（IndexedDB の tasks ストア）
//
// 方針（TECHNICAL_DESIGN §5.3）
// - 書き込みはトランザクションの完了を待ってから成功とみなす
// - 更新は「読む → 変更 → 書く」を1つのトランザクションで行い、他の項目の変更を上書きで失わない

import { classifyWriteError } from './db.js';

export class TaskNotFoundError extends Error {
  constructor(id) {
    super(`タスクが見つかりません: ${id}`);
    this.name = 'TaskNotFoundError';
    this.id = id;
  }
}

export function createTaskRepository(db) {
  /**
   * 読み書きトランザクションを実行する。work(store) が同期的に例外を投げた場合も中断して reject する。
   * 書き込みを出したら commit() で即座に確定させる（自動確定を待つ間にページが閉じられて失われるのを防ぐ）。
   * @param {(store: IDBObjectStore, fail: (error: Error) => void, commit: () => void) => void} work
   */
  function write(work) {
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction('tasks', 'readwrite');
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
        work(tx.objectStore('tasks'), fail, commit);
      } catch (error) {
        fail(error instanceof TaskNotFoundError ? error : classifyWriteError(error));
      }
    });
  }

  return {
    /** @returns {Promise<object[]>} */
    getAll() {
      return new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction('tasks', 'readonly');
        } catch (error) {
          reject(classifyWriteError(error));
          return;
        }
        const request = tx.objectStore('tasks').getAll();
        request.onsuccess = () => resolve(request.result);
        tx.onabort = () => reject(classifyWriteError(tx.error));
      });
    },

    /** 新規追加（同じ ID が既にあれば失敗） */
    async add(task) {
      await write((store, _fail, commit) => {
        store.add(task);
        commit();
      });
      return task;
    },

    /**
     * 更新。mutate(現在のタスク) が返したタスクを保存する。
     * mutate が同じオブジェクトを返した場合は書き込まない。mutate が例外を投げた場合は何も変更しない。
     */
    async update(id, mutate) {
      let result;
      await write((store, fail, commit) => {
        const request = store.get(id);
        request.onsuccess = () => {
          const current = request.result;
          if (!current) {
            fail(new TaskNotFoundError(id));
            return;
          }
          try {
            result = mutate(current);
            if (result !== current) store.put(result);
            commit();
          } catch (error) {
            // 検証エラーはそのまま、保存時の例外（容量不足など）は分類して返す
            fail(error?.name === 'TaskValidationError' ? error : classifyWriteError(error));
          }
        };
      });
      return result;
    },

    async remove(id) {
      await write((store, _fail, commit) => {
        store.delete(id);
        commit();
      });
    },
  };
}
