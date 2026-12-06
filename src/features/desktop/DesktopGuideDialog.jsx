// 「デスクトップアプリとして使う」案内（Edge のアプリモードで開くショートカットの作り方）

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useAppState } from '../../state/store.js';
import { closeDesktopGuide } from '../../state/actions.js';
import { Dialog } from '../../components/Dialog.jsx';
import { Icon } from '../../components/Icon.jsx';
import { buildCaptureLaunch, buildDesktopLaunch, SHORTCUT_TARGET_LIMIT } from '../../domain/desktop.js';
import { createAppIconBlob } from './appIcon.js';
import { isMacPlatform } from './displayMode.js';

export function DesktopGuideDialog() {
  const open = useAppState((s) => s.desktopGuideOpen);
  return (
    <Dialog open={open} onRequestClose={closeDesktopGuide} className="dialog-desktop" labelledBy="desktop-guide-title">
      {open && <GuideContent />}
    </Dialog>
  );
}

function GuideContent() {
  const launch = useMemo(() => buildDesktopLaunch(location.href), []);
  const capture = useMemo(() => buildCaptureLaunch(location.href), []);
  const isMac = useMemo(isMacPlatform, []);
  return (
    <div class="desktop-guide">
      <header class="desktop-guide-header">
        <h2 id="desktop-guide-title">デスクトップアプリとして使う</h2>
        <button type="button" class="icon-btn" aria-label="閉じる" onClick={closeDesktopGuide}>
          <Icon name="x" />
        </button>
      </header>
      <div class="desktop-guide-body">
        <p class="desktop-guide-lead">
          アドレスバーやタブのない専用ウィンドウで QuickTask を開けるようになります。インストールや管理者権限は不要で、データはこれまでと同じものを使います。
        </p>
        {launch ? <Steps launch={launch} capture={capture} isMac={isMac} /> : <p class="desktop-guide-warning">この開き方ではショートカットを作れません。QuickTask.html を Edge で直接開いてから、もう一度お試しください。</p>}
      </div>
      <footer class="desktop-guide-footer">
        <button type="button" class="btn btn-secondary" onClick={closeDesktopGuide}>
          閉じる
        </button>
      </footer>
    </div>
  );
}

function Steps({ launch, capture, isMac }) {
  return (
    <>
      <ol class="guide-steps">
        <li>
          <h3>起動コマンドをコピー</h3>
          <CommandBox id="desktop-shortcut-command" label="ショートカット用の起動コマンド" text={launch.shortcut} primary />
          {launch.tooLong && (
            <p class="desktop-guide-warning" role="note">
              <Icon name="alert" size={16} />
              <span>
                このコマンドは {launch.length} 文字あり、ショートカットに入る上限（{SHORTCUT_TARGET_LIMIT} 文字）を超えています。QuickTask.html
                を浅いフォルダ（例: C:\Users\ユーザー名\QuickTask）に移して開き直し、もう一度この画面を開いてください。移動してもデータは引き継がれます。
              </span>
            </p>
          )}
        </li>
        <li>
          <h3>デスクトップにショートカットを作る</h3>
          <p>
            デスクトップの何もないところを右クリック →［新規作成］→［ショートカット］。［項目の場所を入力してください］にコピーしたコマンドを貼り付けて［次へ］、名前を「QuickTask」にして［完了］を押します。
          </p>
        </li>
        <li>
          <h3>
            アイコンを設定<span class="optional">任意</span>
          </h3>
          <IconDownload />
          <p>保存された QuickTask.ico を QuickTask.html と同じフォルダに移し、ショートカットを右クリック →［プロパティ］→［アイコンの変更］で選びます。</p>
        </li>
        <li>
          <h3>
            タスクバー・スタートに登録<span class="optional">任意</span>
          </h3>
          <p>ショートカットを右クリック →［タスクバーにピン留めする］または［スタートにピン留めする］。Windows 11 で見つからない場合は［その他のオプションを確認］を開いてください。</p>
        </li>
      </ol>

      {!isMac && capture && <CaptureSteps capture={capture} />}

      <details class="desktop-guide-more">
        <summary>うまくいかないとき・ほかの使い方</summary>
        <ul>
          <li>
            <strong>「…msedge.exe が見つかりません」と表示される:</strong> Edge が別の場所にあります。Edge のアドレスバーに <code>edge://version</code>{' '}
            と入力し、「実行可能ファイルのパス」に表示された場所で、コマンド先頭の <code>"…msedge.exe"</code> を置き換えてください。
          </li>
          <li>QuickTask.html を移動・名前変更したときは、ショートカットを作り直してください（データはそのまま残ります）。</li>
          <li>
            Windows へのサインイン時に自動で開くには、<kbd>Win</kbd>+<kbd>R</kbd> で <code>shell:startup</code> を開き、作ったショートカットをコピーします。
          </li>
          <li>
            ショートカットを作らずに試すには、<kbd>Win</kbd>+<kbd>R</kbd> で次を入力します。
            <CommandBox id="desktop-run-command" label="「ファイル名を指定して実行」用のコマンド" text={launch.run} />
          </li>
          <li>ウィンドウやタブを 2 つ開いても、片方での変更はもう片方にすぐ反映されます。</li>
          {isMac && (
            <li>
              Mac では、ターミナルで次を実行すると同じ形のウィンドウで開きます（Chrome の場合は "Google Chrome"）。
              <CommandBox id="desktop-mac-command" label="Mac 用のコマンド" text={launch.mac} />
            </li>
          )}
        </ul>
      </details>
    </>
  );
}

