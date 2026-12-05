// ③ 今日・今週: 期限超過／今日／今週／日付未設定。週ストリップで日付を選ぶと、その日のタスクだけにする。

import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { useSessionState } from '../../state/sessionState.js';
import { selectPlanner } from '../../domain/views.js';
import {
  MAX_DATE_KEY, MIN_DATE_KEY, addDays, dayOfWeek, formatLongDate, formatShortDate, formatWeekRangeLabel, isValidDateKey, startOfWeek,
  weekDaysToShow, weekdayLabel,
} from '../../domain/dates.js';
import { EmptyState, TaskList, cx } from '../../components/TaskParts.jsx';
import { CollapsibleTaskList, GroupLabel, PanelHeader } from '../../components/Groups.jsx';
import { InlineAdd } from '../../components/InlineAdd.jsx';
import { Icon } from '../../components/Icon.jsx';

const GROUP_LIMIT = 20;
const UNDATED_COLLAPSE_OVER = 10;
const UNDATED_LIMIT = 50;

export function Planner() {
  const tasks = useAppState((s) => s.tasks);
  const today = useAppState((s) => s.today);
  const [stripStart, setStripStart] = useSessionState('planner.stripStart', null);
  const [selected, setSelected] = useSessionState('planner.date', null);
  const [showDone, setShowDone] = useSessionState('planner.showDone', false);
  const currentWeek = startOfWeek(today);
  const start = stripStart ?? currentWeek;
  const data = useMemo(
    () => selectPlanner(tasks, today, { date: selected, showDone, stripStart: start }),
    [tasks, today, selected, showDone, start],
  );

  const pick = (day) => {
    setStripStart(startOfWeek(day));
    setSelected(day);
  };

  return (
    <div class="page planner">
      <header class="page-header">
        <h1 class="page-title">今日・今週</h1>
        <label class="toggle page-header-actions">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.currentTarget.checked)} />
          完了を表示
        </label>
      </header>

      <WeekStrip
        strip={data.strip}
        today={today}
        selected={selected}
        isCurrent={start === currentWeek && !selected}
        onSelect={(day) => setSelected(selected === day ? null : day)}
        onPrev={() => setStripStart(addDays(start, -7))}
        onNext={() => setStripStart(addDays(start, 7))}
        onToday={() => {
          setStripStart(null);
          setSelected(null);
        }}
        onPick={pick}
      />

      <div class="planner-body">
        {data.mode === 'day' ? (
          <DayView data={data} today={today} showDone={showDone} onBack={() => setSelected(null)} />
        ) : (
          <AllView data={data} today={today} />
        )}
      </div>
    </div>
  );
}

