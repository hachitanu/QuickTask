// すぐに Inbox に追加するウィンドウ（2026-12-05 決定 Q11）
//
// QuickTask.html#/capture を Edge のアプリモード（--app）で開く。このコマンドのショートカットをタスクバーの左端にピン留めすると、
// Windows 標準の Win+1 で、QuickTask を開いていなくてもどこからでも呼び出せる（2026-12-06 に Ctrl+Alt+Q から変更）。
// Web ページは OS 全体のキー入力を受け取れないため、起動は Windows の標準機能に任せる。
//
// - タスク名を入れて Enter → Inbox に保存 → 期限・色などを決める画面（決定 Q14）→ 閉じると「追加しました」を見せてウィンドウを閉じる
// - Esc → 何もせずに閉じる。保存に失敗した場合は閉じずに入力を残す
// - 開いている QuickTask の画面には、タブ間の同期ですぐ反映される
// - ページが自分でウィンドウを閉じられるのは、そのウィンドウの履歴が 1 件だけのとき（Chromium の仕様。Phase 5 後に確認）。
//   そのためこの画面では URL（ハッシュ）を変えない。閉じられなかった場合は Ctrl+W を案内する

import { useEffect, useRef, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { addTask, openSetup } from '../../state/actions.js';
import { LIMITS } from '../../domain/task.js';
import { Icon, Logo } from '../../components/Icon.jsx';
import { Toasts } from '../../components/Toasts.jsx';
import { cx } from '../../components/TaskParts.jsx';
import { ErrorScreen } from '../../app/ErrorScreen.jsx';
import { TaskSetupDialog } from '../task-setup/TaskSetupDialog.jsx';
import { isImeComposing } from '../quick-add/QuickAdd.jsx';

/** 「追加しました」を見せてから閉じるまでの時間 */
export const CAPTURE_CLOSE_DELAY_MS = 450;

/**
 * ウィンドウを閉じる。閉じられない場合（通常のタブで別のページから移ってきた等）は false。
 * 閉じられないときに window.close() を呼ぶとブラウザがコンソールに警告を出すため、履歴の件数で先に判定する
 * （Chromium は履歴が 2 件以上あるウィンドウをスクリプトから閉じさせない）。
 */
function closeWindow() {
  if (window.history.length > 1) return Promise.resolve(false);
  window.close();
  return new Promise((resolve) => {
    setTimeout(() => resolve(false), 300);
  });
}

export function CaptureApp() {
  const phase = useAppState((s) => s.phase);
  const error = useAppState((s) => s.error);
  const inputRef = useRef(null);
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [shake, setShake] = useState(false);
  // idle | saving | saved（閉じる直前）| added（閉じられなかったので続けて入力できる）| cannot-close
  const [status, setStatus] = useState('idle');
  const [added, setAdded] = useState('');
  const busy = useRef(false);
  const pending = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const save = async () => {
    const title = inputRef.current?.value.trim() ?? '';
    if (!title) {
      setShake(true);
      return;
    }
    if (busy.current) return;
    if (phase !== 'ready') {
      // 起動直後（データベースを開いている間）に Enter が押された → 開けたら保存する
      pending.current = true;
      setStatus('saving');
      return;
    }
    busy.current = true;
    setStatus('saving');
    const task = await addTask({ title });
    if (!task) {
      // 失敗の通知は addTask が出す。入力は残して、もう一度 Enter で試せるようにする
      busy.current = false;
      setStatus('idle');
      inputRef.current?.focus();
      return;
    }
    setAdded(task.title);
    setValue('');
    setStatus('saved');
    await openSetup(task.id);
    await new Promise((resolve) => setTimeout(resolve, CAPTURE_CLOSE_DELAY_MS));
    const closed = await closeWindow();
    busy.current = false;
    if (!closed) {
      setStatus('added');
      inputRef.current?.focus();
    }
  };

  useEffect(() => {
    if (phase === 'ready' && pending.current) {
      pending.current = false;
      save();
    }
  }, [phase]);

  const onKeyDown = async (e) => {
    if (isImeComposing(e)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (busy.current) return; // 保存中は閉じない
      const closed = await closeWindow();
      if (!closed) setStatus('cannot-close');
    }
  };

  if (phase === 'error') return <ErrorScreen error={error} />;

  const locked = status === 'saving' || status === 'saved';

  return (
    <main class="capture" aria-busy={phase === 'loading' ? 'true' : undefined}>
      <div class="capture-card">
        <h1 class="capture-title">
          <Logo />
          Inbox に追加
        </h1>
        <div class={cx('quick-add', 'capture-field', focused && 'is-focused', shake && 'is-shaking')} onAnimationEnd={() => setShake(false)}>
          <span class="quick-add-icon">
            <Icon name="plus" size={18} />
          </span>
          <input
            ref={inputRef}
            id="capture-input"
            class="quick-add-input"
            type="text"
            value={value}
            readOnly={locked}
            maxLength={LIMITS.title}
            placeholder="タスク名を入力して Enter"
            aria-label="Inbox に追加するタスク名（Enter で追加、Esc で閉じる）"
            aria-describedby="capture-status"
            autocomplete="off"
            spellcheck={false}
            writingsuggestions="false"
            enterkeyhint="done"
            onInput={(e) => setValue(e.currentTarget.value)}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        </div>
        <p id="capture-status" class={cx('capture-status', (status === 'saved' || status === 'added') && 'is-saved')} aria-live="polite">
          {status === 'saved' && (
            <>
              <Icon name="check" size={16} />
              <span>「{added}」を Inbox に追加しました</span>
            </>
          )}
          {status === 'added' && (
            <>
              <Icon name="check" size={16} />
              <span>「{added}」を Inbox に追加しました。続けて入力するか、Ctrl+W で閉じてください</span>
            </>
          )}
          {status === 'cannot-close' && <span>このウィンドウは Ctrl+W で閉じてください</span>}
          {(status === 'idle' || status === 'saving') && (
            <span class="capture-keys">
              <kbd>Enter</kbd> 追加
              <span class="dot-sep">・</span>
              <kbd>Esc</kbd> 閉じる
            </span>
          )}
        </p>
      </div>
      <TaskSetupDialog canOpenDetail={false} />
      <Toasts />
    </main>
  );
}
