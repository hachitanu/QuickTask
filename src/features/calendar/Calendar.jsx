// ④ カレンダー: 月表示／週表示。予定日（なければ期限日）にタスクを表示し、ドラッグで日付を変更する。
// 右のパネルに選択した日のタスクと「日付未設定」を表示し、日付未設定のタスクもカレンダーへドラッグできる。

import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { openColorLabels, openDetail, showToast, updateTask } from '../../state/actions.js';
import { useSessionState } from '../../state/sessionState.js';
import { calendarDate, calendarMove, calendarMoveMessage, isDuePlacement, selectCalendar, tasksOnCalendarDate } from '../../domain/views.js';
import { isOverdue } from '../../domain/selectors.js';
import { PRIORITY_LABELS, TASK_COLORS, colorLabel } from '../../domain/task.js';
import {
  addDays, addMonths, dayOfWeek, eachDay, endOfWeek, formatLongDate, formatMonthLabel, formatWeekRangeLabel, isWeekend, monthGridRange,
  startOfMonth, startOfWeek, weekDaysToShow, weekdayLabel,
} from '../../domain/dates.js';
import { ColorDot, TaskList, colorClass, cx } from '../../components/TaskParts.jsx';
import { CollapsibleTaskList, PanelHeader } from '../../components/Groups.jsx';
import { InlineAdd } from '../../components/InlineAdd.jsx';
import { Icon } from '../../components/Icon.jsx';
import { beginTaskDrag, draggedTaskId, endTaskDrag, isTaskDrag } from '../../components/dnd.js';
import { memo } from '../../components/memo.js';

const MONTH_CHIP_LIMIT = 3;
const UNDATED_LIMIT = 30;
const WEEKDAY_HEADERS = ['月', '火', '水', '木', '金', '土', '日'];

