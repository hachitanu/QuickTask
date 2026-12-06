// タスクの読み書き（IndexedDB の tasks ストア）
//
// 方針（TECHNICAL_DESIGN §5.3）
// - 書き込みはトランザクションの完了を待ってから成功とみなす
// - 更新は「読む → 変更 → 書く」を1つのトランザクションで行い、他の項目の変更を上書きで失わない
// - インポートは 1 つのトランザクションで行い、途中で失敗したら何も変更しない（FR-BK-08）

import { classifyWriteError, readTransaction, writeTransaction } from './db.js';
import { mergeColorLabels, planMerge } from '../domain/backup.js';

export class TaskNotFoundError extends Error {
  constructor(id) {
    super(`タスクが見つかりません: ${id}`);
    this.name = 'TaskNotFoundError';
    this.id = id;
  }
}

export function createTaskRepository(db) {
  const write = (work, stores = 'tasks') => writeTransaction(db, stores, work, (error) => (error instanceof TaskNotFoundError ? error : null));

  return {
    /** @returns {Promise<object[]>} */
    getAll() {
      return readTransaction(db, 'tasks', (store) => store.getAll());
    },

    /**
     * 指定した ID のタスクを読む（他のタブで変更されたタスクの読み直し用）
     * @param {string[]} ids
     * @returns {Promise<(object|undefined)[]>} ids と同じ順。存在しない ID は undefined
     */
    getMany(ids) {
      return readTransaction(db, 'tasks', (store) => ids.map((id) => store.get(id)));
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

    /**
     * バックアップの取り込み（1 トランザクション）。
     * - merge: 保存されている内容を同じトランザクション内で読み、更新日時が新しい方を採用する
     *   （確認画面を開いている間に別のタブで変更されても、その時点の最新の内容と比べる）
     * - replace: 全件を削除してから書き込む
     * - colorLabels: ファイルの色の名前（ない場合は null）。今の名前と合わせた結果を同じトランザクションで保存する（mergeColorLabels）
     * どこかで失敗した場合はトランザクションごと取り消され、何も変更されない。
     * @param {'merge'|'replace'} mode
     * @param {object[]} tasks 検証済みのタスク
     * @param {object|null} [colorLabels] 検証済みの色の名前
     * @returns {Promise<{mode: string, added: number, updated: number, unchanged: number, keptNewer: number, removed: number, total: number, colorLabels: object}>}
     */
    async importTasks(mode, tasks, colorLabels = null) {
      let result;
      let labels = null;
      await write((store, fail, commit, tx) => {
        const meta = tx.objectStore('meta');
        // 先に今の色の名前と（追加のときは）今のタスクを読み、すべて揃ってから書き込んで確定する
        const currentLabels = meta.get('colorLabels');
        const current = mode === 'replace' ? store.count() : store.getAll();
        current.onsuccess = () => {
          try {
            labels = mergeColorLabels(currentLabels.result?.value ?? null, colorLabels, mode);
            meta.put({ key: 'colorLabels', value: labels });
            if (mode === 'replace') {
              store.clear();
              for (const task of tasks) store.put(task);
              result = { mode, added: tasks.length, updated: 0, unchanged: 0, keptNewer: 0, removed: current.result, total: tasks.length };
            } else {
              const { toPut, ...counts } = planMerge(current.result, tasks);
              for (const task of toPut) store.put(task);
              result = { mode, ...counts, removed: 0 };
            }
            commit();
          } catch (error) {
            fail(classifyWriteError(error));
          }
        };
      }, ['tasks', 'meta']);
      return { ...result, colorLabels: labels };
    },
  };
}
