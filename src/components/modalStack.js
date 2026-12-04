// 表示中のモーダルダイアログの重なり順（通知を最前面のダイアログの中に出すために使う）

import { useEffect, useState } from 'preact/hooks';

const stack = [];
const listeners = new Set();
const notify = () => listeners.forEach((l) => l());

export function pushModal(dialog) {
  if (!stack.includes(dialog)) stack.push(dialog);
  notify();
}

export function removeModal(dialog) {
  const index = stack.indexOf(dialog);
  if (index === -1) return;
  stack.splice(index, 1);
  notify();
}

export const topModal = () => stack[stack.length - 1] ?? null;

/** 最前面のモーダル（なければ null）を購読する */
export function useTopModal() {
  const [top, setTop] = useState(topModal);
  useEffect(() => {
    const update = () => setTop(topModal());
    listeners.add(update);
    update();
    return () => listeners.delete(update);
  }, []);
  return top;
}
