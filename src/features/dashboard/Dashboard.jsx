// ① ダッシュボード: 「今日やること」を最初に見せる。集計は右側に控えめに。

import { useMemo, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { moveToTodo, planForToday } from '../../state/actions.js';
import { selectDashboard } from '../../domain/selectors.js';
import { addDays, formatLongDate, formatShortDate } from '../../domain/dates.js';
import { EmptyState, TaskList, cx } from '../../components/TaskParts.jsx';
import { CollapsibleTaskList, GroupLabel, PanelHeader } from '../../components/Groups.jsx';
import { Icon } from '../../components/Icon.jsx';

const WEEK_VISIBLE_LIMIT = 8;
const TODAY_VISIBLE_LIMIT = 20;
const DONE_TODAY_VISIBLE_LIMIT = 5;
const INBOX_VISIBLE_LIMIT = 5;

export function Dashboard() {
  const tasks = useAppState((s) => s.tasks);
  const today = useAppState((s) => s.today);
  const data = useMemo(() => selectDashboard(tasks, today), [tasks, today]);
  const todayCount = data.today.length;
  const overdueCount = data.overdue.length;

  return (
    <div class="page dashboard">
      <header class="page-header">
        <h1 class="page-title">{formatLongDate(today)}</h1>
        <p class="page-summary">
          {todayCount + overdueCount === 0 ? (
            '今日の予定はありません'
          ) : (
            <>
              今日のタスク <strong>{todayCount}</strong>件
              {overdueCount > 0 && (
                <>
                  <span class="dot-sep">・</span>
                  <span class="text-danger">
                    期限超過 <strong>{overdueCount}</strong>件
                  </span>
                </>
              )}
            </>
          )}
        </p>
      </header>

      <div class="dashboard-grid">
        <div class="dashboard-main">
          <TodayPanel data={data} today={today} />
          <WeekPanel data={data} today={today} />
        </div>
        <aside class="dashboard-side" aria-label="進捗と Inbox">
          <ProgressPanel data={data} />
          <InboxPanel data={data} today={today} />
        </aside>
      </div>
    </div>
  );
}

function TodayPanel({ data, today }) {
  const remaining = data.overdue.length + data.today.length;
  return (
    <section class="panel panel-today" aria-labelledby="today-heading">
      <PanelHeader id="today-heading" title="今日のタスク" count={remaining} />
      {remaining === 0 ? (
        data.doneToday.length > 0 ? (
          <EmptyState icon="check" title="今日の予定はすべて完了しました" compact>
            おつかれさまでした。
          </EmptyState>
        ) : (
          <EmptyState icon="sun" title="今日の予定はありません" compact>
            Inbox の「今日やる」や、タスク詳細の予定日で今日の作業を決めましょう。
          </EmptyState>
        )
      ) : (
        <>
          {data.overdue.length > 0 && (
            <div class="task-group">
              <GroupLabel tone="danger" count={data.overdue.length}>期限超過</GroupLabel>
              <CollapsibleTaskList tasks={data.overdue} today={today} limit={TODAY_VISIBLE_LIMIT} />
            </div>
          )}
          {data.today.length > 0 && (
            <div class="task-group">
              {data.overdue.length > 0 && <GroupLabel count={data.today.length}>今日</GroupLabel>}
              <CollapsibleTaskList tasks={data.today} today={today} limit={TODAY_VISIBLE_LIMIT} />
            </div>
          )}
        </>
      )}
      {data.doneToday.length > 0 && (
        <div class="task-group is-done-group">
          <GroupLabel tone="success" count={data.doneToday.length}>今日完了</GroupLabel>
          <CollapsibleTaskList tasks={data.doneToday} today={today} limit={DONE_TODAY_VISIBLE_LIMIT} />
        </div>
      )}
    </section>
  );
}

function WeekPanel({ data, today }) {
  const [expanded, setExpanded] = useState(false);
  const tomorrow = addDays(today, 1);
  const isLastDay = data.weekEnd === today;

  let budget = expanded ? Infinity : WEEK_VISIBLE_LIMIT;
  const visibleGroups = [];
  for (const group of data.weekGroups) {
    if (budget <= 0) break;
    visibleGroups.push({ ...group, tasks: group.tasks.slice(0, budget) });
    budget -= group.tasks.length;
  }
  const hiddenCount = data.weekCount - visibleGroups.reduce((n, g) => n + g.tasks.length, 0);

  return (
    <section class="panel panel-week" aria-labelledby="week-heading">
      <PanelHeader
        id="week-heading"
        title="今週のタスク"
        count={data.weekCount}
        sub={isLastDay ? undefined : `明日〜${formatShortDate(data.weekEnd, today)}`}
      />
      {data.weekCount === 0 ? (
        <EmptyState icon="planner" title={isLastDay ? '今週は今日で終わりです' : '今週の残りの予定はありません'} compact />
      ) : (
        <>
          {visibleGroups.map((group) => (
            <div class="task-group" key={group.date}>
              <h3 class="group-label day-label">
                {group.date === tomorrow ? '明日' : ''}
                <span class={cx(group.date === tomorrow && 'text-subtle')}>{formatLongDate(group.date)}</span>
                <span class="group-count">{data.weekGroups.find((g) => g.date === group.date).tasks.length}</span>
              </h3>
              <TaskList tasks={group.tasks} today={today} />
            </div>
          ))}
          {(hiddenCount > 0 || expanded) && data.weekCount > WEEK_VISIBLE_LIMIT && (
            <button type="button" class="btn btn-ghost btn-sm show-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '折りたたむ' : `さらに ${hiddenCount} 件を表示`}
              <Icon name="chevronDown" size={14} class={cx(expanded && 'is-flipped')} />
            </button>
          )}
        </>
      )}
    </section>
  );
}

function ProgressRing({ percent }) {
  const r = 32;
  const c = 2 * Math.PI * r;
  const value = percent ?? 0;
  return (
    <div class={cx('progress-ring', value === 100 && 'is-complete')}>
      <svg width="84" height="84" viewBox="0 0 84 84" aria-hidden="true" focusable="false">
        <circle class="progress-ring-track" cx="42" cy="42" r={r} />
        <circle
          class="progress-ring-value"
          cx="42"
          cy="42"
          r={r}
          stroke-dasharray={c}
          stroke-dashoffset={c * (1 - value / 100)}
          transform="rotate(-90 42 42)"
        />
      </svg>
      <span class="progress-ring-label">{percent === null ? '—' : `${percent}%`}</span>
    </div>
  );
}

function ProgressPanel({ data }) {
  const { today, week } = data.progress;
  const { counts } = data;
  return (
    <section class="panel panel-progress" aria-labelledby="progress-heading">
      <PanelHeader id="progress-heading" title="進捗" />
      <div class="progress-top">
        <ProgressRing percent={today.percent} />
        <div class="progress-lines">
          <div class="progress-line">
            <span class="progress-label">今日</span>
            <span class="progress-value">
              {today.total === 0 ? '予定なし' : `${today.done} / ${today.total} 件`}
            </span>
          </div>
          <div class="progress-line">
            <span class="progress-label">今週</span>
            <span class="progress-value">{week.total === 0 ? '予定なし' : `${week.done} / ${week.total} 件`}</span>
          </div>
          <div
            class="progress-bar"
            role="progressbar"
            aria-label="今週の進捗"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={week.percent ?? 0}
          >
            <span class="progress-bar-fill" style={{ width: `${week.percent ?? 0}%` }} />
          </div>
        </div>
      </div>
      <dl class="stats">
        <div class="stat">
          <dt>未完了</dt>
          <dd>{counts.open}</dd>
        </div>
        <div class={cx('stat', counts.overdue > 0 && 'is-danger')}>
          <dt>期限超過</dt>
          <dd>{counts.overdue}</dd>
        </div>
        <div class="stat">
          <dt>完了</dt>
          <dd>
            {counts.done}
            {counts.doneThisWeek > 0 && <span class="stat-sub">今週 +{counts.doneThisWeek}</span>}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function InboxPanel({ data, today }) {
  const visible = data.inbox.slice(0, INBOX_VISIBLE_LIMIT);
  const rest = data.inbox.length - visible.length;
  return (
    <section class="panel panel-inbox" aria-labelledby="inbox-heading">
      <PanelHeader id="inbox-heading" title="Inbox" count={data.inbox.length} sub="未整理" />
      {data.inbox.length > 0 && (
        <p class="panel-hint">
          <Icon name="sun" size={13} />今日やる
          <span class="dot-sep">／</span>
          <Icon name="arrowRight" size={13} />未着手へ
        </p>
      )}
      {data.inbox.length === 0 ? (
        <EmptyState icon="inbox" title="Inbox は空です" compact>
          思いついたことは Ctrl+K ですぐ追加できます。
        </EmptyState>
      ) : (
        <>
          <TaskList
            tasks={visible}
            today={today}
            renderActions={(task) => (
              <>
                <button
                  type="button"
                  class="row-action"
                  onClick={() => planForToday(task)}
                  aria-label={`「${task.title}」を今日やる（予定日を今日にして未着手へ）`}
                  title="今日やる（予定日を今日にして未着手へ）"
                >
                  <Icon name="sun" size={17} />
                </button>
                <button
                  type="button"
                  class="row-action"
                  onClick={() => moveToTodo(task)}
                  aria-label={`「${task.title}」を未着手へ移動`}
                  title="未着手へ移動"
                >
                  <Icon name="arrowRight" size={17} />
                </button>
              </>
            )}
          />
          {rest > 0 && <p class="panel-footnote">ほか {rest} 件</p>}
        </>
      )}
    </section>
  );
}
