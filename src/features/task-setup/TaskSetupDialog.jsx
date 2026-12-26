// 追加した直後に、期限・予定日・色・優先度を決める画面（決定 Q14）
// - タスクは開く前に保存済み。何も選ばずに Enter／Esc で閉じれば、これまでどおりタスク名だけの登録になる
// - 選んだ時点で自動保存する（詳細画面と同じ）。閉じるときは保存の完了を待つ
//   （Win+1 のウィンドウは続けて閉じるため、保存の失敗を見落とさないようにする）

import { useEffect, useRef } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { closeSetup, updateTask } from '../../state/actions.js';
import { PRIORITIES, PRIORITY_LABELS, STATUS_LABELS } from '../../domain/task.js';
import { Dialog } from '../../components/Dialog.jsx';
import { Icon } from '../../components/Icon.jsx';
import { ColorField, DateField, Segmented } from '../../components/TaskFields.jsx';

/** @param {{canOpenDetail?: boolean}} props canOpenDetail: 「詳しく入力」を出すか（Win+1 のウィンドウには詳細画面がない） */
export function TaskSetupDialog({ canOpenDetail = true }) {
  const setup = useAppState((s) => s.setup);
  const task = useAppState((s) => (s.setup ? s.tasks.find((t) => t.id === s.setup.taskId) ?? null : null));
  const lastSave = useRef(null);

  // 別のタブで削除された場合は閉じる
  useEffect(() => {
    if (setup && !task) closeSetup();
  }, [setup, task]);

  const save = (patch) => {
    lastSave.current = updateTask(task.id, patch);
  };

  const close = async (result) => {
    const saving = lastSave.current;
    lastSave.current = null;
    // 保存に失敗したら閉じずに通知を見せる（もう一度の操作で閉じられる）。
    // Escape の連打などでブラウザが先に閉じていた場合は、状態だけ「開いたまま」にならないよう閉じる
    if (saving && !(await saving) && document.querySelector('.dialog-setup')?.open) return;
    closeSetup(result);
  };

  return (
    <Dialog open={!!task} onRequestClose={() => close('done')} className="dialog-setup" labelledBy="setup-title">
      {task && <SetupForm key={task.id} task={task} save={save} close={close} canOpenDetail={canOpenDetail} />}
    </Dialog>
  );
}

function SetupForm({ task, save, close, canOpenDetail }) {
  const today = useAppState((s) => s.today);
  const dateWarning = task.scheduledDate && task.dueDate && task.scheduledDate > task.dueDate;

  return (
    <form
      class="setup"
      onSubmit={(e) => {
        e.preventDefault();
        close('done');
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        if (e.repeat) {
          // 追加の Enter を押し続けたときに、開いた画面がそのまま閉じないようにする
          e.preventDefault();
        } else if (e.target.matches('.quick-date[aria-pressed="true"]')) {
          // 「明日」などを選んだ直後の Enter は、同じ日付の選び直しではなく完了とみなす
          e.preventDefault();
          close('done');
        }
      }}
    >
      <header class="setup-header">
        <p class="setup-added">
          <Icon name="check" size={14} />
          {STATUS_LABELS[task.status]} に追加しました
        </p>
        <h2 id="setup-title" class="setup-title">
          {task.title}
        </h2>
      </header>
      <div class="setup-body">
        <DateField id="setup-due" label="期限" value={task.dueDate} today={today} onChange={(v) => save({ dueDate: v })} autofocus />
        <DateField id="setup-scheduled" label="予定日" value={task.scheduledDate} today={today} onChange={(v) => save({ scheduledDate: v })} />
        {dateWarning && (
          <p class="field-warning">
            <Icon name="alert" size={14} />
            予定日が期限より後になっています
          </p>
        )}
        <ColorField name="setup-color" value={task.color} onChange={(color) => save({ color })} />
        <Segmented
          name="setup-priority"
          label="優先度"
          value={task.priority}
          options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))}
          onChange={(priority) => save({ priority })}
        />
      </div>
      <footer class="setup-footer">
        {canOpenDetail && (
          <button type="button" class="btn btn-ghost" onClick={() => close('detail')}>
            詳しく入力
          </button>
        )}
        <button type="submit" class="btn btn-primary">
          完了
          <kbd>Enter</kbd>
        </button>
      </footer>
    </form>
  );
}
