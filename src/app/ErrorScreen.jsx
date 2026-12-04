// 起動できない場合の画面。動作しているように見せかけず、理由と対処を示す。

import { Icon } from '../components/Icon.jsx';

const MESSAGES = {
  denied: {
    title: 'データを保存できないため、QuickTask を起動できません',
    lead: 'このブラウザでは、ページがデータを保存することが許可されていません。',
    causes: [
      'Edge の設定で、サイトデータ（Cookie）の保存がブロックされている',
      '組織のポリシーで制限されている',
      'InPrivate ウィンドウで開いている',
    ],
    steps: [
      '通常の Edge ウィンドウで開き直してください。',
      '改善しない場合は、IT 部門に「file:/// に対してサイトデータ（Cookie）の保存を許可してほしい」と伝えてください。',
    ],
  },
  unsupported: {
    title: 'このブラウザでは QuickTask を利用できません',
    lead: 'データの保存に必要な機能（IndexedDB）がありません。',
    steps: ['Microsoft Edge の最新版で開いてください。'],
  },
  version: {
    title: '新しいバージョンの QuickTask で保存されたデータです',
    lead: 'このファイルは古いバージョンです。データを壊さないよう、起動を中止しました。',
    steps: ['最新の QuickTask.html を開いてください。'],
  },
  blocked: {
    title: '別のタブで QuickTask が開かれています',
    lead: 'データの更新を完了できませんでした。',
    steps: ['QuickTask を開いている他のタブを閉じてから、このページを再読み込みしてください。'],
  },
  versionchange: {
    title: '別のタブで新しいバージョンの QuickTask が開かれました',
    lead: 'データの不整合を防ぐため、このタブでの操作を停止しました。',
    steps: ['このページを再読み込みしてください。'],
  },
  timeout: {
    title: 'データベースから応答がありません',
    lead: 'ブラウザの保存領域が一時的に使えない状態です。',
    steps: ['ページを再読み込みしてください。', '改善しない場合は Edge をすべて閉じてから開き直してください。'],
  },
  unknown: {
    title: 'データベースを開けませんでした',
    lead: '予期しないエラーが発生しました。',
    steps: ['ページを再読み込みしてください。', '改善しない場合は Edge を再起動してください。'],
  },
};

export function ErrorScreen({ error }) {
  const m = MESSAGES[error?.kind] ?? MESSAGES.unknown;
  return (
    <main class="error-screen">
      <div class="error-card" role="alert">
        <span class="error-icon">
          <Icon name="alert" size={28} />
        </span>
        <h1 class="error-title">{m.title}</h1>
        <p class="error-lead">{m.lead}</p>
        {m.causes && (
          <>
            <h2 class="error-heading">考えられる原因</h2>
            <ul class="error-list">
              {m.causes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </>
        )}
        <h2 class="error-heading">対処方法</h2>
        <ol class="error-list">
          {m.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <button type="button" class="btn btn-primary" onClick={() => window.location.reload()}>
          <Icon name="reload" size={16} />
          再読み込み
        </button>
        {error?.technical && <p class="error-technical">技術情報: {error.technical}</p>}
      </div>
    </main>
  );
}
