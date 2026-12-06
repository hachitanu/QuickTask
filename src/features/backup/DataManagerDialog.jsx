// データ管理（SCREEN_DESIGN §10）: エクスポート、インポート（検証 → 確認 → 取り込み）、保存状態
//
// インポートは「ファイルを選ぶ → 全体を検証 → 内容と取り込み方法を確認 → 取り込む」の順で、
// 「取り込む」を押すまでデータは変わらない。検証で 1 件でも問題があれば取り込めない（FR-BK-03）。

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { closeDataManager, exportBackup, importBackup } from '../../state/actions.js';
import { canPickSaveFile, readTextFile } from '../../data/files.js';
import { backupStatus, countByStatus, describeProblem, MAX_IMPORT_BYTES, parseBackup, planMerge } from '../../domain/backup.js';
import { STATUSES, STATUS_LABELS } from '../../domain/task.js';
import { formatDateTime } from '../../domain/dates.js';
import { Dialog } from '../../components/Dialog.jsx';
import { Icon } from '../../components/Icon.jsx';
import { cx } from '../../components/TaskParts.jsx';

export function DataManagerDialog() {
  const open = useAppState((s) => s.dataManagerOpen);
  return (
    <Dialog open={open} onRequestClose={closeDataManager} className="dialog-data" labelledBy="data-title">
      {open && <DataManager />}
    </Dialog>
  );
}

/** @typedef {{name: 'home'} | {name: 'reading', fileName: string} | {name: 'invalid', fileName: string, problems: object[], total: number} | {name: 'confirm', fileName: string, backup: object}} View */

