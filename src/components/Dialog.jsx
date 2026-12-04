// モーダルダイアログ（ネイティブ <dialog> を使用）
// - showModal() により、背景の操作無効化・フォーカスの閉じ込め・閉じた後のフォーカス復帰をブラウザに任せる
// - 開いた元の要素が閉じるまでに消えた場合（削除など）は、近くの項目へフォーカスを移す
// - Escape・背景クリック・ブラウザ側で閉じられた場合も onRequestClose で状態と同期する
// - 表示中の通知はダイアログの中に出す（ダイアログの外は操作できなくなるため）

import { useLayoutEffect, useRef } from 'preact/hooks';
import { pushModal, removeModal } from './modalStack.js';
import { isFocusLost, rememberFocus } from './focus.js';
import { Toasts } from './Toasts.jsx';

export function Dialog({ open, onRequestClose, className, label, labelledBy, describedBy, role, children }) {
  const ref = useRef(null);
  const pointerDownOnBackdrop = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;
  const restoreFocus = useRef(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      restoreFocus.current = rememberFocus();
      dialog.showModal();
      pushModal(dialog);
    } else if (!open && dialog.open) {
      dialog.close();
      removeModal(dialog); // 通知をすぐにダイアログの外へ戻す（close イベントは少し遅れて届く）
    }
  }, [open]);

  // 閉じたとき（どの経路でも）: 重なり順から外し、フォーカスの戻り先がなければ代わりを探す
  const handleClosed = () => {
    removeModal(ref.current);
    const restore = restoreFocus.current;
    restoreFocus.current = null;
    if (restore && isFocusLost()) restore();
  };

  useLayoutEffect(() => () => removeModal(ref.current), []);

  return (
    <dialog
      ref={ref}
      class={className ? `dialog ${className}` : 'dialog'}
      role={role}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(e) => {
        e.preventDefault();
        closeRef.current();
      }}
      onClose={() => {
        // close イベントは閉じた少しあとに届く。その間に開き直していたら古い通知なので無視する
        if (ref.current?.open) return;
        handleClosed();
        // ブラウザ側で閉じられた場合（Escape の連打など）も状態を合わせる
        if (openRef.current) closeRef.current();
      }}
      onPointerDown={(e) => {
        pointerDownOnBackdrop.current = e.target === ref.current;
      }}
      onClick={(e) => {
        // 押した位置と離した位置がどちらも背景のときだけ閉じる（テキスト選択のはみ出しで閉じない）
        if (e.target === ref.current && pointerDownOnBackdrop.current) closeRef.current();
        pointerDownOnBackdrop.current = false;
      }}
    >
      {children}
      <Toasts dialogRef={ref} />
    </dialog>
  );
}
