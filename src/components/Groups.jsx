// パネル見出し・グループ見出し・件数が多い一覧の折りたたみ（ダッシュボード・今日／今週で共通）

import { useState } from 'preact/hooks';
import { Icon } from './Icon.jsx';
import { TaskList, cx } from './TaskParts.jsx';

export function PanelHeader({ id, title, count, sub, children }) {
  return (
    <header class="panel-header">
      <h2 id={id} class="panel-title">
        {title}
        {count !== undefined && <span class="panel-count">{count}</span>}
      </h2>
      {sub && <span class="panel-sub">{sub}</span>}
      {children}
    </header>
  );
}

export function GroupLabel({ tone, children, count }) {
  return (
    <h3 class={cx('group-label', tone && `tone-${tone}`)}>
      {tone === 'danger' && <Icon name="alert" size={14} />}
      {children}
      <span class="group-count">{count}</span>
    </h3>
  );
}

/** 件数が多いときは先頭だけ表示し、「さらに N 件を表示」で展開する（大量データでも描画を軽く保つ） */
export function CollapsibleTaskList({ tasks, today, limit, dragSource, stacked }) {
  const [expanded, setExpanded] = useState(false);
  const hidden = tasks.length - limit;
  return (
    <>
      <TaskList tasks={expanded || hidden <= 0 ? tasks : tasks.slice(0, limit)} today={today} dragSource={dragSource} stacked={stacked} />
      {hidden > 0 && (
        <button type="button" class="btn btn-ghost btn-sm show-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '折りたたむ' : `さらに ${hidden} 件を表示`}
          <Icon name="chevronDown" size={14} class={cx(expanded && 'is-flipped')} />
        </button>
      )}
    </>
  );
}
