// Prompt window (#/prompt): accounting for ended blocks (P60, with P70's asks), the sleep card (P106), the midnight card (P98) or the start reminder (P59). DESIGN.md §3.
import clsx from 'clsx';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { fmtTime } from '../../core/format';
import type { AccountBlockVM, AccountVM, ImprovesVM, ReflectVM, ReminderVM, SleepVM } from '../../core/promptView';
import { QUALITY_LABEL, SLEEP_QUALITIES, type SleepQuality } from '../../core/sleep';
import { isWorkTag, type Efficiency, type EngineError, type Tag } from '../../core/types';
import type { BlockAnswer, Ok, PromptWindowState } from '../../preload/api';
import { dur } from '../dashboard/stats';
import { applyGlassTint, CategoryButtons, Segmented } from '../dashboard/parts';
import { AnswerInput, Btn, EfficiencyPicker, inputCls, WrapInput } from '../ui/controls';

export function PromptWindow() {
  const [st, setSt] = useState<PromptWindowState>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    let pushed = false;
    // The glass frame follows Settings → Glass tint (P92). This window lives on hidden, so re-read it with each prompt and on focus.
    const tint = () => void window.spyder.getSettings().then(applyGlassTint).catch(() => undefined);
    const show = (p: PromptWindowState) => {
      setSt(p);
      tint();
    };
    window.addEventListener('focus', tint);
    const off = window.spyder.onPrompt((p) => {
      pushed = true;
      show(p);
    });
    void window.spyder.getPrompt().then((p) => {
      if (alive && !pushed) show(p);
    });
    return () => {
      alive = false;
      off();
      window.removeEventListener('focus', tint);
    };
  }, []);
  // The window's height follows the content.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => void window.spyder.resizePrompt(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={root} className="p-2">
      {st?.view === 'account' && <AccountCard key={st.blocks.map((b) => b.id).join()} p={st} />}
      {st?.view === 'sleep' && <SleepCard key={st.id} p={st} />}
      {st?.view === 'reflect' && <ReflectCard key={st.date} p={st} />}
      {st?.view === 'reminder' && <ReminderCard p={st} />}
    </div>
  );
}

function Card({ color, heading, right, testId, children }: { color: string; heading: string; right?: ReactNode; testId: string; children: ReactNode }) {
  return (
    <div
      data-testid={testId}
      className="flex flex-col gap-3 overflow-hidden rounded-[12px] bg-bg/97 px-5 pt-4 pb-5 shadow-[0_8px_30px_rgba(0,0,0,0.3),0_0_0_1px_var(--color-border)]"
      style={{ borderTop: `2px solid ${color}` }}
    >
      <div className="drag flex items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
        <span className="caps" style={{ color }}>
          {heading}
        </span>
        <span className="no-drag ml-auto text-[11px] text-muted">{right}</span>
      </div>
      {children}
    </div>
  );
}

const errText = (r: Ok | EngineError) => ('error' in r ? r.message : null);
const NEED = 'Say what you did, or pick Break';

function BlockLine({ b, right }: { b: AccountBlockVM; right?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-[12px]">
      <span className="tabular font-medium text-text">{b.range}</span>
      <span className="tabular text-faint">{b.length}</span>
      {b.hint && <span className="min-w-0 truncate text-muted">{b.hint}</span>}
      {right && <span className="ml-auto">{right}</span>}
    </div>
  );
}

/**
 * A row's answer in "Each separately": text, its tag (P66, P108: any tag may have text too), and its efficiency
 * (P75, work and non-productive work only).
 */
type RowAnswer = { text: string; tag: Tag; efficiency: Efficiency | null };

/** P108: the prompt's tags besides Work, one button each; Gym and Food are set on Today (P74). */
const OTHER_TAGS: { tag: Tag; label: string; short: string }[] = [
  { tag: 'nonprod', label: 'Non-productive', short: 'Non-prod' },
  { tag: 'waste', label: 'Time waste', short: 'Waste' },
  { tag: 'break', label: 'Break', short: 'Break' },
];