/**
 * すぐに Inbox に追加するショートカット（決定 Q11）。QuickTask を開いていなくても呼び出す。
 * タスクバーの左端にピン留めし、Windows 標準の Win+1 で開く（2026-12-06 変更。当初の Ctrl+Alt+Q（ショートカットのプロパティで割り当てるキー）は、
 * 押しにくく、デスクトップに置いても反応しないことがあったため）
 */
function CaptureSteps({ capture }) {
  return (
    <section class="desktop-guide-capture" aria-labelledby="desktop-capture-title">
      <h3 id="desktop-capture-title">
        キー操作ですぐに Inbox に追加する<span class="optional">任意</span>
      </h3>
      <p class="desktop-guide-lead">
        QuickTask を開いていなくても、どの画面からでも <kbd>Win</kbd>+<kbd>1</kbd> で入力欄だけの小さなウィンドウを開き、タスク名を入れて{' '}
        <kbd>Enter</kbd> で Inbox に追加できます（追加すると自動で閉じます。<kbd>Esc</kbd> で閉じる）。
      </p>
      <ol class="guide-steps">
        <li>
          <h3>追加用のコマンドをコピー</h3>
          <CommandBox id="desktop-capture-command" label="すぐに Inbox に追加するショートカット用のコマンド" text={capture.shortcut} />
          {capture.tooLong && (
            <p class="desktop-guide-warning" role="note">
              <Icon name="alert" size={16} />
              <span>
                このコマンドは {capture.length} 文字あり、ショートカットに入る上限（{SHORTCUT_TARGET_LIMIT} 文字）を超えています。QuickTask.html を浅いフォルダに移してから作り直してください。
              </span>
            </p>
          )}
        </li>
        <li>
          <h3>ショートカットを作る</h3>
          <p>上の手順 2 と同じように、デスクトップにショートカットを作ります。名前は「QuickTask に追加」などにします。</p>
        </li>
        <li>
          <h3>タスクバーの左端にピン留めする</h3>
          <p>
            作ったショートカットを右クリック →［タスクバーにピン留めする］（Windows 11 で見つからない場合は［その他のオプションを確認］）。タスクバーに出たアイコンを、ピン留めしたアイコンの一番左へドラッグします。これで{' '}
            <kbd>Win</kbd>+<kbd>1</kbd> で開くようになります（Windows の機能で、左から 2 番目なら <kbd>Win</kbd>+<kbd>2</kbd>）。
          </p>
          <p>
            <kbd>Win</kbd>+<kbd>1</kbd> を押しても QuickTask の画面に切り替わるだけで入力欄が開かないときは、<kbd>Shift</kbd>+<kbd>Win</kbd>+<kbd>1</kbd>{' '}
            を押してください（いつも新しいウィンドウで開きます）。
          </p>
        </li>
      </ol>
    </section>
  );
}

/** コマンドの表示とコピー（クリップボードが使えない場合は全選択して Ctrl+C を案内） */
function CommandBox({ id, label, text, primary = false }) {
  const ref = useRef(null);
  const [state, setState] = useState('idle'); // idle | copied | manual
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      timer.current = setTimeout(() => setState('idle'), 2500);
    } catch {
      ref.current?.focus();
      ref.current?.select();
      setState('manual');
    }
  };

  return (
    <div class="command-box">
      <textarea
        ref={ref}
        id={id}
        class="command-text"
        readOnly
        rows={primary ? 3 : 2}
        aria-label={label}
        spellcheck={false}
        onFocus={(e) => e.currentTarget.select()}
        value={text}
      />
      <div class="command-actions">
        <button type="button" class={primary ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'} autofocus={primary} onClick={copy}>
          <Icon name={state === 'copied' ? 'check' : 'copy'} size={16} />
          {state === 'copied' ? 'コピーしました' : 'コピー'}
        </button>
        {state === 'manual' && (
          <span class="command-hint" role="status">
            自動でコピーできませんでした。選択された状態なので <kbd>Ctrl</kbd>+<kbd>C</kbd> でコピーしてください。
          </span>
        )}
      </div>
    </div>
  );
}

function IconDownload() {
  const [state, setState] = useState('idle'); // idle | saving | saved | error
  const holder = useRef(null);

  const save = async () => {
    setState('saving');
    try {
      const blob = await createAppIconBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'QuickTask.ico';
      holder.current.append(a); // モーダルの外は操作できないため、ダイアログ内に置いてクリックする
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState('saved');
    } catch {
      setState('error');
    }
  };

  return (
    <div class="command-actions" ref={holder}>
      <button type="button" class="btn btn-secondary btn-sm" onClick={save} disabled={state === 'saving'}>
        <Icon name="download" size={16} />
        アイコンを保存（QuickTask.ico）
      </button>
      {state === 'saved' && (
        <span class="command-hint is-success" role="status">
          ダウンロード フォルダに保存しました
        </span>
      )}
      {state === 'error' && (
        <span class="command-hint is-error" role="status">
          保存できませんでした。アイコンは設定しなくても使えます。
        </span>
      )}
    </div>
  );
}
