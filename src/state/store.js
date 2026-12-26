// アプリ全体の状態（単一ストア）と、コンポーネントから購読するためのフック

import { useEffect, useReducer, useRef } from 'preact/hooks';
import { todayKey } from '../domain/dates.js';

/**
 * @typedef {object} AppState
 * @property {'loading'|'ready'|'error'} phase
 * @property {{kind: string, technical: string}|null} error 起動失敗の内容
 * @property {object[]} tasks 全タスク（IndexedDB と同じ内容をメモリに保持）
 * @property {string} today ローカル日付 "YYYY-MM-DD"（日付が変わると更新）
 * @property {string|null} detailTaskId 詳細モーダルで開いているタスク
 * @property {{taskId: string, resolve: (result: 'done'|'detail') => void}|null} setup 追加した直後の設定画面（決定 Q14）
 * @property {object|null} confirm 確認ダイアログ
 * @property {boolean} desktopGuideOpen 「デスクトップアプリとして使う」案内
 * @property {boolean} shortcutsOpen ショートカット一覧
 * @property {boolean} dataManagerOpen データ管理（エクスポート・インポート）
 * @property {object[]} toasts 通知
 * @property {{persisted: boolean|null, invalidCount: number}} storage persisted: 自動削除からの保護 / invalidCount: 不正な形式のため表示していない件数
 * @property {{lastExportAt: string|null}} backup 最終バックアップ日時（ISO）
 * @property {Record<string, string>} colorLabels 色の名前（例: { red: '案件', blue: '社内' }。名前のない色は含めない）
 * @property {{date: string, ids: string[]}|null} todayOrder 今日のやる順（その日だけ有効）
 * @property {boolean} colorLabelsOpen 色の名前の設定
 */

/** @type {AppState} */
let state = {
  phase: 'loading',
  error: null,
  tasks: [],
  today: todayKey(),
  detailTaskId: null,
  setup: null,
  confirm: null,
  desktopGuideOpen: false,
  shortcutsOpen: false,
  dataManagerOpen: false,
  toasts: [],
  storage: { persisted: null, invalidCount: 0 },
  backup: { lastExportAt: null },
  colorLabels: {},
  todayOrder: null,
  colorLabelsOpen: false,
};

const listeners = new Set();

export function getState() {
  return state;
}

/** 状態を部分的に更新する。関数を渡すと現在の状態から変更内容を作れる */
export function setState(update) {
  const patch = typeof update === 'function' ? update(state) : update;
  if (!patch) return;
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * 状態の一部を購読する。selector の戻り値が変わったときだけ再描画する。
 * @template T
 * @param {(s: AppState) => T} selector
 * @returns {T}
 */
export function useAppState(selector) {
  const [, rerender] = useReducer((n) => n + 1, 0);
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const value = selector(state);
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    const check = () => {
      if (!Object.is(selectorRef.current(state), valueRef.current)) rerender();
    };
    const unsubscribe = subscribe(check);
    check(); // 描画から購読開始までの間の変更を取りこぼさない
    return unsubscribe;
  }, []);

  return value;
}
