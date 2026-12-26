// ② カンバン: Inbox／未着手／進行中／確認待ち／完了 の 5 列。ドラッグ＆ドロップ、Shift+←/→、メニューでステータスを変更する。
// 列内の並びは自動（ドロップした位置ではなく、並び順のルールで決まる）。

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { openDetail, toggleComplete, updateTask } from '../../state/actions.js';
import { confirmAndDelete } from '../../components/focus.js';
import { useSessionState } from '../../state/sessionState.js';
import { DONE_RECENT_DAYS, KANBAN_COLUMNS, adjacentStatus, selectKanban } from '../../domain/views.js';
import { STATUS_LABELS } from '../../domain/task.js';
import { formatShortDate, isoToDateKey } from '../../domain/dates.js';
import { isOverdue } from '../../domain/selectors.js';
import { Checkbox, DateBadges, PriorityMark, cx, isDeleteKey, colorClass, useColorName } from '../../components/TaskParts.jsx';
import { Icon } from '../../components/Icon.jsx';
import { Menu } from '../../components/Menu.jsx';
import { memo } from '../../components/memo.js';
import { beginTaskDrag, draggedTaskId, endTaskDrag, isTaskDrag } from '../../components/dnd.js';

/** 列ごとの初期表示件数（大量データでも描画を軽く保つ）と、「さらに表示」で増やす件数 */
const COLUMN_LIMIT = 50;
const COLUMN_STEP = 100;

const EMPTY_TEXT = {
  inbox: '上の入力欄から追加したタスクがここに入ります',
  todo: 'まだ手を付けていないタスクはありません',
  doing: '進行中のタスクはありません',
  waiting: '確認待ちのタスクはありません',
  done: `直近${DONE_RECENT_DAYS}日に完了したタスクはありません`,
};

