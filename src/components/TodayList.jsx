// 今日のタスク（期限超過＋今日）の一覧。ドラッグか Shift+↑/↓ で「やる順」に並べ替えられる（2026-12-05 追加、決定 Q13）。
//
// - 並べ替えていない日は、これまでどおり「期限超過」「今日」に分けて自動の並び（期限超過 → 優先度 → 基準日 → 作成日時）で表示する
// - 並べ替えると、両方をまとめた 1 つの「やる順」の一覧になる。期限超過のタスクは赤い「〜日超過」の表示で分かる
// - 並べた順番はその日だけ有効。翌日は自動の並びに戻る。並べたあとで今日に入ったタスクは末尾に加わる
// - ダッシュボードの「今日のタスク」と、今日・今週の「今日」で共通（どちらで並べても同じ順番になる）

import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../state/store.js';
import { resetTodayOrder, saveTodayOrder } from '../state/actions.js';
import { applyTodayOrder, moveInOrder } from '../domain/selectors.js';
import { GroupLabel } from './Groups.jsx';
import { Icon } from './Icon.jsx';
import { TaskRow, cx } from './TaskParts.jsx';
import { draggedSource, draggedTaskId, isTaskDrag } from './dnd.js';

const DRAG_SOURCE = 'today';

/**
 * @param {{overdue: object[], todayTasks: object[], today: string, limit: number, todayLabel?: string}} props
 *   overdue・todayTasks は自動の並び順のもの。todayLabel: 期限超過があるときの「今日」の見出し
 */