export function Calendar() {
  const tasks = useAppState((s) => s.tasks);
  const today = useAppState((s) => s.today);
  const colorLabels = useAppState((s) => s.colorLabels);
  const [view, setView] = useSessionState('calendar.view', 'month');
  const [anchor, setAnchor] = useSessionState('calendar.anchor', null); // 表示中の月・週に含まれる日（null = 今日）
  const [selected, setSelected] = useSessionState('calendar.selected', null); // 選択中の日（null = 今日）
  const [focusDate, setFocusDate] = useState(null);
  const [dropDate, setDropDate] = useState(null);
  const pendingFocus = useRef(false);
  const addInputRef = useRef(null);

  const base = anchor ?? today;
  const sel = selected ?? today;
  const range = view === 'month' ? monthGridRange(base) : { start: startOfWeek(base), end: endOfWeek(base) };
  const days = useMemo(() => eachDay(range.start, range.end), [range.start, range.end]);
  const data = useMemo(() => selectCalendar(tasks, today, range.start, range.end), [tasks, today, range.start, range.end]);
  const dayTasks = useMemo(() => tasksOnCalendarDate(tasks, today, sel), [tasks, today, sel]);

  const inRange = (day) => day >= range.start && day <= range.end;
  // 週表示では、土日はタスクがある・今日・選択中の日のときだけ出す（決定 Q10。月表示は 7 列のまま）
  const keepWeekend = (day) =>
    day === today || day === sel || (inRange(day) ? data.byDate.has(day) : tasks.some((t) => calendarDate(t) === day));
  const shows = (day) => view === 'month' || !isWeekend(day) || keepWeekend(day);
  const shownDays = view === 'month' ? days : weekDaysToShow(days, keepWeekend);
  // 矢印キーで移動する起点（Tab で入ったときにフォーカスされるセル。表示していない土日は除く）
  const tabStop =
    [focusDate, sel, today].find((d) => d && inRange(d) && shows(d) && (view === 'week' || d.slice(0, 7) === base.slice(0, 7))) ??
    (view === 'month' ? startOfMonth(base) : shownDays[0]);
  /** 出していない土日に当たったら、dir の向きに表示している日まで進める */
  const nearestShown = (day, dir) => {
    let d = day;
    for (let i = 0; i < 2 && !shows(d); i++) d = addDays(d, dir);
    return d;
  };

  useLayoutEffect(() => {
    if (!pendingFocus.current || !focusDate) return;
    pendingFocus.current = false;
    document.querySelector(`.calendar-cell[data-date="${focusDate}"]`)?.focus();
  });

  const move = (direction) => {
    setFocusDate(null);
    setAnchor(view === 'month' ? addMonths(startOfMonth(base), direction) : addDays(base, 7 * direction));
  };

  const switchView = (next) => {
    if (next === view) return;
    setView(next);
    setAnchor(next === 'week' && inRange(sel) ? sel : view === 'week' ? range.start : anchor);
    setFocusDate(null);
  };

  const focusCell = (day) => {
    setFocusDate(day);
    if (!inRange(day) || (view === 'month' && day.slice(0, 7) !== base.slice(0, 7))) {
      // 表示する月・週を移してから、描画後にフォーカスする
      setAnchor(day);
      pendingFocus.current = true;
    } else {
      document.querySelector(`.calendar-cell[data-date="${day}"]`)?.focus();
    }
  };

  const onCellKeyDown = (e, day) => {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in steps) {
      e.preventDefault();
      const step = steps[e.key];
      focusCell(nearestShown(addDays(day, step), Math.abs(step) === 1 ? step : -1));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      focusCell(e.key === 'Home' ? startOfWeek(day) : nearestShown(endOfWeek(day), -1));
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      focusCell(nearestShown(addMonths(day, e.key === 'PageUp' ? -1 : 1), -1));
    } else if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault();
      setSelected(day);
    }
  };

  const drop = async (e, day) => {
    e.preventDefault();
    setDropDate(null);
    const task = tasks.find((t) => t.id === draggedTaskId(e));
    if (!task) return;
    const change = calendarMove(task, day);
    if (!change) return;
    const result = await updateTask(task.id, change.patch);
    if (!result) return;
    const { message, warning } = calendarMoveMessage(task, change, today);
    showToast({ kind: 'success', message, detail: warning ? `「${task.title}」 ${warning}` : `「${task.title}」`, key: 'calendar-move' });
  };

  const cellProps = (day) => ({
    'data-date': day,
    role: 'gridcell',
    tabIndex: day === tabStop ? 0 : -1,
    'aria-selected': day === sel ? 'true' : 'false',
    onClick: () => {
      setSelected(day);
      setFocusDate(day);
    },
    onDblClick: (e) => {
      if (e.target.closest('.calendar-chip')) return;
      setSelected(day);
      requestAnimationFrame(() => addInputRef.current?.focus());
    },
    onKeyDown: (e) => onCellKeyDown(e, day),
    onDragOver: (e) => {
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropDate !== day) setDropDate(day);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget) && dropDate === day) setDropDate(null);
    },
    onDrop: (e) => drop(e, day),
  });

  const title = view === 'month' ? formatMonthLabel(base) : formatWeekRangeLabel(shownDays[0], shownDays[shownDays.length - 1]);
  const weeks = [];
  if (view === 'week') weeks.push(shownDays);
  else for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const headers = view === 'week' ? shownDays.map(weekdayLabel) : WEEKDAY_HEADERS;

  return (
    <div class="page calendar">
      <header class="page-header calendar-header">
        <h1 class="page-title">カレンダー</h1>
        <div class="calendar-nav">
          <button type="button" class="icon-btn" aria-label={view === 'month' ? '前の月' : '前の週'} title={view === 'month' ? '前の月' : '前の週'} onClick={() => move(-1)}>
            <Icon name="chevronLeft" />
          </button>
          <h2 class="calendar-title" aria-live="polite">
            {title}
          </h2>
          <button type="button" class="icon-btn" aria-label={view === 'month' ? '次の月' : '次の週'} title={view === 'month' ? '次の月' : '次の週'} onClick={() => move(1)}>
            <Icon name="chevronRight" />
          </button>
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            onClick={() => {
              setAnchor(null);
              setSelected(null);
              setFocusDate(null);
            }}
          >
            今日
          </button>
        </div>
        <div class="segmented calendar-view-toggle" role="radiogroup" aria-label="表示の切り替え">
          {[
            ['month', '月'],
            ['week', '週'],
          ].map(([value, label]) => (
            <label key={value} class={`segment segment-${value}`}>
              <input type="radio" name="calendar-view" value={value} checked={view === value} onChange={() => switchView(value)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </header>

      <ColorLegend byDate={data.byDate} labels={colorLabels} />

      <div class="calendar-layout">
        <div class={cx('calendar-grid', view === 'week' && 'is-week')} role="grid" aria-label={title} style={{ '--days': weeks[0].length }}>
          <div class="calendar-row calendar-weekdays" role="row">
            {headers.map((label) => (
              <div key={label} role="columnheader" class={cx('calendar-weekday', (label === '土' || label === '日') && 'is-weekend')}>
                {label}
              </div>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week[0]} class="calendar-row" role="row">
              {week.map((day) => {
                const list = data.byDate.get(day) ?? [];
                const limit = view === 'month' ? MONTH_CHIP_LIMIT : Infinity;
                const dow = dayOfWeek(day);
                const outside = view === 'month' && day.slice(0, 7) !== base.slice(0, 7);
                const [, m, d] = day.split('-').map(Number);
                return (
                  <div
                    key={day}
                    class={cx(
                      'calendar-cell',
                      outside && 'is-outside',
                      (dow === 0 || dow === 6) && 'is-weekend',
                      day === today && 'is-today',
                      day === sel && 'is-selected',
                      dropDate === day && 'is-drop-target',
                    )}
                    aria-label={`${formatLongDate(day)}${day === today ? '（今日）' : ''} ${list.length}件`}
                    {...cellProps(day)}
                  >
                    <span class="calendar-daynum">{d === 1 || view === 'week' || outside ? `${m}/${d}` : d}</span>
                    {list.length > 0 && (
                      <ul class="calendar-chips">
                        {list.slice(0, limit).map((task) => (
                          <CalendarChip key={task.id} task={task} today={today} colorName={task.color ? colorLabel(task.color, colorLabels) : ''} />
                        ))}
                      </ul>
                    )}
                    {list.length > limit && (
                      <button type="button" class="calendar-more" tabIndex={-1} onClick={() => setSelected(day)}>
                        +{list.length - limit}件
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <aside class="calendar-side" aria-label="選択した日のタスク">
          <section class="panel calendar-day-panel" aria-labelledby="calendar-day-heading">
            <PanelHeader id="calendar-day-heading" title={`${formatLongDate(sel)}${sel === today ? '（今日）' : ''}`} count={dayTasks.length} />
            <InlineAdd
              id="calendar-add"
              inputRef={addInputRef}
              label={`${formatLongDate(sel)}にタスクを追加`}
              placeholder="この日に追加（Enter）"
              makeInput={() => ({ status: 'todo', scheduledDate: sel })}
            />
            {dayTasks.length === 0 ? (
              <p class="panel-footnote">この日のタスクはありません</p>
            ) : (
              <TaskList tasks={dayTasks} today={today} dragSource="calendar-day" stacked />
            )}
          </section>
          <section class="panel calendar-undated" aria-labelledby="calendar-undated-heading">
            <PanelHeader id="calendar-undated-heading" title="日付未設定" count={data.undated.length} />
            {data.undated.length === 0 ? (
              <p class="panel-footnote">すべてのタスクに日付が設定されています。</p>
            ) : (
              <>
                <p class="panel-footnote calendar-drag-hint">カレンダーの日付へドラッグすると予定日を設定できます（Inbox のタスクは未着手になります）</p>
                <CollapsibleTaskList tasks={data.undated} today={today} limit={UNDATED_LIMIT} dragSource="calendar-undated" stacked />
              </>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

/** 表示中の範囲で使われている色と、その名前（決定 Q12）。色の付いたタスクがなければ出さない */
function ColorLegend({ byDate, labels }) {
  const used = new Set();
  for (const list of byDate.values()) for (const task of list) if (task.color) used.add(task.color);
  if (used.size === 0) return null;
  return (
    <div class="calendar-legend" role="group" aria-label="色の凡例">
      <span class="calendar-legend-title">色</span>
      {TASK_COLORS.filter((c) => used.has(c)).map((c) => (
        <span key={c} class="calendar-legend-item" data-color={c} title={colorLabel(c, labels)}>
          <ColorDot color={c} />
          {colorLabel(c, labels)}
        </span>
      ))}
      <button type="button" class="btn btn-ghost btn-xs calendar-legend-edit" onClick={openColorLabels}>
        <Icon name="edit" size={14} />
        色の名前を設定
      </button>
    </div>
  );
}

const CalendarChip = memo(function CalendarChip({ task, today, colorName }) {
  const done = task.status === 'done';
  const overdue = isOverdue(task, today);
  const dueOnly = isDuePlacement(task);
  const description = [
    task.title,
    colorName ? `色: ${colorName}` : null,
    dueOnly ? '期限' : null,
    task.priority !== 'medium' ? `優先度 ${PRIORITY_LABELS[task.priority]}` : null,
    overdue ? '期限超過' : null,
    done ? '完了' : null,
  ]
    .filter(Boolean)
    .join('・');
  return (
    <li
      class={cx('calendar-chip', `priority-${task.priority}`, done && 'is-done', overdue && 'is-overdue', colorClass(task))}
      data-task-id={task.id}
      draggable="true"
      onDragStart={(e) => {
        e.stopPropagation();
        beginTaskDrag(e, task, 'calendar');
        e.currentTarget.classList.add('is-dragging');
      }}
      onDragEnd={(e) => {
        endTaskDrag();
        e.currentTarget.classList.remove('is-dragging');
      }}
    >
      <button type="button" class="calendar-chip-main" tabIndex={-1} title={description} aria-label={description} onClick={() => openDetail(task.id)}>
        <span class="chip-mark" aria-hidden="true">
          {/* 色だけに頼らず形でも区別する: 完了 ✓／期限超過 ⚠／期限のみ 旗／優先度 高 ● 低 ○ */}
          {done ? <Icon name="check" size={12} /> : overdue ? <Icon name="alert" size={12} /> : dueOnly ? <Icon name="flag" size={12} /> : <span class="priority-dot" />}
        </span>
        <span class="calendar-chip-title">{task.title}</span>
      </button>
    </li>
  );
});
