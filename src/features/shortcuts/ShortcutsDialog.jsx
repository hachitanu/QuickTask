// ショートカット一覧（? キー、またはサイドバーの「ショートカット」から開く）

import { Fragment } from 'preact';
import { useAppState } from '../../state/store.js';
import { closeShortcuts } from '../../state/actions.js';
import { Dialog } from '../../components/Dialog.jsx';
import { Icon } from '../../components/Icon.jsx';

/** keys: 同時に押すキーは配列、どれか 1 つは「／」で区切る文字列 */
const GROUPS = [
  {
    title: '全体',
    items: [
      { keys: [['Ctrl', 'K']], label: 'クイック追加欄へ移動' },
      { keys: [['Win', '1']], label: 'QuickTask を開いていなくても Inbox に追加（「アプリとして使う」の手順で、追加用のショートカットをタスクバーの左端にピン留めした場合）' },
      { keys: [['1'], ['2'], ['3'], ['4']], label: 'ダッシュボード／カンバン／今日・今週／カレンダーへ' },
      { keys: [['?']], label: 'この一覧を表示' },
      { keys: [['Esc']], label: 'ダイアログ・メニューを閉じる／入力欄から抜ける' },
      { keys: [['Tab'], ['Shift', 'Tab']], label: '次／前の項目へ移動' },
    ],
  },
  {
    title: 'タスク（一覧の行・カード）',
    items: [
      { keys: [['Enter']], label: '詳細を開く' },
      { keys: [['Space']], label: 'チェックボックスで完了／未完了を切り替え' },
      { keys: [['Delete']], label: '削除（確認あり）' },
      { keys: [['Shift', '←'], ['Shift', '→']], label: 'カンバンで左右の列へ移動' },
      { keys: [['Shift', '↑'], ['Shift', '↓']], label: '今日のタスクの順番を入れ替え（やる順。その日だけ有効）' },
    ],
  },
  {
    title: 'カレンダー',
    items: [
      { keys: [['←'], ['→'], ['↑'], ['↓']], label: '日付を移動（±1日／±1週）' },
      { keys: [['Home'], ['End']], label: '週の初め／終わりへ' },
      { keys: [['PageUp'], ['PageDown']], label: '前／次の月へ' },
      { keys: [['Enter']], label: '日付を選ぶ（右のパネルに一覧と追加欄）' },
    ],
  },
  {
    title: '入力欄',
    items: [
      { keys: [['Enter']], label: '登録し、期限・色などを選ぶ画面を開く（もう一度 Enter で閉じる）。日本語の変換を確定する Enter では登録しません' },
      { keys: [['Esc']], label: '入力欄から抜ける（日付ごとの追加欄は閉じる）' },
    ],
  },
];

export function ShortcutsDialog() {
  const open = useAppState((s) => s.shortcutsOpen);
  return (
    <Dialog open={open} onRequestClose={closeShortcuts} className="dialog-shortcuts" labelledBy="shortcuts-title">
      {open && (
        <div class="shortcuts">
          <header class="shortcuts-header">
            <h2 id="shortcuts-title">キーボードショートカット</h2>
            <button type="button" class="icon-btn" aria-label="閉じる" onClick={closeShortcuts}>
              <Icon name="x" />
            </button>
          </header>
          <div class="shortcuts-body">
            {GROUPS.map((group) => (
              <section key={group.title} class="shortcuts-group" aria-labelledby={`shortcuts-${group.title}`}>
                <h3 id={`shortcuts-${group.title}`}>{group.title}</h3>
                <dl>
                  {group.items.map((item) => (
                    <div key={item.label} class="shortcut-item">
                      <dt>
                        {item.keys.map((combo, i) => (
                          <span key={i} class="shortcut-combo">
                            {i > 0 && <span class="shortcut-or">／</span>}
                            {combo.map((k, j) => (
                              <Fragment key={k}>
                                {j > 0 && <span class="shortcut-plus">+</span>}
                                <kbd>{k}</kbd>
                              </Fragment>
                            ))}
                          </span>
                        ))}
                      </dt>
                      <dd>{item.label}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            <p class="shortcuts-note">1〜4・?・Delete は、入力欄で文字を入力しているときは使えません（文字の入力になります）。</p>
          </div>
        </div>
      )}
    </Dialog>
  );
}