function WeekStrip({ strip: week, today, selected, isCurrent, onSelect, onPrev, onNext, onToday, onPick }) {
  // 土日は、タスクがある・今日・選んだ日のときだけ表示する（決定 Q10）
  const strip = weekDaysToShow(week, (day) => day === today || day === selected || week.some((d) => d.date === day && d.count > 0), (d) => d.date);
  const first = strip[0].date;
  const last = strip[strip.length - 1].date;
  return (
    <nav class="week-strip" aria-label="日付の選択">
      <div class="week-strip-top">
        <span class="week-strip-range">{formatWeekRangeLabel(first, last)}</span>
        <div class="week-strip-tools">
          <button type="button" class="btn btn-secondary btn-sm" onClick={onToday} disabled={isCurrent}>
            今日
          </button>
          <label class="date-pick">
            <span>日付を指定</span>
            <input
              type="date"
              class="input input-date"
              value={selected ?? ''}
              min={MIN_DATE_KEY}
              max={MAX_DATE_KEY}
              aria-label="日付を指定"
              onChange={(e) => {
                const value = e.currentTarget.value;
                if (isValidDateKey(value)) onPick(value);
              }}
            />
          </label>
        </div>
      </div>
      <div class="week-strip-row">
        <button type="button" class="icon-btn" aria-label="前の週" title="前の週" onClick={onPrev}>
          <Icon name="chevronLeft" />
        </button>
        <div class="strip-days" style={{ '--days': strip.length }}>
          {strip.map((d) => {
            const dow = dayOfWeek(d.date);
            return (
              <button
                key={d.date}
                type="button"
                class={cx('strip-day', d.date === today && 'is-today', (dow === 0 || dow === 6) && 'is-weekend', d.hasOverdue && 'has-overdue')}
                data-date={d.date}
                aria-pressed={d.date === selected ? 'true' : 'false'}
                aria-label={`${formatLongDate(d.date)}${d.date === today ? '（今日）' : ''} ${d.count}件${d.hasOverdue ? '・期限超過あり' : ''}`}
                onClick={() => onSelect(d.date)}
              >
                <span class="strip-weekday">{weekdayLabel(d.date)}</span>
                <span class="strip-date">{Number(d.date.slice(8))}</span>
                <span class="strip-count">
                  {d.count > 0 && (
                    <>
                      <span class="strip-dot" aria-hidden="true" />
                      {d.count}
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
        <button type="button" class="icon-btn" aria-label="次の週" title="次の週" onClick={onNext}>
          <Icon name="chevronRight" />
        </button>
      </div>
    </nav>
  );
}

/** 見出し横の「この日に追加」。押すと 1 行の入力欄を開く（予定日=その日、ステータス=未着手） */
function DayAdd({ date, today, label }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const refocus = useRef(false);
  // Escape で閉じたら「この日に追加」ボタンへフォーカスを戻す
  useLayoutEffect(() => {
    if (!open && refocus.current) buttonRef.current?.focus();
    refocus.current = false;
  }, [open]);
  if (!open) {
    return (
      <button ref={buttonRef} type="button" class="btn btn-ghost btn-sm is-accent day-add-button" onClick={() => setOpen(true)}>
        <Icon name="plus" size={16} />
        {label}
      </button>
    );
  }
  return (
    <div class="day-add">
      <InlineAdd
        id={`planner-add-${date}`}
        label={`${formatLongDate(date)}にタスクを追加`}
        placeholder={`${date === today ? '今日' : formatShortDate(date, today)}のタスクを入力して Enter（未着手として追加）`}
        makeInput={() => ({ status: 'todo', scheduledDate: date })}
        autoFocus
        onCancel={() => {
          refocus.current = true;
          setOpen(false);
        }}
      />
    </div>
  );
}

function AllView({ data, today }) {
  const remaining = data.overdue.length + data.today.length;
  const tomorrow = addDays(today, 1);
  const isLastDay = data.weekEnd === today;
  return (
    <>
      <section class="panel panel-today" aria-labelledby="planner-today-heading">
        <PanelHeader id="planner-today-heading" title="今日" count={remaining} sub={formatLongDate(today)} />
        <DayAdd key={today} date={today} today={today} label="今日に追加" />
        {remaining === 0 && data.doneToday.length === 0 && (
          <EmptyState icon="sun" title="今日の予定はありません" compact>
            日付未設定のタスクから、今日やるものを決めましょう。
          </EmptyState>
        )}
        {data.overdue.length > 0 && (
          <div class="task-group">
            <GroupLabel tone="danger" count={data.overdue.length}>
              期限超過
            </GroupLabel>
            <CollapsibleTaskList tasks={data.overdue} today={today} limit={GROUP_LIMIT} />
          </div>
        )}
        {data.today.length > 0 && (
          <div class="task-group">
            {data.overdue.length > 0 && <GroupLabel count={data.today.length}>今日</GroupLabel>}
            <CollapsibleTaskList tasks={data.today} today={today} limit={GROUP_LIMIT} />
          </div>
        )}
        {data.doneToday.length > 0 && (
          <div class="task-group is-done-group">
            <GroupLabel tone="success" count={data.doneToday.length}>
              今日完了
            </GroupLabel>
            <CollapsibleTaskList tasks={data.doneToday} today={today} limit={GROUP_LIMIT} />
          </div>
        )}
      </section>

      <section class="panel panel-week" aria-labelledby="planner-week-heading">
        <PanelHeader
          id="planner-week-heading"
          title="今週"
          count={data.weekCount}
          sub={isLastDay ? undefined : `明日〜${formatShortDate(data.weekEnd, today)}`}
        />
        {data.weekCount === 0 ? (
          <EmptyState icon="planner" title={isLastDay ? '今週は今日で終わりです' : '今週の残りの予定はありません'} compact />
        ) : (
          data.weekGroups.map((group) => (
            <div class="task-group" key={group.date} data-date={group.date}>
              <h3 class="group-label day-label">
                {group.date === tomorrow && '明日'}
                <span>{formatLongDate(group.date)}</span>
                <span class="group-count">{group.tasks.length}</span>
              </h3>
              <CollapsibleTaskList tasks={group.tasks} today={today} limit={GROUP_LIMIT} />
            </div>
          ))
        )}
      </section>

      <UndatedPanel tasks={data.undated} today={today} />
    </>
  );
}

function UndatedPanel({ tasks, today }) {
  const [open, setOpen] = useState(tasks.length <= UNDATED_COLLAPSE_OVER);
  return (
    <section class="panel panel-undated" aria-labelledby="planner-undated-heading">
      <PanelHeader id="planner-undated-heading" title="日付未設定" count={tasks.length}>
        {tasks.length > 0 && (
          <button type="button" class="btn btn-ghost btn-sm panel-toggle" aria-expanded={open ? 'true' : 'false'} onClick={() => setOpen(!open)}>
            {open ? '折りたたむ' : '表示する'}
            <Icon name="chevronDown" size={14} class={cx(open && 'is-flipped')} />
          </button>
        )}
      </PanelHeader>
      {tasks.length === 0 ? (
        <p class="panel-footnote">すべてのタスクに日付が設定されています。</p>
      ) : (
        open && <CollapsibleTaskList tasks={tasks} today={today} limit={UNDATED_LIMIT} />
      )}
    </section>
  );
}

function DayView({ data, today, showDone, onBack }) {
  const isToday = data.date === today;
  const count = data.overdue.length + data.open.length;
  return (
    <section class="panel panel-day" aria-labelledby="planner-day-heading">
      <PanelHeader id="planner-day-heading" title={`${formatLongDate(data.date)}${isToday ? '（今日）' : ''} のタスク`} count={count}>
        <button type="button" class="btn btn-ghost btn-sm panel-toggle" onClick={onBack}>
          すべて表示に戻る
        </button>
      </PanelHeader>
      <DayAdd key={data.date} date={data.date} today={today} label="この日に追加" />
      {count === 0 && data.done.length === 0 && (
        <EmptyState icon="planner" title="この日のタスクはありません" compact>
          {showDone ? null : '完了したタスクは「完了を表示」で確認できます。'}
        </EmptyState>
      )}
      {data.overdue.length > 0 && (
        <div class="task-group">
          <GroupLabel tone="danger" count={data.overdue.length}>
            期限超過
          </GroupLabel>
          <CollapsibleTaskList tasks={data.overdue} today={today} limit={GROUP_LIMIT} />
        </div>
      )}
      {data.open.length > 0 && (
        <div class="task-group">
          {data.overdue.length > 0 && <GroupLabel count={data.open.length}>今日</GroupLabel>}
          <CollapsibleTaskList tasks={data.open} today={today} limit={GROUP_LIMIT} />
        </div>
      )}
      {data.done.length > 0 && (
        <div class="task-group is-done-group">
          <GroupLabel tone="success" count={data.done.length}>
            この日に完了
          </GroupLabel>
          <TaskList tasks={data.done} today={today} />
        </div>
      )}
    </section>
  );
}
