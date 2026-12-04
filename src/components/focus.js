// フォーカスの管理: 操作の対象が消えたあとも、キーボードで続けて操作できる場所へフォーカスを移す。
//
// 例: 一覧の行を削除した → 同じ位置の行（なければ 1 つ上）→ 一覧が空なら見出し → 画面の見出し
//     カンバンのカードを詳細で別の列へ移した → 移動先のそのカード

import { confirmDelete, deleteTask } from '../state/actions.js';

const ITEM = '[data-task-id], [data-card-id]';
const ITEM_MAIN = '.task-row-main, .kanban-card-main';
const REGION = '.kanban-column, .panel, section';

const itemId = (item) => item?.dataset.taskId ?? item?.dataset.cardId ?? null;

/** 見出しなど、本来はフォーカスしない要素にフォーカスする */
export function focusStatic(element) {
  if (!element) return false;
  if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
  element.focus();
  return document.activeElement === element;
}

/** 画面の見出し（h1）にフォーカスする。画面を切り替えたとき・戻り先がないときに使う */
export function focusPageTitle() {
  return focusStatic(document.querySelector('.content .page-title'));
}

/**
 * 今フォーカスしている要素（または element）の位置を覚え、あとで戻すための関数を返す。
 * 戻す時点で要素がなくなっていれば、同じタスク → 同じ一覧の近い項目 → 見出し の順に代わりを探す。
 * @param {Element|null} [element]
 * @returns {() => void}
 */
export function rememberFocus(element = document.activeElement) {
  if (!element || element === document.body || element === document.documentElement) return () => {};
  const item = element.closest(ITEM);
  const id = itemId(item);
  const list = item?.parentElement ?? null;
  const index = list ? [...list.children].indexOf(item) : -1;
  const region = (item ?? element).closest(REGION);
  const fromToast = !!element.closest('.toast-region');
  // 同じタスクの中で、どの部品に戻すか（チェックボックスならチェックボックスへ）
  const parts = element.matches('.checkbox') ? ['.checkbox'] : ITEM_MAIN.split(', ');

  return function restore() {
    if (element.isConnected && !element.closest('[inert]')) {
      element.focus();
      if (document.activeElement === element) return;
    }
    if (id) {
      const key = CSS.escape(id);
      const same = document.querySelector(parts.flatMap((part) => [`[data-task-id="${key}"] ${part}`, `[data-card-id="${key}"] ${part}`]).join(', '));
      if (same && !same.closest('dialog')) {
        same.focus();
        return;
      }
    }
    if (list?.isConnected) {
      const items = [...list.children].filter((li) => li.matches(ITEM));
      const next = items[Math.min(index, items.length - 1)]?.querySelector(ITEM_MAIN);
      if (next) {
        next.focus();
        return;
      }
    }
    if (fromToast) {
      // 通知の「開く」から開いた場合は、クイック追加欄へ戻す（続けて入力できるように）
      const input = document.querySelector('#quick-add-input');
      if (input && !input.disabled) {
        input.focus();
        return;
      }
    }
    if (region?.isConnected && focusStatic(region.querySelector('h2'))) return;
    focusPageTitle();
  };
}

/** フォーカスが行き場を失っているか（要素が消えて body に戻った） */
export const isFocusLost = () => !document.activeElement || document.activeElement === document.body;

/**
 * origin が画面から消えたら（行・カードの移動や削除）、フォーカスが行き場を失っていれば restore する。
 * 画面の更新がいつ行われるかに依存しないよう、DOM の変化を監視して消えた時点で判定する。
 */
export function restoreFocusOnRemoval(origin, restore, timeoutMs = 2000) {
  const run = () => {
    if (isFocusLost()) restore();
  };
  if (!origin?.isConnected) {
    run();
    return;
  }
  const observer = new MutationObserver(() => {
    if (origin.isConnected) return;
    observer.disconnect();
    clearTimeout(timer);
    run();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const timer = setTimeout(() => observer.disconnect(), timeoutMs);
}

/**
 * 確認してから削除し、削除後は近くの項目へフォーカスを移す（キーボードで続けて操作できるように）。
 * @returns {Promise<boolean>} 削除したか
 */
export async function confirmAndDelete(task, origin = document.activeElement) {
  const restore = rememberFocus(origin);
  if (!(await confirmDelete(task))) return false;
  const deleted = await deleteTask(task);
  // 行・カードが画面から消えたら近くの項目へ移す
  if (deleted) restoreFocusOnRemoval(origin, restore);
  return !!deleted;
}
