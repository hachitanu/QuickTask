// タスク表示の共通部品: チェックボックス・優先度・日付チップ・タスク行

import { PRIORITY_LABELS, colorLabel } from '../domain/task.js';
import { taskDateBadges } from '../domain/selectors.js';
import { openDetail, toggleComplete } from '../state/actions.js';
import { useAppState } from '../state/store.js';
import { Icon } from './Icon.jsx';
import { beginTaskDrag, endTaskDrag } from './dnd.js';
import { confirmAndDelete, rememberFocus, restoreFocusOnRemoval } from './focus.js';

export const cx = (...names) => names.filter(Boolean).join(' ');

/**
 * 丸いチェックボックス（クリック範囲 32px）。
 * 完了にするとタスクが別の一覧・列へ移ることがあるため、切り替え後は同じタスクのチェックボックスへフォーカスを戻す。
 */
export function Checkbox({ checked, onToggle, label, size = 'md' }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked ? 'true' : 'false'}
      aria-label={label}
      title={label}
      class={cx('checkbox', `checkbox-${size}`)}
      onClick={async (e) => {
        e.stopPropagation();
        const button = e.currentTarget;
        const restore = rememberFocus(button);
        if (await onToggle()) restoreFocusOnRemoval(button, restore);
      }}
    >
      <span class="checkbox-box">
        <Icon name="check" size={size === 'lg' ? 14 : 12} />
      </span>
    </button>
  );
}

/**
 * 優先度の表示。一覧（compact）では既定値の「中」は表示せず、高・低だけを示す（情報量を抑えるため）。
 */
export function PriorityMark({ priority, variant = 'compact' }) {
  const label = `優先度 ${PRIORITY_LABELS[priority]}`;
  if (priority === 'medium' && variant === 'compact') return null;
  return (
    <span class={`chip priority-${priority}`} title={label}>
      <span class="visually-hidden">優先度 </span>
      {PRIORITY_LABELS[priority]}
    </span>
  );
}

export function DateBadges({ task, today }) {
  return taskDateBadges(task, today).map((b) => (
    <span key={b.kind} class={`chip tone-${b.tone}`}>
      {b.tone === 'danger' && <Icon name="alert" size={12} />}
      {b.text}
    </span>
  ));
}

/** Delete キー（修飾キーなし）で削除するか */
export const isDeleteKey = (e) => e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;

/** 色の付いたタスクに付けるクラス（左端の帯・チップの塗り。決定 Q12） */
export const colorClass = (task) => task.color && cx('has-color', `color-${task.color}`);

/** 色の名前（読み上げ・ツールチップ用）。色なしは空文字 */
export function useColorName(task) {
  const labels = useAppState((s) => s.colorLabels);
  return task.color ? colorLabel(task.color, labels) : '';
}

/** 色の見本（凡例など） */
export function ColorDot({ color }) {
  return <span class={cx('color-dot', `color-${color}`)} aria-hidden="true" />;
}

/**
 * 一覧のタスク行。行のクリック・Enter で詳細を開く。Delete で削除（確認あり）。dragSource を指定するとドラッグできる。
 * onMoveKey を指定すると Shift+↑/↓ で並べ替えられる（今日のやる順）。dropMark: 並べ替えの位置表示（'before' | 'after'）
 */
export function TaskRow({ task, today, actions, dragSource, onMoveKey, dropMark }) {
  const done = task.status === 'done';
  const colorName = useColorName(task);
  const drag = dragSource
    ? {
        draggable: true,
        onDragStart: (e) => {
          beginTaskDrag(e, task, dragSource);
          e.currentTarget.classList.add('is-dragging');
        },
        onDragEnd: (e) => {
          endTaskDrag();
          e.currentTarget.classList.remove('is-dragging');
        },
      }
    : {};
  return (
    <li
      class={cx('task-row', done && 'is-done', dragSource && 'is-draggable', colorClass(task), dropMark && `is-drop-${dropMark}`)}
      data-task-id={task.id}
      title={colorName ? `色: ${colorName}` : undefined}
      onKeyDown={(e) => {
        if (isDeleteKey(e)) {
          e.preventDefault();
          confirmAndDelete(task, e.target);
          return;
        }
        if (!onMoveKey || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        if (!e.target.closest('.task-row-main')) return;
        e.preventDefault();
        onMoveKey(task, e.key === 'ArrowUp' ? -1 : 1);
      }}
      {...drag}
    >
      {dragSource && (
        <span class="drag-handle" aria-hidden="true">
          <Icon name="grip" size={14} />
        </span>
      )}
      <Checkbox
        checked={done}
        onToggle={() => toggleComplete(task)}
        label={done ? `「${task.title}」を未完了に戻す` : `「${task.title}」を完了にする`}
      />
      <button
        type="button"
        class="task-row-main"
        aria-keyshortcuts={onMoveKey ? 'Shift+ArrowUp Shift+ArrowDown Delete' : 'Delete'}
        onClick={() => openDetail(task.id)}
      >
        <span class="task-title">{task.title}</span>
        {colorName && <span class="visually-hidden">（色: {colorName}）</span>}
        {!done && (
          <span class="task-meta">
            {task.category && (
              <span class="chip chip-category" title={task.category}>
                {task.category}
              </span>
            )}
            <PriorityMark priority={task.priority} />
            <DateBadges task={task} today={today} />
          </span>
        )}
      </button>
      {actions && <div class="task-row-actions">{actions}</div>}
    </li>
  );
}

/** stacked: タスク名と付加情報を 2 段に分ける（幅の狭いパネル用） */
export function TaskList({ tasks, today, renderActions, dragSource, stacked = false }) {
  return (
    <ul class={cx('task-list', stacked && 'is-stacked')}>
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} today={today} actions={renderActions?.(task)} dragSource={dragSource} />
      ))}
    </ul>
  );
}

export function EmptyState({ icon = 'sun', title, children, compact = false }) {
  return (
    <div class={cx('empty-state', compact && 'is-compact')}>
      <span class="empty-state-icon">
        <Icon name={icon} size={compact ? 20 : 24} />
      </span>
      <p class="empty-state-title">{title}</p>
      {children && <p class="empty-state-text">{children}</p>}
    </div>
  );
}