export function TodayTaskList({ overdue, todayTasks, today, limit, todayLabel = '今日' }) {
  const order = useAppState((s) => s.todayOrder);
  const auto = useMemo(() => [...overdue, ...todayTasks], [overdue, todayTasks]);
  const manual = useMemo(() => applyTodayOrder(auto, order, today), [auto, order, today]);
  const list = manual ?? auto;
  const ids = list.map((t) => t.id);
  const overdueIds = useMemo(() => new Set(overdue.map((t) => t.id)), [overdue]);

  const [expanded, setExpanded] = useState({});
  const [dropMark, setDropMark] = useState(null); // { id, pos: 'before' | 'after' }
  const [announcement, setAnnouncement] = useState('');
  const rootRef = useRef(null);
  const focusAfterMove = useRef(null);
  // 保存中の並び。Shift+↑ を続けて押したとき、保存が終わる前の 2 回目も 1 回目の結果から数える（押した回数だけ動かす）
  const pending = useRef(null);

  // 並べ替えたタスクにフォーカスを戻す（一覧の形が変わると行が作り直されるため）
  useLayoutEffect(() => {
    const id = focusAfterMove.current;
    if (!id || !rootRef.current) return;
    const el = rootRef.current.querySelector(`[data-task-id="${CSS.escape(id)}"] .task-row-main`);
    if (el) {
      focusAfterMove.current = null;
      el.focus();
    }
  });

  /**
   * id を移して保存する。toIndex(今の並び) で移したあとの位置を決める。
   * 保存は届いた順に確定する（同じストアへの書き込みは IndexedDB が順に処理する）
   */
  const moveTo = async (id, toIndex, { focus = false } = {}) => {
    const base = pending.current ?? ids;
    const next = moveInOrder(base, id, toIndex(base));
    if (!next) return;
    pending.current = next;
    const task = list.find((t) => t.id === id);
    const position = next.indexOf(id);
    // 移した先が「さらに表示」で隠れる位置なら、一覧を広げる
    if (position >= limit) setExpanded((e) => ({ ...e, order: true }));
    if (focus) focusAfterMove.current = id; // 保存後の再描画より前に覚えておく
    const saved = await saveTodayOrder(next);
    if (pending.current === next || !saved) pending.current = null;
    if (!saved) {
      focusAfterMove.current = null;
      return;
    }
    setAnnouncement(`「${task.title}」を ${position + 1} 番目に移動しました（全 ${next.length} 件）`);
  };

  const onMoveKey = (task, delta) => moveTo(task.id, (base) => base.indexOf(task.id) + delta, { focus: true });

  // --- ドラッグで並べ替える（受け入れるのはこの一覧のタスクだけ） ---
  const acceptsDrag = (e) => isTaskDrag(e) && draggedSource() === DRAG_SOURCE && ids.includes(draggedTaskId(e));
  const markFromEvent = (e) => {
    const row = e.target.closest?.('[data-task-id]');
    if (row && ids.includes(row.dataset.taskId)) {
      const rect = row.getBoundingClientRect();
      return { id: row.dataset.taskId, pos: e.clientY < rect.top + rect.height / 2 ? 'before' : 'after' };
    }
    // 行と行のすき間・一覧の下の余白: 最後の行の後ろ
    return ids.length ? { id: ids[ids.length - 1], pos: 'after' } : null;
  };
  const dropHandlers = {
    onDragOver: (e) => {
      if (!acceptsDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const mark = markFromEvent(e);
      if (mark && (mark.id !== dropMark?.id || mark.pos !== dropMark?.pos)) setDropMark(mark);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setDropMark(null);
    },
    onDrop: (e) => {
      if (!acceptsDrag(e)) return;
      e.preventDefault();
      const mark = markFromEvent(e);
      setDropMark(null);
      const id = draggedTaskId(e);
      if (!mark || mark.id === id) return;
      moveTo(id, (base) => base.filter((x) => x !== id).indexOf(mark.id) + (mark.pos === 'after' ? 1 : 0));
    },
  };

  const rows = (tasks) =>
    tasks.map((task) => (
      <TaskRow
        key={task.id}
        task={task}
        today={today}
        dragSource={DRAG_SOURCE}
        onMoveKey={onMoveKey}
        dropMark={dropMark?.id === task.id ? dropMark.pos : null}
      />
    ));

  /** 件数が多いときは先頭だけ表示し、「さらに N 件を表示」で広げる */
  const collapsible = (key, tasks) => {
    const open = expanded[key] || tasks.length <= limit;
    return (
      <>
        <ul class="task-list is-reorderable" {...dropHandlers}>
          {rows(open ? tasks : tasks.slice(0, limit))}
        </ul>
        {tasks.length > limit && (
          <button
            type="button"
            class="btn btn-ghost btn-sm show-more"
            aria-expanded={!!expanded[key]}
            onClick={() => setExpanded((e) => ({ ...e, [key]: !e[key] }))}
          >
            {expanded[key] ? '折りたたむ' : `さらに ${tasks.length - limit} 件を表示`}
            <Icon name="chevronDown" size={14} class={cx(expanded[key] && 'is-flipped')} />
          </button>
        )}
      </>
    );
  };

  return (
    <div class="today-list" ref={rootRef} onDragEnd={() => setDropMark(null)}>
      <p class="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      {manual ? (
        <div class="task-group today-order">
          <h3 class="group-label today-order-label">
            やる順
            <span class="group-count">{list.length}</span>
            <button
              type="button"
              class="btn btn-ghost btn-xs today-order-reset"
              onClick={async () => {
                if (await resetTodayOrder()) setAnnouncement('自動の並びに戻しました');
              }}
            >
              自動の並びに戻す
            </button>
          </h3>
          {collapsible('order', list)}
        </div>
      ) : (
        <>
          {overdue.length > 0 && (
            <div class="task-group">
              <GroupLabel tone="danger" count={overdue.length}>
                期限超過
              </GroupLabel>
              {collapsible('overdue', list.filter((t) => overdueIds.has(t.id)))}
            </div>
          )}
          {todayTasks.length > 0 && (
            <div class="task-group">
              {overdue.length > 0 && <GroupLabel count={todayTasks.length}>{todayLabel}</GroupLabel>}
              {collapsible('today', list.filter((t) => !overdueIds.has(t.id)))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
