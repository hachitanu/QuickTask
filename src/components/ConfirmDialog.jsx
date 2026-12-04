import { useAppState } from '../state/store.js';
import { resolveConfirm } from '../state/actions.js';
import { Dialog } from './Dialog.jsx';
import { cx } from './TaskParts.jsx';

/** 確認ダイアログ。誤操作防止のため既定フォーカスは「キャンセル」 */
export function ConfirmDialog() {
  const confirm = useAppState((s) => s.confirm);
  return (
    <Dialog
      open={!!confirm}
      onRequestClose={() => resolveConfirm(false)}
      className="dialog-confirm"
      role="alertdialog"
      labelledBy="confirm-title"
      describedBy="confirm-message"
    >
      {confirm && (
        <div class="confirm">
          <h2 id="confirm-title" class="confirm-title">{confirm.title}</h2>
          <p id="confirm-message" class="confirm-message">{confirm.message}</p>
          <div class="confirm-actions">
            <button type="button" class="btn btn-secondary" autofocus onClick={() => resolveConfirm(false)}>
              キャンセル
            </button>
            <button type="button" class={cx('btn', confirm.danger ? 'btn-danger' : 'btn-primary')} onClick={() => resolveConfirm(true)}>
              {confirm.confirmLabel}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
