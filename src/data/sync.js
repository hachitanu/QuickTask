// 複数のタブ・ウィンドウの同期（TECHNICAL_DESIGN §5.3）
//
// 書き込んだタブが BroadcastChannel で「何が変わったか」だけを知らせ、受け取ったタブは IndexedDB から読み直す。
// メッセージにタスクの内容は載せない。受け取った側は必ず DB から読み直して検証してから表示するため、
// 同じ保存領域を使う他のページ（file:// のページはすべて同じ領域、§7.3）から偽のメッセージが届いても、
// 表示されるのは DB に実際に保存されている内容だけになる。

export const SYNC_CHANNEL = 'quicktask';
const PROTOCOL_VERSION = 1;
const MAX_IDS = 1000;

/**
 * 受け取ったメッセージを検証する。不正なものは null。
 * @returns {{type: 'tasks', ids: string[]} | {type: 'reset'} | {type: 'meta'} | null}
 *   tasks: 指定した ID のタスクが追加・変更・削除された / reset: 全体が置き換わった（インポート） / meta: 最終バックアップ日時など
 */
export function parseSyncMessage(data) {
  if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION) return null;
  if (data.type === 'tasks') {
    const { ids } = data;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS) return null;
    if (!ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)) return null;
    return { type: 'tasks', ids: [...ids] };
  }
  if (data.type === 'reset' || data.type === 'meta') return { type: data.type };
  return null;
}

/**
 * 同期用のチャンネルを開く。BroadcastChannel がない環境では何もしない（available: false）。
 * 自分が送ったメッセージは自分には届かない（BroadcastChannel の仕様）。
 * @param {(message: NonNullable<ReturnType<typeof parseSyncMessage>>) => void} onMessage
 */
export function createSync(onMessage) {
  if (typeof BroadcastChannel !== 'function') return { available: false, post() {}, close() {} };
  const channel = new BroadcastChannel(SYNC_CHANNEL);
  channel.onmessage = (event) => {
    const message = parseSyncMessage(event.data);
    if (message) onMessage(message);
  };
  return {
    available: true,
    /** @param {{type: 'tasks', ids: string[]} | {type: 'reset'} | {type: 'meta'}} message */
    post(message) {
      try {
        channel.postMessage({ v: PROTOCOL_VERSION, ...message });
      } catch {
        // 送れなくても、このタブの保存には影響しない（他のタブはタブに戻ったときの読み直しで揃う）
      }
    },
    close() {
      channel.close();
    },
  };
}
