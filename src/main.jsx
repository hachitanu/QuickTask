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
import { App } from './app/App.jsx';
import { initApp } from './state/actions.js';

render(<App />, document.getElementById('app'));
initApp();