export function Kanban() {
  const tasks = useAppState((s) => s.tasks);
  const today = useAppState((s) => s.today);
  const [showAllDone, setShowAllDone] = useSessionState('kanban.showAllDone', false);
  const data = useMemo(() => selectKanban(tasks, today, { showAllDone }), [tasks, today, showAllDone]);
  const [limits, setLimits] = useState({});
  const [dropTarget, setDropTarget] = useState(null);
  const [dragging, setDragging] = useState(null);
  const [flashId, setFlashId] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const focusAfterMove = useRef(null);
  const flashTimer = useRef(null);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const limitOf = (status) => limits[status] ?? COLUMN_LIMIT;

  // 移動したカードにフォーカスを戻す（列が変わると要素が作り直されるため）
  useLayoutEffect(() => {
    const id = focusAfterMove.current;
    if (!id) return;
    const el = document.querySelector(`[data-card-id="${CSS.escape(id)}"] .kanban-card-main`);
    if (el) {
      el.focus();
      focusAfterMove.current = null;
      return;
    }
    // 表示件数の外に入った場合は、そこまで表示を広げる
    for (const status of KANBAN_COLUMNS) {
      const index = data.columns[status].findIndex((t) => t.id === id);
      if (index >= limitOf(status)) setLimits((l) => ({ ...l, [status]: index + 1 }));
    }
  });

  const moveTaskNow = async (task, status, { focus = false } = {}) => {
    if (!status || task.status === status) return;
    const result = await updateTask(task.id, { status });
    if (!result) return;
    clearTimeout(flashTimer.current);
    setFlashId(task.id);
    flashTimer.current = setTimeout(() => setFlashId(null), 700);
    setAnnouncement(`「${task.title}」を${STATUS_LABELS[status]}に移動しました`);
    if (focus) focusAfterMove.current = task.id;
  };

  // カードに渡す関数は毎回同じものにする（変わっていないカードの再描画を省くため）
  const moveRef = useRef(moveTaskNow);
  moveRef.current = moveTaskNow;
  const moveTask = useCallback((...args) => moveRef.current(...args), []);
  const onDragChange = useCallback((id) => {
    setDragging(id);
    if (!id) setDropTarget(null);
  }, []);

  const drop = (e, status) => {
    e.preventDefault();
    setDropTarget(null);
    const id = draggedTaskId(e);
    const task = tasks.find((t) => t.id === id);
    if (task) moveTask(task, status);
  };

  const draggingTask = dragging ? tasks.find((t) => t.id === dragging) : null;

  return (
    <div class="page kanban-page">
      <header class="page-header">
        <h1 class="page-title">カンバン</h1>
        <p class="page-summary">
          ドラッグ、または <kbd>Shift</kbd>+<kbd>←</kbd> <kbd>→</kbd> でステータスを変更できます
        </p>
      </header>
      <p class="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      <div class="kanban">
        {KANBAN_COLUMNS.map((status) => {
          const list = data.columns[status];
          const limit = limitOf(status);
          const visible = list.length > limit ? list.slice(0, limit) : list;
          const isTarget = dropTarget === status && draggingTask && draggingTask.status !== status;
          return (
            <section
              key={status}
              class={cx('kanban-column', `status-${status}`, isTarget && 'is-drop-target')}
              data-status={status}
              aria-labelledby={`kanban-${status}-title`}
              onDragOver={(e) => {
                if (!isTaskDrag(e)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropTarget !== status) setDropTarget(status);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget) && dropTarget === status) setDropTarget(null);
              }}
              onDrop={(e) => drop(e, status)}
            >
              <header class="kanban-column-header">
                <span class="status-dot" aria-hidden="true" />
                <h2 id={`kanban-${status}-title`} class="kanban-column-title">
                  {STATUS_LABELS[status]}
                </h2>
                <span class="panel-count" aria-label={`${data.counts[status]}件`}>
                  {data.counts[status]}
                </span>
              </header>

              {/* ドラッグ中は要素を差し替えない（カーソルの下の要素が消えるとドロップが届かない）。
                  「ここに移動」は列のクラスで重ねて表示する */}
              {list.length === 0 ? (
                <p class="kanban-empty">{EMPTY_TEXT[status]}</p>
              ) : (
                <ul class="kanban-list">
                  {visible.map((task) => (
                    <KanbanCard
                      key={task.id}
                      task={task}
                      today={today}
                      flashing={flashId === task.id}
                      dragging={dragging === task.id}
                      onMove={moveTask}
                      onDragChange={onDragChange}
                    />
                  ))}
                </ul>
              )}

              {list.length > limit && (
                <button
                  type="button"
                  class="btn btn-ghost btn-sm show-more"
                  onClick={() => setLimits((l) => ({ ...l, [status]: limit + COLUMN_STEP }))}
                >
                  さらに表示（残り {list.length - limit} 件）
                  <Icon name="chevronDown" size={14} />
                </button>
              )}

              {status === 'done' && data.olderDone > 0 && (
                <button type="button" class="btn btn-ghost btn-sm show-more kanban-older" onClick={() => setShowAllDone(!showAllDone)}>
                  {showAllDone ? `直近${DONE_RECENT_DAYS}日の完了だけ表示` : `${DONE_RECENT_DAYS}日より前の完了 ${data.olderDone} 件を表示`}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

const KanbanCard = memo(function KanbanCard({ task, today, flashing, dragging, onMove, onDragChange }) {
  const done = task.status === 'done';
  const overdue = isOverdue(task, today);
  const colorName = useColorName(task);

  const menuItems = () => [
    { label: '詳細を開く', icon: 'edit', onSelect: () => openDetail(task.id) },
    { separator: true },
    ...KANBAN_COLUMNS.map((status) => ({
      label: `${STATUS_LABELS[status]}へ移動`,
      checked: task.status === status,
      disabled: task.status === status,
      onSelect: () => onMove(task, status, { focus: true }),
    })),
    { separator: true },
    {
      label: '削除…',
      icon: 'trash',
      danger: true,
      onSelect: () => confirmAndDelete(task),
    },
  ];

  return (
    <li
      class={cx('kanban-card', overdue && 'is-overdue', done && 'is-done', dragging && 'is-dragging', flashing && 'is-flash', colorClass(task))}
      data-card-id={task.id}
      title={colorName ? `色: ${colorName}` : undefined}
      draggable="true"
      onDragStart={(e) => {
        beginTaskDrag(e, task, 'kanban');
        onDragChange(task.id);
      }}
      onDragEnd={() => {
        endTaskDrag();
        onDragChange(null);
      }}
      onKeyDown={(e) => {
        if (e.target.closest('.menu')) return; // メニューの中のキー操作はメニューが扱う
        if (isDeleteKey(e)) {
          e.preventDefault();
          confirmAndDelete(task, e.target);
          return;
        }
        if (!e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        onMove(task, adjacentStatus(task.status, e.key === 'ArrowLeft' ? -1 : 1), { focus: true });
      }}
    >
      <Checkbox
        checked={done}
        onToggle={() => toggleComplete(task)}
        label={done ? `「${task.title}」を未完了に戻す` : `「${task.title}」を完了にする`}
      />
      <button type="button" class="kanban-card-main" aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight Delete" onClick={() => openDetail(task.id)}>
        <span class="kanban-card-title">{task.title}</span>
        {colorName && <span class="visually-hidden">（色: {colorName}）</span>}
        <CardMeta task={task} today={today} done={done} />
      </button>
      <Menu label={`「${task.title}」の操作`} items={menuItems} />
    </li>
  );
});

function CardMeta({ task, today, done }) {
  if (done) {
    return (
      <span class="kanban-card-meta">
        <span class="chip tone-success">{formatShortDate(isoToDateKey(task.completedAt), today)} 完了</span>
      </span>
    );
  }
  const hasMeta = task.priority !== 'medium' || task.scheduledDate || task.dueDate || task.category;
  if (!hasMeta) return null;
  return (
    <span class="kanban-card-meta">
      <PriorityMark priority={task.priority} />
      <DateBadges task={task} today={today} />
      {task.category && (
        <span class="chip chip-category" title={task.category}>
          {task.category}
        </span>
      )}
    </span>
  );
}