function DataManager() {
  const [view, setView] = useState(/** @type {View} */ ({ name: 'home' }));
  const fileInput = useRef(null);
  const headingRef = useRef(null);
  const chooseButton = useRef(null);
  const previousView = useRef(view.name);

  // 画面（段階）が変わったら、その見出しへフォーカスする（読み上げとキーボード操作のため）。ホームに戻ったら「ファイルを選択」へ
  useLayoutEffect(() => {
    if (previousView.current === view.name) return;
    previousView.current = view.name;
    if (view.name === 'home') chooseButton.current?.focus();
    else headingRef.current?.focus();
  }, [view.name]);

  const chooseFile = () => fileInput.current?.click();

  const onFileChange = async (e) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = ''; // 同じファイルを選び直しても反応するように
    if (!file) return;
    setView({ name: 'reading', fileName: file.name });
    let text;
    try {
      text = await readTextFile(file, MAX_IMPORT_BYTES);
    } catch (error) {
      setView({ name: 'invalid', fileName: file.name, problems: [{ path: '(ファイル)', message: error.message, technical: error.technical }], total: 1 });
      return;
    }
    const parsed = parseBackup(text);
    if (parsed.ok) setView({ name: 'confirm', fileName: file.name, backup: parsed.backup });
    else setView({ name: 'invalid', fileName: file.name, problems: parsed.problems, total: parsed.total });
  };

  const back = () => setView({ name: 'home' });

  return (
    <div class="data-manager" aria-busy={view.name === 'reading' ? 'true' : undefined}>
      <header class="data-header">
        <h2 id="data-title">データ管理</h2>
        <button type="button" class="icon-btn" aria-label="閉じる" onClick={closeDataManager}>
          <Icon name="x" />
        </button>
      </header>
      <input
        ref={fileInput}
        id="import-file"
        type="file"
        accept=".json,application/json"
        hidden
        onChange={onFileChange}
        aria-label="取り込むバックアップファイル"
      />
      {view.name === 'home' && <Home chooseFile={chooseFile} chooseButton={chooseButton} />}
      {view.name === 'reading' && (
        <div class="data-body">
          <h3 class="data-step-title" tabindex={-1} ref={headingRef}>
            ファイルを確認しています…
          </h3>
          <p class="data-text">{view.fileName}</p>
        </div>
      )}
      {view.name === 'invalid' && <Invalid view={view} headingRef={headingRef} onBack={back} onChoose={chooseFile} />}
      {view.name === 'confirm' && <Confirm view={view} headingRef={headingRef} onBack={back} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ホーム: エクスポート・インポート・保存状態
// ---------------------------------------------------------------------------

function Home({ chooseFile, chooseButton }) {
  const lastExportAt = useAppState((s) => s.backup.lastExportAt);
  const tasks = useAppState((s) => s.tasks);
  const today = useAppState((s) => s.today);
  const status = useMemo(() => backupStatus({ lastExportAt, tasks, today }), [lastExportAt, tasks, today]);
  const [exporting, setExporting] = useState(false);

  const onExport = async () => {
    setExporting(true);
    await exportBackup();
    setExporting(false);
  };

  return (
    <>
      <div class="data-body">
        <section class="data-section" aria-labelledby="data-export-title">
          <h3 id="data-export-title">バックアップ（エクスポート）</h3>
          <p class="data-text">
            {canPickSaveFile()
              ? '全タスクを JSON ファイルに保存します。保存先を選ぶ画面が開きます（前回の保存先を覚えています）。保存できたことを確認してから最終バックアップを更新します。'
              : '全タスクを JSON ファイルに書き出します。この環境では保存先を選べないため、Edge のダウンロード フォルダに保存します。'}
          </p>
          <div class="data-row">
            <button type="button" class="btn btn-primary" autofocus onClick={onExport} disabled={exporting}>
              <Icon name="download" size={16} />
              エクスポート
            </button>
            <span class={cx('data-last', status.stale && 'is-stale')} data-testid="last-backup">
              {status.stale && <Icon name="alert" size={14} />}
              最終バックアップ: {lastExportAt ? `${formatDateTime(lastExportAt)}（${status.label}）` : 'まだありません'}
            </span>
          </div>
        </section>

        <section class="data-section" aria-labelledby="data-import-title">
          <h3 id="data-import-title">復元（インポート）</h3>
          <p class="data-text">
            エクスポートしたファイル（.json）からタスクを取り込みます。取り込む前に内容と取り込み方法を確認でき、「取り込む」を押すまでデータは変わりません。
          </p>
          <button type="button" class="btn btn-secondary" ref={chooseButton} onClick={chooseFile}>
            <Icon name="upload" size={16} />
            ファイルを選択…
          </button>
        </section>

        <StorageStatus />

        <div class="data-note" role="note">
          <Icon name="info" size={16} />
          <p>
            データはこのPCの Edge にだけ保存されます。閲覧データの削除・InPrivate ウィンドウ・PCの入れ替えなどで消えることがあるため、定期的なバックアップをおすすめします。
            エクスポートしたファイルは暗号化されていません。社内のルールに従って保管し、社外へ送らないでください。
          </p>
        </div>
      </div>
      <footer class="data-footer">
        <button type="button" class="btn btn-secondary" onClick={closeDataManager}>
          閉じる
        </button>
      </footer>
    </>
  );
}

function StorageStatus() {
  const count = useAppState((s) => s.tasks.length);
  const invalidCount = useAppState((s) => s.storage.invalidCount);
  const persisted = useAppState((s) => s.storage.persisted);
  const [usage, setUsage] = useState(/** @type {string|null} */ (null));

  useEffect(() => {
    let alive = true;
    navigator.storage
      ?.estimate?.()
      .then(({ usage: bytes }) => {
        if (alive && typeof bytes === 'number') setUsage(bytes < 1024 * 1024 ? `約 ${Math.max(1, Math.round(bytes / 1024))}KB` : `約 ${(bytes / 1024 / 1024).toFixed(1)}MB`);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [count]);

  // file:// で開いたページは、ほかのローカル HTML と保存領域を共有する（データベースは別。TECHNICAL_DESIGN §4.2）。
  // 使用量はその領域全体の値なので、QuickTask 以外の分を含むことがある
  const local = location.protocol === 'file:';
  const place = local ? 'このPCの Edge（ローカルファイルとして開いたページ用の領域）' : `このPCの Edge（${location.host} 用の領域）`;
  const protection =
    persisted === true
      ? 'あり（空き容量が少なくなっても自動では削除されません）'
      : persisted === false
        ? 'なし（PCの空き容量が極端に少なくなると、Edge が削除することがあります）'
        : '確認できません';

  return (
    <section class="data-section" aria-labelledby="data-storage-title">
      <h3 id="data-storage-title">保存状態</h3>
      <dl class="data-facts">
        <div>
          <dt>タスク</dt>
          <dd>
            {count}件
            {invalidCount > 0 && <span class="data-warning-text">（ほかに、不正な形式のため表示していないデータが {invalidCount}件あります）</span>}
          </dd>
        </div>
        <div>
          <dt>使用量（目安）</dt>
          <dd>
            {usage ?? '—'}
            {usage && local && <span class="data-note-text">（ローカルファイルとして開いたほかのページの分を含むことがあります）</span>}
          </dd>
        </div>
        <div>
          <dt>保存場所</dt>
          <dd>{place}</dd>
        </div>
        <div>
          <dt>自動削除からの保護</dt>
          <dd>{protection}</dd>
        </div>
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 検証で問題が見つかった場合
// ---------------------------------------------------------------------------

function Invalid({ view, headingRef, onBack, onChoose }) {
  const { problems, total, fileName } = view;
  return (
    <>
      <div class="data-body">
        <h3 class="data-step-title is-error" tabindex={-1} ref={headingRef}>
          <Icon name="alert" size={18} />
          このファイルは取り込めません{total > 1 ? `（${total}件の問題）` : ''}
        </h3>
        <p class="data-file">ファイル: {fileName}</p>
        <ul class="problem-list" aria-label="見つかった問題">
          {problems.map((problem, i) => (
            <li key={i}>
              <span>{describeProblem(problem)}</span>
              {problem.technical && <span class="problem-technical">{problem.technical}</span>}
            </li>
          ))}
        </ul>
        {total > problems.length && (
          <p class="data-text">
            ほかに {total - problems.length}件の問題があります（最初の {problems.length}件を表示しています）。
          </p>
        )}
        <p class="data-safe">
          <Icon name="check" size={16} />
          データは何も変更していません。
        </p>
      </div>
      <footer class="data-footer">
        <button type="button" class="btn btn-secondary" onClick={onBack}>
          戻る
        </button>
        <button type="button" class="btn btn-primary" onClick={onChoose}>
          別のファイルを選択…
        </button>
      </footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// 確認画面（FR-BK-05, 06, 07）
// ---------------------------------------------------------------------------

function Confirm({ view, headingRef, onBack }) {
  const { backup, fileName } = view;
  const tasks = useAppState((s) => s.tasks);
  const invalidCount = useAppState((s) => s.storage.invalidCount);
  const [mode, setMode] = useState(/** @type {'merge'|'replace'} */ ('merge'));
  const [backupFirst, setBackupFirst] = useState(true);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => (mounted.current = false), []);

  const counts = useMemo(() => countByStatus(backup.tasks), [backup]);
  // 見込み（実際の取り込みは、その時点の保存内容と比べて行う）
  const merge = useMemo(() => planMerge(tasks, backup.tasks), [tasks, backup]);
  const currentTotal = tasks.length + invalidCount;
  const replace = mode === 'replace';

  const run = async () => {
    setBusy(true);
    const result = await importBackup({ mode, tasks: backup.tasks, colorLabels: backup.colorLabels, backupFirst: replace && backupFirst });
    if (result) closeDataManager();
    else if (mounted.current) setBusy(false); // 失敗時はこの画面のまま（データは変わっていない）
  };

  return (
    <>
      <div class="data-body">
        <h3 class="data-step-title" tabindex={-1} ref={headingRef}>
          取り込む内容の確認
        </h3>
        <dl class="data-facts">
          <div>
            <dt>ファイル</dt>
            <dd class="data-file-name">{fileName}</dd>
          </div>
          <div>
            <dt>エクスポート日時</dt>
            <dd>{formatDateTime(backup.exportedAt)}</dd>
          </div>
          <div>
            <dt>タスク</dt>
            <dd data-testid="import-summary">
              {backup.tasks.length}件（{STATUSES.map((s) => `${STATUS_LABELS[s]} ${counts[s]}`).join('・')}）
            </dd>
          </div>
        </dl>

        <fieldset class="import-modes" disabled={busy}>
          <legend>取り込み方法</legend>
          <label class={cx('import-mode', mode === 'merge' && 'is-selected')}>
            <input type="radio" name="import-mode" value="merge" checked={mode === 'merge'} onChange={() => setMode('merge')} />
            <span class="import-mode-text">
              <span class="import-mode-title">追加（マージ）</span>
              <span class="import-mode-result" data-testid="merge-preview">
                新規 {merge.added}件・更新 {merge.updated}件・変更なし {merge.unchanged}件
                {merge.keptNewer > 0 && `（このPCの方が新しい ${merge.keptNewer}件を含む）`}
              </span>
              <span class="import-mode-desc">このPCにだけあるタスクはそのまま残ります。同じタスクは更新日時が新しい方を残します。</span>
            </span>
          </label>
          <label class={cx('import-mode', replace && 'is-selected is-danger')}>
            <input type="radio" name="import-mode" value="replace" checked={replace} onChange={() => setMode('replace')} />
            <span class="import-mode-text">
              <span class="import-mode-title">上書き（置換）</span>
              <span class="import-mode-result" data-testid="replace-preview">
                現在の {currentTotal}件をすべて削除し、ファイルの {backup.tasks.length}件に置き換えます
              </span>
              <span class="import-mode-desc">
                {backup.tasks.length === 0 ? 'ファイルのタスクは 0 件です。上書きするとタスクがすべてなくなります。' : 'ファイルにないタスクは削除されます。'}
              </span>
            </span>
          </label>
          {replace && (
            <label class="import-backup-first">
              <input type="checkbox" checked={backupFirst} onChange={(e) => setBackupFirst(e.currentTarget.checked)} />
              <span>
                実行前に現在のデータを保存する（推奨）
                <span class="import-backup-note">
                  {canPickSaveFile()
                    ? '保存先を選ぶ画面が開きます。保存できたことを確認してから置き換えます。'
                    : 'ダウンロードしたあと、保存されたことを確認してから置き換えます。'}
                </span>
              </span>
            </label>
          )}
          {replace && !backupFirst && (
            <p class="data-warning-text" role="note">
              現在のデータは元に戻せなくなります。
            </p>
          )}
        </fieldset>
      </div>
      <footer class="data-footer">
        <button type="button" class="btn btn-secondary" onClick={onBack} disabled={busy}>
          キャンセル
        </button>
        <button type="button" class={cx('btn', replace ? 'btn-danger' : 'btn-primary')} onClick={run} disabled={busy}>
          {busy ? (replace && backupFirst ? 'バックアップ・取り込み中…' : '取り込んでいます…') : replace ? '上書きして取り込む' : '取り込む'}
        </button>
      </footer>
    </>
  );
}
