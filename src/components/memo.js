// props が変わらない部品の再描画を省く（preact/compat の memo と同じ考え方。compat 全体は同梱しない）

import { h } from 'preact';

function shallowEqual(a, b) {
  for (const key in a) if (a[key] !== b[key]) return false;
  for (const key in b) if (!(key in a)) return false;
  return true;
}

export function memo(Inner) {
  function shouldUpdate(next) {
    return !shallowEqual(this.props, next);
  }
  function Memoized(props) {
    this.shouldComponentUpdate = shouldUpdate;
    return h(Inner, props);
  }
  Memoized.displayName = `Memo(${Inner.name})`;
  return Memoized;
}
