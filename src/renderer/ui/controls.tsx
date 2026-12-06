// Shared controls (design/DESIGN.md §2–3).
import clsx from 'clsx';
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { joinTasks, splitTasks } from '../../core/tasks';
import { EFFICIENCIES, type Efficiency } from '../../core/types';

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';

export function Btn({
  variant = 'secondary',
  pill = false,
  size = 'md',
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; pill?: boolean; size?: 'sm' | 'md'; children: ReactNode }) {
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        'no-drag inline-flex items-center justify-center gap-1.5 border font-medium whitespace-nowrap transition-colors duration-100 disabled:cursor-default disabled:opacity-45',
        pill ? 'h-[34px] rounded-pill px-4 text-[13px]' : size === 'sm' ? 'h-7 rounded-control px-2.5 text-[12px]' : 'h-8 rounded-control px-3 text-[13px]',
        variant === 'primary' && 'border-transparent bg-accent text-on-accent enabled:hover:bg-accent-hover',
        variant === 'secondary' && 'border-border bg-surface text-text enabled:hover:border-border-strong enabled:hover:bg-surface-2',
        variant === 'outline' && 'border-accent/40 bg-accent/10 text-text enabled:hover:bg-accent/15',
        variant === 'ghost' && 'border-transparent bg-transparent text-muted enabled:hover:bg-surface-2 enabled:hover:text-text',
        variant === 'danger' && 'border-transparent bg-transparent text-red enabled:hover:bg-red/10',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** P75: how efficient a work block was, 25/50/75/100%. Optional: clicking the picked one clears it. */
export function EfficiencyPicker({
  value,
  onChange,
  testId = 'efficiency',
  label,
}: {
  value: Efficiency | null;
  onChange: (v: Efficiency | null) => void;
  testId?: string;
  label?: string;
}) {
  return (
    <div className="no-drag flex shrink-0 items-center gap-2">
      {label && <span className="caps text-muted">{label}</span>}
      <div data-testid={testId} role="group" aria-label="Efficiency" className="inline-flex rounded-control bg-surface-2 p-0.5">
        {EFFICIENCIES.map((e) => (
          <button
            key={e}
            type="button"
            data-value={e}
            aria-pressed={e === value}
            title={e === value ? 'Clear the efficiency' : `${e}% efficient`}
            onClick={() => onChange(e === value ? null : e)}
            className={clsx(
              'h-6 rounded-chip px-2 text-[12px] font-medium tabular',
              e === value ? 'bg-accent text-on-accent' : 'text-muted hover:text-text',
            )}
          >
            {e}%
          </button>
        ))}
      </div>
    </div>
  );
}

export const inputCls =
  'no-drag h-8 rounded-control border border-border bg-surface px-2.5 text-[13px] text-text outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/20';

type AnswerProps = {
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
};

const toLines = (v: string) => {
  const t = splitTasks(v);
  return t.length > 1 ? t : [v];
};

/**
 * A block's free-text answer (P60). P105: `+` adds another task on its own line, `×` (or Backspace on an empty line)
 * removes one; the value is the tasks joined by ` + `, so callers still deal in one answer.
 */
let nextTaskKey = 0;
const wrapTasks = (ls: string[]) => ls.map((text) => ({ key: ++nextTaskKey, text }));

export function AnswerInput({ value, onChange, onEnter, placeholder = 'What did you do?', autoFocus }: AnswerProps) {
  const [items, setItems] = useState(() => wrapTasks(toLines(value)));
  const [focus, setFocus] = useState<{ key: number; seq: number } | null>(null);
  const [seen, setSeen] = useState(value);
  const joined = (ls: { text: string }[]) => (ls.length > 1 ? joinTasks(ls.map((x) => x.text)) : ls[0].text);
  // Follow a value set from outside (a suggestion, Same as last, a reset after saving).
  if (value !== seen) {
    setSeen(value);
    if (value !== joined(items)) setItems(wrapTasks(toLines(value)));
  }
  const emit = (ls: { key: number; text: string }[], focusKey: number | null = null) => {
    setItems(ls);
    if (focusKey !== null) setFocus((prev) => ({ key: focusKey, seq: (prev?.seq ?? 0) + 1 }));
    setSeen(joined(ls));
    onChange(joined(ls));
  };
  const btn = 'no-drag flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-border text-[15px] text-muted outline-none hover:border-border-strong hover:text-text';
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item, i) => (
        <div key={item.key} className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <TaskInput
              value={item.text}
              onChange={(v) => emit(items.map((x, j) => (j === i ? { ...x, text: v } : x)))}
              onEnter={onEnter}
              onBackspaceEmpty={
                items.length > 1
                  ? () => {
                      const next = items.filter((_, j) => j !== i);
                      emit(next, next[Math.max(0, i - 1)].key);
                    }
                  : undefined
              }
              placeholder={i === 0 ? placeholder : 'Another task'}
              label={i === 0 ? 'Answer' : `Task ${i + 1}`}
              autoFocus={i === 0 && autoFocus}
              focusSeq={focus?.key === item.key ? focus.seq : 0}
            />
          </div>
          {i === items.length - 1 ? (
            <button
              type="button"
              data-testid="task-add"
              title="Add another task"
              aria-label="Add another task"
              className={btn}
              onClick={() => {
                const added = { key: ++nextTaskKey, text: '' };
                emit([...items, added], added.key);
              }}
            >
              +
            </button>
          ) : (
            <button
              type="button"
              data-testid="task-remove"
              title="Remove this task"
              aria-label="Remove this task"
              className={btn}
              onClick={() => emit(items.filter((_, j) => j !== i))}
            >
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** One task's line, with earlier answers as autocomplete (P60). */
function TaskInput({
  value,
  onChange,
  onEnter,
  onBackspaceEmpty,
  placeholder,
  label,
  autoFocus,
  focusSeq,
}: Omit<AnswerProps, 'placeholder'> & { placeholder: string; label: string; onBackspaceEmpty?: () => void; focusSeq: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (focusSeq > 0) ref.current?.focus();
  }, [focusSeq]);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const [items, setItems] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const seq = useRef(0);
  const suggest = (v: string) => {
    const n = ++seq.current;
    if (!v.trim()) return setItems([]);
    void window.spyder.answerSuggestions(v).then((r) => {
      if (n === seq.current) setItems(r.filter((x) => x.toLowerCase() !== v.toLowerCase()));
    });
  };
  const show = open && items.length > 0;
  return (
    <div className="relative">
      <input
        className={clsx(inputCls, 'w-full')}
        ref={ref}
        role="combobox"
        aria-expanded={show}
        aria-autocomplete="list"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-label={label}
        onChange={(e) => {
          onChange(e.target.value);
          suggest(e.target.value);
          setOpen(true);
          setHi(-1);
        }}
        onFocus={() => {
          clearTimeout(blurTimer.current);
          setOpen(true);
        }}
        onBlur={() => {
          clearTimeout(blurTimer.current);
          blurTimer.current = setTimeout(() => setOpen(false), 120);
        }}
        onKeyDown={(e) => {
          if (show && e.key === 'ArrowDown') {
            e.preventDefault();
            setHi((h) => Math.min(items.length - 1, h + 1));
          } else if (show && e.key === 'ArrowUp') {
            e.preventDefault();
            setHi((h) => Math.max(-1, h - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (show && hi >= 0) {
              onChange(items[hi]);
              setItems([]);
              setOpen(false);
            } else onEnter?.();
          } else if (e.key === 'Backspace' && !value && onBackspaceEmpty) {
            e.preventDefault();
            onBackspaceEmpty();
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {show && (
        <div role="listbox" className="absolute top-[36px] right-0 left-0 z-10 overflow-hidden rounded-control border border-border bg-surface py-1 shadow-pop">
          {items.map((it, i) => (
            <div
              key={it}
              role="option"
              aria-selected={i === hi}
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(it);
                setItems([]);
                setOpen(false);
              }}
              className={clsx('flex h-[30px] cursor-default items-center px-2.5 text-[13px]', i === hi && 'bg-surface-2')}
            >
              <b>{it.slice(0, value.length)}</b>
              <span className="text-muted">{it.slice(value.length)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * P101: one line of text that wraps and grows instead of cutting off (a win or an improvement). A textarea without
 * newlines: Enter is left to the caller, and pasted line breaks become spaces.
 */
export function WrapInput({
  value,
  onChange,
  inputRef,
  className,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (v: string) => void;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
}) {
  const el = useRef<HTMLTextAreaElement | null>(null);
  const fit = () => {
    const t = el.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`;
  };
  useLayoutEffect(fit, [value]);
  // The width can change (the dashboard window), and with it the wrapping.
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    const ro = new ResizeObserver(fit);
    ro.observe(t);
    return () => ro.disconnect();
  }, []);
  return (
    <textarea
      {...rest}
      ref={(t) => {
        el.current = t;
        inputRef?.(t);
      }}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, ' '))}
      className={clsx('block resize-none overflow-hidden leading-[18px] break-words', className)}
    />
  );
}
