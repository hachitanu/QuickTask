// 操作メニュー（⋯）。ポップオーバー（最前面・外側クリックや Escape で閉じる）を使う。
// 矢印キー・Home/End で項目を移動、Tab で閉じる。閉じたらボタンにフォーカスを戻す。
// 項目は開いたときだけ描画する（カードが多いときの描画を軽くするため）。

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon.jsx';
import { cx } from './TaskParts.jsx';

/**
 * @typedef {{separator: true}|{label: string, onSelect: () => void, icon?: string, danger?: boolean, checked?: boolean, disabled?: boolean}} MenuItem
 * @param {{label: string, items: () => MenuItem[], class?: string}} props items は開いたときに呼ばれる
 */
export function Menu({ label, items, class: className }) {
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const menu = menuRef.current;
    const onToggle = (e) => {
      if (e.newState === 'closed') setOpen(false);
    };
    menu.addEventListener('toggle', onToggle);
    return () => menu.removeEventListener('toggle', onToggle);
  }, []);

  const enabledItems = () => [...menuRef.current.querySelectorAll('[role^="menuitem"]:not([disabled])')];

  // 項目を描画したあとに表示・位置合わせ・最初の項目へフォーカス
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || menu.matches(':popover-open')) return;
    menu.showPopover();
    const r = buttonRef.current.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - m.width, window.innerWidth - m.width - 8));
    let top = r.bottom + 4;
    if (top + m.height > window.innerHeight - 8) top = Math.max(8, r.top - m.height - 4);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    enabledItems()[0]?.focus();
  }, [open]);

  const onKeyDown = (e) => {
    const list = enabledItems();
    const index = list.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = list[(index + 1) % list.length];
    else if (e.key === 'ArrowUp') next = list[(index - 1 + list.length) % list.length];
    else if (e.key === 'Home') next = list[0];
    else if (e.key === 'End') next = list[list.length - 1];
    else if (e.key === 'Tab') {
      menuRef.current.hidePopover();
      return;
    }
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  const select = (item) => {
    menuRef.current.hidePopover();
    buttonRef.current?.focus();
    item.onSelect();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        class={cx('icon-btn menu-trigger', className)}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        onClick={(e) => {
          e.stopPropagation();
          if (open) menuRef.current.hidePopover();
          else setOpen(true);
        }}
      >
        <Icon name="more" />
      </button>
      <div ref={menuRef} class="menu" popover="auto" role="menu" aria-label={label} onKeyDown={onKeyDown}>
        {open &&
          items().map((item, i) =>
            item.separator ? (
              <div key={`sep-${i}`} class="menu-separator" role="separator" />
            ) : (
              <button
                key={item.label}
                type="button"
                role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={item.checked === undefined ? undefined : item.checked ? 'true' : 'false'}
                class={cx('menu-item', item.danger && 'is-danger')}
                disabled={item.disabled}
                onClick={() => select(item)}
              >
                <span class="menu-item-icon">{item.checked ? <Icon name="check" size={16} /> : item.icon ? <Icon name={item.icon} size={16} /> : null}</span>
                {item.label}
              </button>
            ),
          )}
      </div>
    </>
  );
}
