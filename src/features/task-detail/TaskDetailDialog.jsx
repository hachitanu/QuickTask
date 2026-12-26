// ⑤ タスク詳細・編集（モーダル）
// 自動保存: タスク名は Enter／フォーカスが外れたとき、詳細は入力停止 400ms 後、その他は変更した時点。
// モーダルを閉じる・ページを離れるときは未保存の入力を即時保存する。

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { closeDetail, confirmDelete, deleteTask, openColorLabels, toggleComplete, updateTask } from '../../state/actions.js';
import {
  LIMITS, PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, cleanCategory, cleanTitle,
} from '../../domain/task.js';
import { selectCategories } from '../../domain/selectors.js';
import { formatDateTime } from '../../domain/dates.js';
import { Dialog } from '../../components/Dialog.jsx';
import { Icon } from '../../components/Icon.jsx';
import { Checkbox, cx } from '../../components/TaskParts.jsx';
import { ColorField, DateField, Segmented } from '../../components/TaskFields.jsx';
import { isImeComposing } from '../quick-add/QuickAdd.jsx';

const DESCRIPTION_DEBOUNCE_MS = 400;

/** 入力欄に付ける属性: ブラウザの文章予測・クラウド校正に入力内容を送らない（TECHNICAL_DESIGN §7.3） */
const PRIVATE_INPUT = { autocomplete: 'off', spellcheck: false, writingsuggestions: 'false' };

export function TaskDetailDialog() {
  const taskId = useAppState((s) => s.detailTaskId);
  const task = useAppState((s) => (s.detailTaskId ? s.tasks.find((t) => t.id === s.detailTaskId) ?? null : null));
  const flushRef = useRef(null);

  // 開いているタスクが削除された場合は閉じる
  useEffect(() => {
    if (taskId && !task) closeDetail();
  }, [taskId, task]);

  const requestClose = () => {
    flushRef.current?.();
    closeDetail();
  };

  return (
    <Dialog open={!!task} onRequestClose={requestClose} className="dialog-detail" label="タスクの詳細">
      {task && <DetailContent key={task.id} task={task} flushRef={flushRef} onClose={requestClose} />}
    </Dialog>
  );
}

