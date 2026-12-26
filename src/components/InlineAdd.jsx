// 日付を決めてタスクを追加する 1 行の入力欄（今日・今週、カレンダー）
// クイック追加と同じく: Enter で登録（IME 変換確定の Enter は無視）、成功したら空にして期限・色などを決める画面を開く、失敗したら入力を残す。

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { addTask, openSetup } from '../state/actions.js';
import { LIMITS } from '../domain/task.js';
import { Icon } from './Icon.jsx';
import { cx } from './TaskParts.jsx';

const isImeComposing = (e) => e.isComposing || e.keyCode === 229;

/**
 * @param {{id: string, label: string, placeholder: string, makeInput: () => object, autoFocus?: boolean, onCancel?: () => void, inputRef?: object}} props
 *   makeInput: タスク名以外の項目（予定日・ステータスなど）
 */
export function InlineAdd({ id, label, placeholder, makeInput, autoFocus = false, onCancel, inputRef }) {
  const ownRef = useRef(null);
  const ref = inputRef ?? ownRef;
  const [value, setValue] = useState('');
  const [shaking, setShaking] = useState(false);
  const busy = useRef(false);

  useLayoutEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, []);

  const submit = async () => {
    const submitted = value;
    if (!submitted.trim()) {
      setShaking(false);
      requestAnimationFrame(() => setShaking(true));
      return;
    }
    if (busy.current) return;
    busy.current = true;
    const task = await addTask({ title: submitted, ...makeInput() });
    busy.current = false;
    // 保存を待つ間に続けて入力された文字は残す
    if (!task) return;
    setValue((v) => (v.startsWith(submitted) ? v.slice(submitted.length).trimStart() : v));
    ref.current?.focus();
    openSetup(task.id);
  };

  return (
    <div class={cx('inline-add', shaking && 'is-shaking')} onAnimationEnd={() => setShaking(false)}>
      <Icon name="plus" size={16} />
      <input
        ref={ref}
        id={id}
        class="inline-add-input"
        type="text"
        value={value}
        maxLength={LIMITS.title}
        aria-label={label}
        placeholder={placeholder}
        autocomplete="off"
        spellcheck={false}
        writingsuggestions="false"
        onInput={(e) => setValue(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isImeComposing(e)) {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            if (onCancel) onCancel();
            else e.currentTarget.blur();
          }
        }}
      />
      {value.trim() && (
        <button type="button" class="btn btn-primary btn-xs" onClick={submit}>
          追加
        </button>
      )}
    </div>
  );
}