/** "What did you do?" for every ended, unanswered block of today (P60). */
function AccountCard({ p }: { p: AccountVM }) {
  const many = p.blocks.length > 1;
  const [mode, setMode] = useState<'all' | 'each'>('all');
  const [text, setText] = useState('');
  const [efficiency, setEfficiency] = useState<Efficiency | null>(null);
  const [rows, setRows] = useState<Record<string, RowAnswer>>({});
  const [error, setError] = useState<string | null>(null);

  const send = async (answers: BlockAnswer[]) => {
    if (!answers.length) return setError(NEED);
    setError(errText(await window.spyder.answerBlocks(answers)));
  };
  // Each button saves with its tag (P108), keeping any typed text (P66); work and non-productive work need text and keep the efficiency (P75).
  const all = (answer: string, tag: Tag) => {
    if (isWorkTag(tag) && !answer.trim()) return setError(NEED);
    void send(p.blocks.map((b) => ({ id: b.id, answer: answer.trim() || null, tag, ...(isWorkTag(tag) && efficiency !== null && { efficiency }) })));
  };
  const emptyRow: RowAnswer = { text: '', tag: 'work', efficiency: null };
  const row = (id: string): RowAnswer => rows[id] ?? emptyRow;
  const setRow = (id: string, r: Partial<RowAnswer>) => setRows((all) => ({ ...all, [id]: { ...(all[id] ?? emptyRow), ...r } }));
  // Rows left empty stay pending for later.
  const saveEach = () =>
    void send(
      p.blocks.flatMap((b): BlockAnswer[] => {
        const r = row(b.id);
        if (!isWorkTag(r.tag)) return [{ id: b.id, answer: r.text.trim() || null, tag: r.tag }];
        return r.text.trim() ? [{ id: b.id, answer: r.text, tag: r.tag, ...(r.efficiency !== null && { efficiency: r.efficiency }) }] : [];
      }),
    );

  const keepWorking = p.canContinue && (
    <button type="button" data-testid="account-keep-working" className="text-accent hover:underline" onClick={() => void window.spyder.keepWorking()}>
      Keep working
    </button>
  );

  return (
    <Card testId="prompt-account" color="var(--color-accent)" heading={p.heading} right={keepWorking}>
      <div className="text-[15px] font-semibold text-text">{p.title}</div>
      {!many && <BlockLine b={p.blocks[0]} />}
      {many && (
        <Segmented
          testId="account-mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'all', label: 'One answer for all' },
            { value: 'each', label: 'Each separately' },
          ]}
        />
      )}
      {many && mode === 'all' && (
        <div className="flex max-h-28 flex-col gap-1 overflow-y-auto">
          {p.blocks.map((b) => (
            <BlockLine key={b.id} b={b} />
          ))}
        </div>
      )}
      {!many || mode === 'all' ? (
        <>
          <AnswerInput value={text} onChange={setText} onEnter={() => all(text, 'work')} autoFocus />
          <EfficiencyPicker label="Efficiency" value={efficiency} onChange={setEfficiency} testId="account-efficiency" />
          <div className="flex flex-wrap items-center gap-2">
            <Btn pill variant="primary" data-testid="account-save" onClick={() => all(text, 'work')}>
              Work
            </Btn>
            {OTHER_TAGS.map((t) => (
              <Btn key={t.tag} pill data-testid={`account-${t.tag}`} onClick={() => all(text, t.tag)}>
                {t.label}
              </Btn>
            ))}
            {p.lastAnswer && (
              <Btn pill variant="ghost" data-testid="account-same" title="Same as last" onClick={() => all(p.lastAnswer ?? '', 'work')}>
                <span className="max-w-[180px] truncate">Same: {p.lastAnswer}</span>
              </Btn>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex max-h-[260px] flex-col gap-2.5 overflow-y-auto pr-1">
            {p.blocks.map((b, i) => (
              <div key={b.id} data-testid="account-row" className="flex flex-col gap-1">
                <BlockLine
                  b={b}
                  right={
                    isWorkTag(row(b.id).tag) && (
                      <EfficiencyPicker value={row(b.id).efficiency} onChange={(e) => setRow(b.id, { efficiency: e })} testId="account-row-efficiency" />
                    )
                  }
                />
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <AnswerInput value={row(b.id).text} onChange={(v) => setRow(b.id, { text: v })} onEnter={saveEach} autoFocus={i === 0} />
                  </div>
                  {/* P108: one toggle per tag; none picked is Work. */}
                  {OTHER_TAGS.map((t) => (
                    <Btn
                      key={t.tag}
                      size="sm"
                      variant={row(b.id).tag === t.tag ? 'outline' : 'secondary'}
                      data-testid={`account-row-${t.tag}`}
                      title={t.label}
                      onClick={() => setRow(b.id, { tag: row(b.id).tag === t.tag ? 'work' : t.tag })}
                    >
                      {t.short}
                    </Btn>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Btn pill variant="primary" data-testid="account-save" onClick={saveEach}>
              Save
            </Btn>
            <span className="text-[11px] text-muted">Blocks left empty stay for later.</span>
          </div>
        </>
      )}
      {error && <div className="text-[12px] text-red">{error}</div>}
      <Improves v={p.improves} />
      <Asks p={p} />
    </Card>
  );
}

/** P70: apps and sites these blocks used that still want the user's label. Optional: answering the block doesn't wait. */
function Asks({ p }: { p: AccountVM }) {
  const [done, setDone] = useState<string[]>([]);
  const asks = p.asks.filter((a) => !done.includes(a.key));
  if (!asks.length) return null;
  return (
    <div data-testid="prompt-asks" className="flex flex-col gap-2 border-t border-border pt-3">
      <span className="caps text-muted">{p.askTitle}</span>
      {asks.map((a) => (
        <div key={a.key} data-testid="ask-row" className="flex flex-col gap-1">
          <div className="flex min-w-0 items-baseline gap-2 text-[12px]">
            <span className="truncate text-text">{a.key}</span>
            <span className="tabular shrink-0 text-faint">{dur(a.sec)}</span>
          </div>
          <CategoryButtons
            size="sm"
            current={a.category}
            onPick={(c) => {
              setDone((d) => [...d, a.key]);
              void window.spyder.saveRule({ ...a.ruleTarget, category: c });
            }}
          />
        </div>
      ))}
    </div>
  );
}

/** `HH:MM` from an `<input type="time">` as minutes of the day. */
const minOf = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

/** P106: after 4 h or more off, when the user went to sleep and got up (starting from when the computer was off), and how well. */
function SleepCard({ p }: { p: SleepVM }) {
  const [bed, setBed] = useState(fmtTime(p.offStartMs));
  const [wake, setWake] = useState(fmtTime(p.offEndMs));
  const [quality, setQuality] = useState<SleepQuality | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async (save: boolean) => {
    if (save && (!bed || !wake)) return setError('Pick when you went to sleep and got up');
    setError(errText(await window.spyder.saveSleep(p.id, save ? { bedMin: minOf(bed), wakeMin: minOf(wake), quality } : null)));
  };
  const time = (label: string, testId: string, value: string, set: (v: string) => void) => (
    <label className="flex flex-col gap-1">
      <span className="caps text-muted">{label}</span>
      <input type="time" data-testid={testId} className={inputCls} value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );
  return (
    <Card testId="prompt-sleep" color="var(--color-accent)" heading={p.heading} right={p.body}>
      <div className="text-[15px] font-semibold text-text">{p.title}</div>
      <div className="flex gap-3">
        {time('Went to sleep', 'sleep-bed', bed, setBed)}
        {time('Got up', 'sleep-wake', wake, setWake)}
      </div>
      <div className="flex items-center gap-2">
        <span className="caps text-muted">Quality</span>
        <div data-testid="sleep-quality" role="group" aria-label="Sleep quality" className="inline-flex rounded-control bg-surface-2 p-0.5">
          {SLEEP_QUALITIES.map((q) => (
            <button
              key={q}
              type="button"
              data-value={q}
              aria-pressed={q === quality}
              onClick={() => setQuality(q === quality ? null : q)}
              className={clsx('h-6 rounded-chip px-2 text-[12px] font-medium', q === quality ? 'bg-accent text-on-accent' : 'text-muted hover:text-text')}
            >
              {QUALITY_LABEL[q]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Btn pill variant="primary" data-testid="sleep-save" onClick={() => void send(true)}>
          Save
        </Btn>
        <Btn pill data-testid="sleep-skip" onClick={() => void send(false)}>
          Skip
        </Btn>
      </div>
      {error && <div className="text-[12px] text-red">{error}</div>}
    </Card>
  );
}

const cleanLines = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);

/** P98: after a day ends, its wins and how I'll improve. Both optional: until something changes, the button skips. */
function ReflectCard({ p }: { p: ReflectVM }) {
  const [wins, setWins] = useState(p.wins.length ? p.wins : ['']);
  const [improves, setImproves] = useState(p.improves.length ? p.improves : ['']);
  const [error, setError] = useState<string | null>(null);
  const lists = { win: cleanLines(wins), improve: cleanLines(improves) };
  const changed = JSON.stringify(lists) !== JSON.stringify({ win: p.wins, improve: p.improves });
  const done = async () => setError(errText(await window.spyder.saveReflection(p.date, changed ? lists : null)));
  return (
    <Card testId="prompt-reflect" color="var(--color-green)" heading={p.heading}>
      <div className="text-[15px] font-semibold text-text">{p.title}</div>
      {/* P100: the lists scroll once the window reaches its tallest. */}
      <div className="flex max-h-[520px] flex-col gap-3 overflow-y-auto">
        <Lines label="Wins" testId="reflect-win" values={wins} onChange={setWins} placeholder="Something that went well" autoFocus />
        <Lines label="How I'll improve" testId="reflect-improve" values={improves} onChange={setImproves} placeholder="One thing to do differently" />
      </div>
      <div className="flex items-center gap-2">
        <Btn pill variant={changed ? 'primary' : 'secondary'} data-testid="reflect-done" onClick={() => void done()}>
          {changed ? 'Save' : 'Skip'}
        </Btn>
      </div>
      {error && <div className="text-[12px] text-red">{error}</div>}
    </Card>
  );
}

/** P100: up to this many lines a section. */
const MAX_LINES = 10;

/** One line per item: Enter or + Add adds a line (up to 10), Backspace on an empty line removes it. */
function Lines(props: { label: string; testId: string; values: string[]; onChange: (v: string[]) => void; placeholder: string; autoFocus?: boolean }) {
  const { values, onChange } = props;
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (focus !== null) refs.current[focus]?.focus();
  }, [focus, values.length]);
  const full = values.length >= MAX_LINES;
  const addAfter = (i: number) => {
    if (full) return;
    onChange([...values.slice(0, i + 1), '', ...values.slice(i + 1)]);
    setFocus(i + 1);
  };
  return (
    <div data-testid={props.testId} className="flex flex-col gap-1">
      <span className="caps text-muted">{props.label}</span>
      {values.map((v, i) => (
        <div key={i} className="flex items-start gap-2">
          <span className="pt-[7px] text-[13px] leading-[18px] text-faint">•</span>
          <WrapInput
            inputRef={(el) => {
              refs.current[i] = el;
            }}
            data-testid="reflect-line"
            value={v}
            placeholder={props.placeholder}
            autoFocus={props.autoFocus && i === 0}
            onChange={(t) => onChange(values.map((x, j) => (j === i ? t : x)))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault(); // never a line break (P101)
              if (e.key === 'Enter' && v.trim()) {
                addAfter(i);
              } else if (e.key === 'Backspace' && !v && values.length > 1) {
                e.preventDefault();
                onChange(values.filter((_, j) => j !== i));
                setFocus(Math.max(0, i - 1));
              }
            }}
            className="min-h-8 min-w-0 flex-1 rounded-control border border-transparent bg-transparent px-2 py-[6px] text-[13px] text-text outline-none placeholder:text-faint hover:border-border focus:border-accent focus:bg-surface-2"
          />
        </div>
      ))}
      {!full && (
        <button type="button" data-testid="reflect-add" onClick={() => addAfter(values.length - 1)} className="h-7 self-start px-2 text-[12px] text-muted hover:text-text">
          + Add
        </button>
      )}
    </div>
  );
}

/** P99: what the user said they'd improve on the last day, until the first block of today is answered. */
function Improves({ v }: { v: ImprovesVM | null }) {
  if (!v) return null;
  return (
    <div data-testid="prompt-improves" className="flex flex-col gap-1 border-t border-border pt-3">
      <span className="caps text-muted">{v.title}</span>
      {v.items.map((t, i) => (
        <div key={i} className="flex gap-2 text-[13px] text-text">
          <span className="text-faint">•</span>
          <span className="min-w-0 break-words">{t}</span>
        </div>
      ))}
    </div>
  );
}

/** Work hours with no loop running (P59). */
function ReminderCard({ p }: { p: ReminderVM }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Card testId="prompt-reminder" color="var(--color-away)" heading={p.heading}>
      <div className="text-[15px] font-semibold text-text">{p.title}</div>
      <div className="text-[13px] text-muted">{p.body}</div>
      <div className="flex items-center gap-2">
        <Btn pill variant="primary" autoFocus data-testid="reminder-start" onClick={() => void window.spyder.start(p.lengthSec).then((r) => setError(errText(r)))}>
          Start
        </Btn>
        <Btn pill data-testid="reminder-later" onClick={() => void window.spyder.dismissReminder()}>
          Not now
        </Btn>
      </div>
      {error && <div className="text-[12px] text-red">{error}</div>}
      <Improves v={p.improves} />
    </Card>
  );
}
