// QuickTask エントリポイント
import { render } from 'preact';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/dashboard.css';
import './styles/dialog.css';
import './styles/kanban.css';
import './styles/planner.css';
import './styles/calendar.css';
import './styles/capture.css';
import { App } from './app/App.jsx';
import { isCaptureMode } from './app/router.js';
import { CaptureApp } from './features/capture/CaptureApp.jsx';
import { initApp } from './state/actions.js';

// QuickTask.html#/capture で開いた場合は「すぐに Inbox に追加」するウィンドウだけを表示する（決定 Q11）
const capture = isCaptureMode();
if (capture) document.title = 'QuickTask に追加';
render(capture ? <CaptureApp /> : <App />, document.getElementById('app'));
initApp();
