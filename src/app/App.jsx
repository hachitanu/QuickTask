import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { ShortcutsDialog } from '../features/shortcuts/ShortcutsDialog.jsx';
import { focusPageTitle } from '../components/focus.js';
import { useAppState } from '../state/store.js';
import { hasPendingWrites, isModalOpen, openShortcuts } from '../state/actions.js';
import { ROUTES, useRoute } from './router.js';
import { Sidebar } from './Sidebar.jsx';
import { ErrorScreen } from './ErrorScreen.jsx';
import { QuickAdd, focusQuickAdd } from '../features/quick-add/QuickAdd.jsx';
import { Dashboard } from '../features/dashboard/Dashboard.jsx';
import { TaskDetailDialog } from '../features/task-detail/TaskDetailDialog.jsx';
import { TaskSetupDialog } from '../features/task-setup/TaskSetupDialog.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { Toasts } from '../components/Toasts.jsx';
import { DesktopGuideDialog } from '../features/desktop/DesktopGuideDialog.jsx';
import { DataManagerDialog } from '../features/backup/DataManagerDialog.jsx';
import { ColorLabelsDialog } from '../features/colors/ColorLabelsDialog.jsx';
import { Kanban } from '../features/kanban/Kanban.jsx';
import { Planner } from '../features/planner/Planner.jsx';
import { Calendar } from '../features/calendar/Calendar.jsx';

/** 文字を入力する欄か（数字や ? をショートカットとして扱わない） */
const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image']);
export function isTextEntry(element) {
  if (!element || element === document.body) return false;
  if (element.isContentEditable) return true;
  if (element.tagName === 'TEXTAREA' || element.tagName === 'SELECT') return true;
  return element.tagName === 'INPUT' && !NON_TEXT_INPUTS.has(element.type);
}

/** 画面を切り替えたあとに見出しへフォーカスするか（キーボードで切り替えた場合） */
let focusTitleAfterRoute = false;

function useGlobalShortcuts() {
  useEffect(() => {
    const onKeyDown = (e) => {
      // Ctrl+K: クイック追加欄へ（モーダル表示中は無効）
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault(); // モーダル表示中もブラウザのアドレスバーへ移動させない
        if (!isModalOpen()) focusQuickAdd();
        return;
      }
      // ここから下は、文字を入力していないときだけ（入力欄・モーダル・メニュー・IME 変換中は除く）
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return;
      if (e.defaultPrevented || isModalOpen() || isTextEntry(e.target) || document.querySelector('.menu:popover-open')) return;
      if (/^[1-4]$/.test(e.key) && !e.shiftKey && !e.repeat) {
        // 1〜4: 画面の切り替え
        e.preventDefault();
        const route = ROUTES[Number(e.key) - 1].id;
        focusTitleAfterRoute = true;
        if (location.hash !== `#/${route}`) location.hash = `#/${route}`;
        else focusTitleAfterRoute = !focusPageTitle();
      } else if (e.key === '?' && !e.repeat) {
        // ?: ショートカット一覧（日本語キーボードでは Shift+め/・ で入力される）
        e.preventDefault();
        openShortcuts();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/** 保存中にページを閉じようとしたら、ブラウザの確認を出して保存の完了を待てるようにする */
function useLeaveGuard() {
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (!hasPendingWrites()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
}

function Screen({ route }) {
  if (route === 'kanban') return <Kanban />;
  if (route === 'planner') return <Planner />;
  if (route === 'calendar') return <Calendar />;
  return <Dashboard />;
}

export function App() {
  const phase = useAppState((s) => s.phase);
  const error = useAppState((s) => s.error);
  const route = useRoute();
  const mainRef = useRef(null);
  useGlobalShortcuts();
  useLeaveGuard();

  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
    // キーボード（1〜4）で切り替えた場合は、新しい画面の見出しへフォーカス（続けて Tab で画面の中へ進める）
    if (focusTitleAfterRoute) focusTitleAfterRoute = !focusPageTitle();
  }, [route]);

  if (phase === 'error') return <ErrorScreen error={error} />;

  return (
    <div class="app" data-phase={phase}>
      <Sidebar route={route} />
      <div class="main" ref={mainRef}>
        <header class="topbar">
          <QuickAdd disabled={phase !== 'ready'} />
        </header>
        <main class="content" data-route={route} aria-busy={phase === 'loading' ? 'true' : undefined}>
          {phase === 'ready' && <Screen route={route} />}
        </main>
      </div>
      {/* 詳細より先に置く（「詳しく入力」では、設定画面が閉じてから詳細が開く） */}
      <TaskSetupDialog />
      <TaskDetailDialog />
      <ConfirmDialog />
      <DesktopGuideDialog />
      <ShortcutsDialog />
      <DataManagerDialog />
      <ColorLabelsDialog />
      <Toasts />
    </div>
  );
}
