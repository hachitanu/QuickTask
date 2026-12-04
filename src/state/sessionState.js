// 画面の表示状態（選択中の日付・表示切替など）を、画面を切り替えても保つ（再読み込みで初期値に戻る）

import { useCallback, useState } from 'preact/hooks';

const values = new Map();

export function useSessionState(key, initial) {
  const [value, setValue] = useState(() => (values.has(key) ? values.get(key) : typeof initial === 'function' ? initial() : initial));
  const update = useCallback(
    (next) =>
      setValue((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        values.set(key, resolved);
        return resolved;
      }),
    [key],
  );
  return [value, update];
}
