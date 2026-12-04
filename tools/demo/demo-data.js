// サンプルデータ投入ページ（開発・デモ用。配布物 dist/QuickTask.html には含めない）
// file:// のページは保存領域を共有するため、このページから QuickTask のデータベースに書き込める。
// サンプルの ID は "demo-" で始まり、「サンプルを削除」ではそれだけを消す（利用者が登録したタスクには触れない）。

import { openDatabase } from '../../src/data/db.js';
import { createTask } from '../../src/domain/task.js';
import { addDays, todayKey } from '../../src/domain/dates.js';

const DEMO_PREFIX = 'demo-';

/** 今日を基準にしたサンプル（ダッシュボードの各区分に表示されるように日付を決める） */
function sampleTasks(now) {
  const t = todayKey(now);
  const minutesAgo = (m) => new Date(now.getTime() - m * 60_000).toISOString();
  const list = [
    { title: '設計書レビュー指摘の反映', status: 'todo', priority: 'high', category: 'A社案件', dueDate: addDays(t, -2), description: 'レビュー記録の No.3〜7 を反映する\n反映後に再レビュー依頼' },
    { title: '顧客への回答メール', status: 'doing', category: 'B社', scheduledDate: addDays(t, -1) },
    { title: '見積書の修正（A社）', status: 'todo', priority: 'high', category: 'A社案件', dueDate: t },
    { title: 'テスト仕様書の作成', status: 'todo', scheduledDate: t, dueDate: addDays(t, 5) },
    { title: '週報提出', status: 'done', scheduledDate: t },
    { title: 'リリース判定資料', status: 'todo', priority: 'high', dueDate: addDays(t, 1) },
    { title: '結合テスト', status: 'doing', scheduledDate: addDays(t, 1) },
    { title: '週次報告の準備', status: 'todo', priority: 'low', scheduledDate: addDays(t, 2) },
    { title: '四半期レポートのたたき台', status: 'todo', scheduledDate: addDays(t, 10) },
    { title: '手順書の整備', status: 'todo', priority: 'low' },
    { title: '研修資料を読む', status: 'inbox' },
    { title: 'B社の議事録まとめ', status: 'inbox' },
    { title: 'Excel集計マクロ修正', status: 'inbox' },
  ];
  // 下の行ほど新しく作成されたことにする（Inbox は新しい順に並ぶ）
  return list.map((input, i) =>
    createTask(input, { id: `${DEMO_PREFIX}${String(i + 1).padStart(2, '0')}`, now: minutesAgo((list.length - i) * 7) }),
  );
}

function run(db, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('tasks', 'readwrite');
    const store = tx.objectStore('tasks');
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
    const req = store.getAllKeys();
    req.onsuccess = () => {
      const demoKeys = req.result.filter((k) => typeof k === 'string' && k.startsWith(DEMO_PREFIX));
      result = work(store, demoKeys);
    };
  });
}

const $ = (id) => document.getElementById(id);
const setStatus = (text, kind = 'info') => {
  $('status').textContent = text;
  $('status').dataset.kind = kind;
};

let db = null;

async function refreshCount() {
  const count = await run(db, (_s, keys) => keys.length);
  $('count').textContent = `${count} 件`;
}

async function addSamples() {
  const tasks = sampleTasks(new Date());
  await run(db, (store, keys) => {
    for (const k of keys) store.delete(k); // 入れ直し（重複させない）
    for (const task of tasks) store.put(task);
  });
  await refreshCount();
  setStatus(`サンプルを ${tasks.length} 件追加しました。QuickTask を開いている場合は再読み込みしてください。`, 'success');
}

async function removeSamples() {
  const removed = await run(db, (store, keys) => {
    for (const k of keys) store.delete(k);
    return keys.length;
  });
  await refreshCount();
  setStatus(`サンプルを ${removed} 件削除しました（自分で登録したタスクは残っています）。`, 'success');
}

async function main() {
  try {
    db = await openDatabase();
  } catch (error) {
    setStatus(`データベースを開けませんでした: ${error.technical || error.message}`, 'error');
    return;
  }
  await refreshCount();
  for (const button of document.querySelectorAll('button')) button.disabled = false;
  $('add').addEventListener('click', () => addSamples().catch((e) => setStatus(`失敗しました: ${e?.message}`, 'error')));
  $('remove').addEventListener('click', () => removeSamples().catch((e) => setStatus(`失敗しました: ${e?.message}`, 'error')));
}

main();
