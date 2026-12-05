// 通知（トースト）
// popover（top layer）で表示する。モーダル表示中は、最前面のダイアログの中に表示する
// （ダイアログの外は操作できなくなり、通知を押したつもりが下のダイアログを押してしまうため）。
// ダイアログの中では画面の上端に出す（下端だとダイアログの操作ボタンを覆うため。CSS で指定）。
// 成功・情報は 3 秒で消える（ホバー中は止める）。エラーは閉じるまで残す。

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useAppState } from '../state/store.js';
import { dismissToast } from '../state/actions.js';
import { useTopModal } from './modalStack.js';
import { Icon } from './Icon.jsx';

const AUTO_DISMISS_MS = 3000;
const ICONS = { success: 'check', info: 'info', error: 'alert' };

/** @param {{dialogRef?: {current: HTMLDialogElement|null}}} props dialogRef を渡すとそのダイアログの中の表示場所になる */
export function Toasts({ dialogRef }) {
  const top = useTopModal();
  const active = dialogRef ? top !== null && top === dialogRef.current : top === null;
  return active ? <ToastRegion /> : null;
}

function ToastRegion() {
  const toasts = useAppState((s) => s.toasts);
  const ref = useRef(null);
  const lastId = toasts.length ? toasts[toasts.length - 1].id : 0;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    const isOpen = el.matches(':popover-open');
    if (toasts.length === 0) {
      if (isOpen) el.hidePopover();
      return;
    }
    // 新しい通知のたびに表示し直し、後から開いたモーダルより手前に出す
    if (isOpen) el.hidePopover();
    el.showPopover();
  }, [lastId, toasts.length === 0]);

  return (
    <div ref={ref} popover="manual" class="toast-region" aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} />
      ))}
    </div>
  );
}

function ToastItem({ toast }) {
  const [paused, setPaused] = useState(false);
  const persistent = toast.kind === 'error';

  useEffect(() => {
    if (persistent || paused) return undefined;
    const timer = setTimeout(() => dismissToast(toast.id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [toast.id, paused, persistent]);

  return (
    <div
      class={`toast toast-${toast.kind}`}
      role={persistent ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusIn={() => setPaused(true)}
      onFocusOut={() => setPaused(false)}
    >
      <span class="toast-icon">
        <Icon name={ICONS[toast.kind]} size={16} />
      </span>
      <span class="toast-body">
        <span class="toast-message">
          {toast.message}
          {toast.count > 1 && <span class="toast-count">（{toast.count}回）</span>}
        </span>
        {toast.detail && <span class="toast-detail">{toast.detail}</span>}
      </span>
      {toast.action && (
        <button
          type="button"
          class="toast-action"
          onClick={() => {
            toast.action.run();
            dismissToast(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      )}
      {(persistent || !toast.action) && (
        <button type="button" class="toast-close" aria-label="通知を閉じる" onClick={() => dismissToast(toast.id)}>
          <Icon name="x" size={14} />
        </button>
      )}
    </div>
  );
}
