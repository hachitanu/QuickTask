// タスクの項目を選ぶ部品（詳細画面と、追加した直後の設定画面で共通）

import { useAppState } from '../state/store.js';
import { TASK_COLORS, colorLabel } from '../domain/task.js';
import { MAX_DATE_KEY, MIN_DATE_KEY, addDays, isValidDateKey, startOfNextWeek } from '../domain/dates.js';
import { Icon } from './Icon.jsx';
import { ColorDot, cx } from './TaskParts.jsx';

export function Segmented({ name, label, value, options, onChange }) {
  return (
    <fieldset class="field segmented-field">
      <legend class="field-label">{label}</legend>
      <div class={`segmented segmented-${name}`}>
        {options.map((o) => (
          <label key={o.value} class={`segment segment-${o.value}`}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * 色の選択（決定 Q12）。なし＋8 色のラジオボタン。
 * onEditLabels を渡すと「色の名前を設定」ボタンを出す
 */
export function ColorField({ name: inputName, value, onChange, onEditLabels }) {
  const labels = useAppState((s) => s.colorLabels);
  const options = [null, ...TASK_COLORS];
  const name = (c) => (c ? colorLabel(c, labels) : '色なし');
  return (
    <fieldset class="field color-field">
      <legend class="field-label">色</legend>
      <div class="color-options">
        {options.map((c) => (
          <label key={c ?? 'none'} class={cx('color-option', c ? `color-${c}` : 'is-none')} title={name(c)}>
            <input type="radio" name={inputName} value={c ?? ''} checked={(value ?? null) === c} aria-label={name(c)} onChange={() => onChange(c)} />
            <span class="color-swatch" aria-hidden="true">
              {c === null && <Icon name="x" size={12} />}
            </span>
          </label>
        ))}
      </div>
      <div class="color-field-foot">
        <span class="color-current">
          {value && <ColorDot color={value} />}
          {name(value)}
        </span>
        {onEditLabels && (
          <button type="button" class="btn btn-ghost btn-xs color-labels-open" onClick={onEditLabels}>
            色の名前を設定
          </button>
        )}
      </div>
    </fieldset>
  );
}

export function DateField({ id, label, value, today, onChange, autofocus = false }) {
  const quick = [
    ['今日', today],
    ['明日', addDays(today, 1)],
    ['来週', startOfNextWeek(today)],
  ];
  return (
    <div class="field">
      <label class="field-label" for={id}>
        {label}
      </label>
      <input
        id={id}
        class="input input-date"
        type="date"
        autofocus={autofocus}
        min={MIN_DATE_KEY}
        max={MAX_DATE_KEY}
        value={value ?? ''}
        onChange={(e) => {
          const el = e.currentTarget;
          if (el.value === '') {
            if (value !== null) onChange(null);
            return;
          }
          // 年の入力途中（0002 など）や範囲外は保存しない
          if (!el.validity.valid || !isValidDateKey(el.value) || el.value === value) return;
          onChange(el.value);
        }}
      />
      <div class="quick-dates" role="group" aria-label={`${label}をすばやく設定`}>
        {quick.map(([text, date]) => (
          <button key={text} type="button" class={cx('quick-date', value === date && 'is-active')} aria-pressed={value === date} onClick={() => onChange(date)}>
            {text}
          </button>
        ))}
        {value && (
          <button
            type="button"
            class="quick-date"
            onClick={() => {
              onChange(null);
              document.getElementById(id)?.focus(); // このボタンは消えるので、日付の欄へ移す
            }}
            aria-label={`${label}をクリア`}
          >
            クリア
          </button>
        )}
      </div>
    </div>
  );
}
