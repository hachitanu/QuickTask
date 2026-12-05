import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../state/store.js';
import { countInbox } from '../domain/selectors.js';
import { backupStatus } from '../domain/backup.js';
import { Icon, Logo } from '../components/Icon.jsx';
import { cx } from '../components/TaskParts.jsx';
import { ROUTES } from './router.js';
import { openDataManager, openDesktopGuide, openShortcuts } from '../state/actions.js';
import { useIsAppWindow } from '../features/desktop/displayMode.js';

/* global __APP_VERSION__ */

/** 件数が増えたときだけ軽く弾ませる（追加されたことを目で追えるように） */
function useBump(count) {
  const previous = useRef(count);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (count > previous.current) setBump((n) => n + 1);
    previous.current = count;
  }, [count]);
  return bump;
}

export function Sidebar({ route }) {
  const inboxCount = useAppState((s) => countInbox(s.tasks));
  const bump = useBump(inboxCount);
  const appWindow = useIsAppWindow();
  const tasks = useAppState((s) => s.tasks);
  const today = useAppState((s) => s.today);
  const lastExportAt = useAppState((s) => s.backup.lastExportAt);
  const backup = useMemo(() => backupStatus({ lastExportAt, tasks, today }), [lastExportAt, tasks, today]);
  return (
    <nav class="sidebar" aria-label="メインメニュー">
      <div class="brand">
        <Logo />
        <span class="brand-name">QuickTask</span>
      </div>

      <ul class="nav-list">
        {ROUTES.map((item, i) => (
          <li key={item.id}>
            <a
              class="nav-item"
              href={`#/${item.id}`}
              aria-current={route === item.id ? 'page' : undefined}
              aria-keyshortcuts={String(i + 1)}
              title={`${item.label}（${i + 1}）`}
            >
              <Icon name={item.icon} />
              <span class="nav-label">{item.label}</span>
              <kbd class="nav-key" aria-hidden="true">
                {i + 1}
              </kbd>
            </a>
          </li>
        ))}
      </ul>

      <div class="sidebar-section">
        {/* Inbox の件数。押すとカンバン（左端が Inbox 列）へ */}
        <a class="nav-item sidebar-stat" href="#/kanban" title={`Inbox（未整理） ${inboxCount}件 ・ カンバンで整理する`}>
          <Icon name="inbox" />
          <span class="nav-label">Inbox</span>
          <span key={bump} class={cx('count-badge', bump > 0 && 'is-bump')} aria-label={`${inboxCount}件`}>
            {inboxCount}
          </span>
        </a>
      </div>

      <div class="sidebar-footer">
        {/* データ管理（エクスポート・インポート）。最終バックアップから 7 日以上経つと控えめに注意表示（決定 Q6） */}
        <button
          type="button"
          class={cx('nav-item sidebar-button sidebar-data', backup.stale && 'is-stale')}
          onClick={openDataManager}
          title={`データ管理（最終バックアップ: ${backup.label}）`}
        >
          <Icon name="database" />
          <span class="nav-label sidebar-data-label">
            データ管理
            <span class="sidebar-backup" data-testid="sidebar-backup">
              {backup.stale && <Icon name="alert" size={12} />}
              最終バックアップ {backup.label}
            </span>
          </span>
          {backup.stale && <span class="sidebar-alert-dot" aria-hidden="true" />}
        </button>
        <button type="button" class="nav-item sidebar-button" onClick={openShortcuts} title="キーボードショートカット（?）" aria-keyshortcuts="?">
          <Icon name="keyboard" />
          <span class="nav-label">ショートカット</span>
        </button>
        {/* アプリモードで開いている場合は案内を出さない */}
        {!appWindow && (
          <button type="button" class="nav-item sidebar-button sidebar-desktop" onClick={openDesktopGuide} title="デスクトップアプリとして使う">
            <Icon name="appWindow" />
            <span class="nav-label">アプリとして使う</span>
          </button>
        )}
        <span class="nav-label sidebar-version">v{__APP_VERSION__}</span>
      </div>
    </nav>
  );
}
