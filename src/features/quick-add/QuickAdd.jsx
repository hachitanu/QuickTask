// クイック追加欄（全画面の上部に常時表示）
// - Enter でタスク名だけを Inbox に登録。日本語入力の変換確定の Enter では登録しない
// - 保存に成功したら欄を空にして、期限・色などを決める画面を開く（決定 Q14）。閉じると欄にフォーカスが戻り、続けて登録できる
// - 失敗したら入力を残す

import { useEffect, useRef, useState } from 'preact/hooks';
import { addTask, openDetail, openSetup, showToast } from '../../state/actions.js';
import { LIMITS } from '../../domain/task.js';
import { Icon } from '../../components/Icon.jsx';
import { cx } from '../../components/TaskParts.jsx';

let focusHandler = null;

/** Ctrl+K から呼ぶ */
export function focusQuickAdd() {
  focusHandler?.();
}

/** IME 変換中のキー入力か（変換確定の Enter を登録に使わない） */
export const isImeComposing = (e) => e.isComposing || e.keyCode === 229;

export function QuickAdd({ disabled }) {
  const inputRef = useRef(null);
  const [value, setValue] = useState('');
  const [shake, setShake] = useState(false);
  const [focused, setFocused] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    focusHandler = () => {
      const input = inputRef.current;
      if (!input || input.disabled) return;
      input.focus();
      input.select();
    };
    return () => {
      focusHandler = null;
    };
  }, []);

  async function submit() {
    const submitted = inputRef.current.value;
    const title = submitted.trim();
    if (!title) {
      setShake(true);
      return;
    }
    if (busy.current) return;
    busy.current = true;
    const task = await addTask({ title });
    busy.current = false;
    if (!task) return; // 失敗時は入力を残す（通知は addTask が出す）
    // 保存を待つ間に続けて入力された文字は消さない
    setValue((current) => (current.startsWith(submitted) ? current.slice(submitted.length).trimStart() : current));
    inputRef.current?.focus(); // ［追加］ボタンで登録した場合も、閉じたあと欄に戻す
    if ((await openSetup(task.id)) === 'detail') return;
    showToast({
      key: 'quick-add',
      kind: 'success',
      message: 'Inbox に追加しました',
      detail: `「${task.title}」`,
      action: { label: '開く', run: () => openDetail(task.id) },
    });
  }

  function onKeyDown(e) {
    if (e.key === 'Enter' && !isImeComposing(e)) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape' && !isImeComposing(e)) {
      e.currentTarget.blur();
    }
  }

  const hasText = value.trim() !== '';

  return (
    <div class={cx('quick-add', focused && 'is-focused', shake && 'is-shaking')} onAnimationEnd={() => setShake(false)}>
      <span class="quick-add-icon">
        <Icon name="plus" size={18} />
      </span>
      <input
        ref={inputRef}
        id="quick-add-input"
        class="quick-add-input"
        type="text"
        value={value}
        disabled={disabled}
        maxLength={LIMITS.title}
        placeholder="タスクを入力して Enter で Inbox に追加"
        aria-label="タスクをすばやく追加（Enter で Inbox に登録）"
        aria-keyshortcuts="Control+K"
        autocomplete="off"
        spellcheck={false}
        writingsuggestions="false"
        enterkeyhint="done"
        onInput={(e) => setValue(e.currentTarget.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {hasText ? (
        <button type="button" class="quick-add-submit" onClick={submit} disabled={disabled}>
          追加
          <kbd>Enter</kbd>
        </button>
      ) : (
        <span class="quick-add-hint" aria-hidden="true">
          <kbd>Ctrl</kbd>
          <kbd>K</kbd>
        </span>
      )}
    </div>
  );
}