function DetailContent({ task, flushRef, onClose }) {
  const today = useAppState((s) => s.today);
  const tasks = useAppState((s) => s.tasks);
  const categories = useMemo(() => selectCategories(tasks), [tasks]);

  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [category, setCategory] = useState(task.category ?? '');
  const [titleError, setTitleError] = useState('');
  const [saveState, setSaveState] = useState('idle');

  const taskRef = useRef(task);
  taskRef.current = task;
  const draft = useRef({ title, description, category });
  draft.current = { title, description, category };
  const descriptionTimer = useRef(0);
  const titleInput = useRef(null);

  // 開いた直後はタスク名の先頭を見せる（入力欄に収まらない長いタスク名は、そのままだと末尾が表示される）。
  // 開いてすぐに入力・全選択された場合は、その操作を優先して何もしない（カーソルを動かすと入力位置がずれるため）
  useEffect(() => {
    const el = titleInput.current;
    if (el && document.activeElement === el && el.value === task.title && el.selectionStart === el.selectionEnd) {
      el.setSelectionRange(0, 0);
      el.scrollLeft = 0;
    }
  }, []);

  // 保存された内容が変わったとき（自分の保存・別のタブでの変更）、利用者が入力していない欄は最新の内容に合わせる。
  // 合わせないと、閉じるときに古い内容を「未保存の入力」とみなして書き戻し、別のタブでの変更を消してしまう。
  // 入力中の欄はそのまま残し、確定したときに保存する（同じ項目は後から保存した方が残る）。
  const synced = useRef({ title: task.title, description: task.description, category: task.category ?? '' });
  useLayoutEffect(() => {
    const previous = synced.current;
    const latest = { title: task.title, description: task.description, category: task.category ?? '' };
    if (latest.title !== previous.title && draft.current.title === previous.title) setTitle(latest.title);
    if (latest.description !== previous.description && draft.current.description === previous.description) setDescription(latest.description);
    if (latest.category !== previous.category && draft.current.category === previous.category) setCategory(latest.category);
    synced.current = latest;
  }, [task]);
  const deleting = useRef(false);
  const titleErrorTimer = useRef(0);

  async function save(patch) {
    setSaveState('saving');
    const result = await updateTask(taskRef.current.id, patch);
    setSaveState(result ? 'saved' : 'error');
    return result;
  }

  /** 入力途中の値（タスク名・詳細・カテゴリ）のうち未保存のものを保存する */
  function pendingPatch() {
    const current = taskRef.current;
    const patch = {};
    const t = cleanTitle(draft.current.title);
    if (t && t !== current.title) patch.title = t;
    if (draft.current.description !== current.description) patch.description = draft.current.description;
    const c = cleanCategory(draft.current.category);
    if (c !== current.category) patch.category = c;
    return patch;
  }

  function flushAll() {
    if (deleting.current) return;
    clearTimeout(descriptionTimer.current);
    const patch = pendingPatch();
    if (Object.keys(patch).length) save(patch);
  }

  flushRef.current = flushAll;

  useEffect(() => {
    // ページを閉じる・再読み込みする前に未保存の入力を保存し、ブラウザの確認を出す
    const onBeforeUnload = (e) => {
      if (deleting.current || Object.keys(pendingPatch()).length === 0) return;
      flushAll();
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', flushAll);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', flushAll);
      clearTimeout(titleErrorTimer.current);
      flushAll(); // 閉じたとき（Escape・背景クリック含む）
    };
  }, []);

  function commitTitle() {
    const cleaned = cleanTitle(draft.current.title);
    if (!cleaned) {
      setTitle(taskRef.current.title);
      setTitleError('タスク名は必須です。元の名前に戻しました。');
      clearTimeout(titleErrorTimer.current);
      titleErrorTimer.current = setTimeout(() => setTitleError(''), 2500);
      return;
    }
    if (cleaned !== draft.current.title) setTitle(cleaned);
    if (cleaned !== taskRef.current.title) save({ title: cleaned });
  }

  function onDescriptionInput(e) {
    setDescription(e.currentTarget.value);
    clearTimeout(descriptionTimer.current);
    descriptionTimer.current = setTimeout(flushDescription, DESCRIPTION_DEBOUNCE_MS);
  }

  function flushDescription() {
    clearTimeout(descriptionTimer.current);
    if (draft.current.description !== taskRef.current.description) save({ description: draft.current.description });
  }

  function commitCategory() {
    const cleaned = cleanCategory(draft.current.category);
    setCategory(cleaned ?? '');
    if (cleaned !== taskRef.current.category) save({ category: cleaned });
  }

  const blurOnEnter = (e) => {
    if (e.key === 'Enter' && !isImeComposing(e)) {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };

  async function handleDelete() {
    const ok = await confirmDelete(taskRef.current);
    if (!ok) return;
    deleting.current = true;
    const result = await deleteTask(taskRef.current);
    if (!result) deleting.current = false;
  }

  const done = task.status === 'done';
  const dateWarning = task.scheduledDate && task.dueDate && task.scheduledDate > task.dueDate;

  return (
    <div class="detail">
      <header class="detail-header">
        <Checkbox
          size="lg"
          checked={done}
          onToggle={() => toggleComplete(task)}
          label={done ? 'このタスクを未完了に戻す' : 'このタスクを完了にする'}
        />
        <div class="detail-title-wrap">
          <input
            ref={titleInput}
            id="detail-title"
            class={cx('detail-title-input', done && 'is-done')}
            type="text"
            value={title}
            maxLength={LIMITS.title}
            aria-label="タスク名"
            aria-invalid={titleError ? 'true' : undefined}
            aria-describedby={titleError ? 'detail-title-error' : undefined}
            autofocus
            {...PRIVATE_INPUT}
            onInput={(e) => setTitle(e.currentTarget.value)}
            onBlur={commitTitle}
            onKeyDown={blurOnEnter}
          />
          {titleError && (
            <p id="detail-title-error" class="field-error" role="alert">
              {titleError}
            </p>
          )}
        </div>
        <button type="button" class="icon-btn" aria-label="閉じる（Esc）" title="閉じる（Esc）" onClick={onClose}>
          <Icon name="x" size={20} />
        </button>
      </header>

      <div class="detail-body">
        <div class="detail-main">
          <label class="field-label" for="detail-description">
            詳細
          </label>
          <textarea
            id="detail-description"
            class="input detail-description"
            value={description}
            maxLength={LIMITS.description}
            placeholder="メモ、手順、関連資料の場所など"
            {...PRIVATE_INPUT}
            onInput={onDescriptionInput}
            onBlur={flushDescription}
          />
        </div>

        <div class="detail-props">
          <Segmented
            name="detail-status"
            label="ステータス"
            value={task.status}
            options={STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
            onChange={(status) => save({ status })}
          />
          <Segmented
            name="detail-priority"
            label="優先度"
            value={task.priority}
            options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))}
            onChange={(priority) => save({ priority })}
          />
          <ColorField name="detail-color" onEditLabels={openColorLabels} value={task.color} onChange={(color) => save({ color })} />
          <DateField id="detail-scheduled" label="予定日" value={task.scheduledDate} today={today} onChange={(v) => save({ scheduledDate: v })} />
          <DateField id="detail-due" label="期限" value={task.dueDate} today={today} onChange={(v) => save({ dueDate: v })} />
          {dateWarning && (
            <p class="field-warning">
              <Icon name="alert" size={14} />
              予定日が期限より後になっています
            </p>
          )}
          <div class="field">
            <label class="field-label" for="detail-category">
              カテゴリ
            </label>
            <input
              id="detail-category"
              class="input"
              type="text"
              list="detail-category-options"
              value={category}
              maxLength={LIMITS.category}
              placeholder="例: A社案件"
              {...PRIVATE_INPUT}
              onInput={(e) => setCategory(e.currentTarget.value)}
              onChange={commitCategory}
              onKeyDown={blurOnEnter}
            />
            <datalist id="detail-category-options">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
        </div>
      </div>

      <footer class="detail-footer">
        <button type="button" class="btn btn-danger-ghost btn-sm" onClick={handleDelete}>
          <Icon name="trash" size={16} />
          削除
        </button>
        <span class="detail-meta">
          作成 {formatDateTime(task.createdAt)}
          <span class="dot-sep">・</span>
          更新 {formatDateTime(task.updatedAt)}
        </span>
        <SaveIndicator state={saveState} />
      </footer>
    </div>
  );
}

function SaveIndicator({ state }) {
  const content = {
    idle: <span class="save-state">自動で保存されます</span>,
    saving: <span class="save-state">保存中…</span>,
    saved: (
      <span class="save-state is-saved">
        <Icon name="check" size={14} />
        保存済み
      </span>
    ),
    error: (
      <span class="save-state is-error">
        <Icon name="alert" size={14} />
        保存に失敗しました
      </span>
    ),
  }[state];
  return (
    <span class="save-indicator" aria-live="polite">
      {content}
    </span>
  );
}
