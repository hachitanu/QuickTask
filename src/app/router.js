// 画面切替（URL のハッシュ #/dashboard など。file:// でも再読み込みで同じ画面に戻れる）

import { useEffect, useState } from 'preact/hooks';
import { CAPTURE_HASH } from '../domain/desktop.js';

export const ROUTES = [
  { id: 'dashboard', label: 'ダッシュボード', icon: 'dashboard' },
  { id: 'kanban', label: 'カンバン', icon: 'kanban' },
  { id: 'planner', label: '今日・今週', icon: 'planner' },
  { id: 'calendar', label: 'カレンダー', icon: 'calendar' },
];

const DEFAULT_ROUTE = 'dashboard';

/** 「すぐに Inbox に追加」するウィンドウとして開いたか（QuickTask.html#/capture。起動時に一度だけ判定する） */
export const isCaptureMode = () => window.location.hash === CAPTURE_HASH;

function parseHash() {
  const match = /^#\/([a-z]+)/.exec(window.location.hash);
  const id = match?.[1];
  return ROUTES.some((r) => r.id === id) ? id : DEFAULT_ROUTE;
}

export function useRoute() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
