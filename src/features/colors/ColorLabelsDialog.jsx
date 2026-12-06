// 色の名前の設定（2026-12-05 追加、決定 Q12）
// 色に「案件」「社内」などの名前を付ける。名前はすべてのタスクで共通。カレンダーの凡例・詳細・読み上げに使う。
// タスクの詳細（色の欄）とカレンダーの凡例から開く。

import { useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { closeColorLabels, saveColorLabels, showToast } from '../../state/actions.js';
import { COLOR_NAMES, LIMITS, TASK_COLORS } from '../../domain/task.js';
import { Dialog } from '../../components/Dialog.jsx';
import { Icon } from '../../components/Icon.jsx';
import { ColorDot } from '../../components/TaskParts.jsx';
import { isImeComposing } from '../quick-add/QuickAdd.jsx';

export function ColorLabelsDialog() {
  const open = useAppState((s) => s.colorLabelsOpen);
  return (
    <Dialog open={open} onRequestClose={closeColorLabels} className="dialog-colors" labelledBy="colors-title">
      {open && <ColorLabelsForm />}
    </Dialog>
  );
}

function ColorLabelsForm() {
  const labels = useAppState((s) => s.colorLabels);
  const [values, setValues] = useState(() => Object.fromEntries(TASK_COLORS.map((c) => [c, labels[c] ?? ''])));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    const ok = await saveColorLabels(values);
    setSaving(false);
    if (!ok) return; // 失敗の通知は saveColorLabels が出す。入力は残す
    closeColorLabels();
    showToast({ kind: 'success', message: '色の名前を保存しました', key: 'color-labels' });
  };

  return (
    <div class="colors">
      <header class="colors-header">
        <h2 id="colors-title">色の名前</h2>
        <button type="button" class="icon-btn" aria-label="閉じる（保存しない）" title="閉じる（保存しない）" onClick={closeColorLabels}>
          <Icon name="x" />
        </button>
      </header>
      <div class="colors-body">
        <p class="colors-lead">
          色に名前を付けると、カレンダーの凡例やタスクの詳細に表示されます。名前はすべてのタスクで共通です。空欄の色は「赤」などと表示します。
        </p>
        <ul class="colors-list">
          {TASK_COLORS.map((color, i) => (
            <li key={color} class="colors-row">
              <ColorDot color={color} />
              <label class="colors-name" for={`color-label-${color}`}>
                {COLOR_NAMES[color]}
              </label>
              <input
                id={`color-label-${color}`}
                class="input"
                type="text"
                value={values[color]}
                maxLength={LIMITS.colorLabel}
                placeholder={i === 0 ? '例: 案件' : i === 5 ? '例: 社内' : '名前なし'}
                autocomplete="off"
                spellcheck={false}
                writingsuggestions="false"
                onInput={(e) => {
                  const { value } = e.currentTarget;
                  setValues((v) => ({ ...v, [color]: value }));
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || isImeComposing(e)) return;
                  e.preventDefault();
                  save();
                }}
              />
            </li>
          ))}
        </ul>
      </div>
      <footer class="colors-footer">
        <button type="button" class="btn btn-secondary" onClick={closeColorLabels}>
          キャンセル
        </button>
        <button type="button" class="btn btn-primary" disabled={saving} onClick={save}>
          保存
        </button>
      </footer>
    </div>
  );
}
