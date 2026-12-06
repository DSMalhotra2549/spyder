// Day timeline, two tracks (P55, P64, P77): blocks by whether they're accounted for, breaks and away muted, untracked hatched,
// the app track under it (P77: each app or site its own colour, every switch shown), distraction flags above. Hover shows details; clicking a
// session picks it (Today highlights its row in the session log).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { appRuns, appSlot, type DaySummary } from '../../core/aggregate';
import { fmtTime } from '../../core/format';
import { isWorkTag, TAG_LABEL, type Tag } from '../../core/types';
import { CAT_COLOR, CAT_LABEL } from './parts';
import { dur } from './stats';

export const AWAY_LABEL: Record<string, string> = {
  break: 'Break',
  meeting: 'Meeting / call',
  offline_work: 'Offline work',
  not_working: 'Not working',
  working: 'Working',
};

const H = 3_600_000;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

interface Tip {
  x: number;
  y: number;
  lines: string[];
}

/** Each tag's colour (P67, P74, P108); all but Break follow Settings. */
export const TAG_COLOR: Record<Tag, string> = {
  work: 'var(--color-work)',
  nonprod: 'var(--color-nonprod)',
  waste: 'var(--color-waste)',
  break: 'var(--color-break)',
  gym: 'var(--color-gym)',
  food: 'var(--color-food)',
};

/** The colour a block gets everywhere (P67, P74): its tag's colour; a work block not accounted for is grey. */
export function blockColor(x: { tag: Tag; name: string | null }): string {
  return isWorkTag(x.tag) && !x.name ? 'var(--color-open)' : TAG_COLOR[x.tag];
}

/** What a block was spent on, as shown everywhere (P60, P66, P74). A break without an answer of its own reads its tag. */
export const answerText = (x: { kind: string; tag?: Tag; name: string | null }) =>
  !(x.tag ? isWorkTag(x.tag) : x.kind !== 'break') && (x.name === null || x.name === 'Break') ? TAG_LABEL[x.tag ?? 'break'] : (x.name ?? 'Not accounted for');

/** The block's own answer text, for editing: a break stored as just "Break" has none (P66). */
export const ownAnswer = (x: { kind: string; tag?: Tag; name: string | null }) => (!(x.tag ? isWorkTag(x.tag) : x.kind !== 'break') && x.name === 'Break' ? null : x.name);

/** An app's colour on the app track: the user's pick (P79), else its fixed automatic slot (P77). */
export const appColor = (picked: Record<string, string>, key: string, slot: number) => picked[key] ?? `var(--color-app-${slot + 1})`;
/** Dark ink reads on every automatic colour in both themes; a picked colour gets dark or light ink by its lightness. */
function inkFor(color: string): string {
  const m = /^#(..)(..)(..)$/.exec(color);
  if (!m) return '#111114';
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? '#111114' : '#ffffff';
}
/** The hex behind a colour, for the native picker's starting value. */
export const toHex = (color: string) =>
  color.startsWith('var(') ? getComputedStyle(document.documentElement).getPropertyValue(color.slice(4, -1)).trim() || '#808080' : color;
const LEGEND_MAX = 12;

/** The user's app colours (P79), and a setter that saves one. Every user on the page sees a pick at once (P81). */
const APP_COLORS_EVENT = 'spyder:app-colors';
export function useAppColors() {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const latest = useRef<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    let pushed = false;
    const on = (e: Event) => {
      pushed = true;
      const next = (e as CustomEvent<Record<string, string>>).detail;
      latest.current = next;
      setPicked(next);
    };
    window.addEventListener(APP_COLORS_EVENT, on);
    void window.spyder.getSettings().then((s) => {
      if (alive && !pushed) {
        latest.current = s.appColors;
        setPicked(s.appColors);
      }
    });
    return () => {
      alive = false;
      window.removeEventListener(APP_COLORS_EVENT, on);
    };
  }, []);
  const pick = async (key: string, hex: string) => {
    const merged = { ...latest.current, [key]: hex };
    latest.current = merged;
    window.dispatchEvent(new CustomEvent(APP_COLORS_EVENT, { detail: merged }));
    const next = (await window.spyder.setSettings({ appColors: merged })).appColors;
    latest.current = next;
    window.dispatchEvent(new CustomEvent(APP_COLORS_EVENT, { detail: next }));
  };
  return [picked, pick] as const;
}

/** An app's colour square; clicking it opens the native colour picker (P79, P81). */
export function AppSwatch({ appKey, picked, pick }: { appKey: string; picked: Record<string, string>; pick: (key: string, hex: string) => Promise<void> }) {
  const color = appColor(picked, appKey, appSlot(appKey));
  return (
    <span className="relative h-2 w-2 shrink-0 cursor-pointer rounded-[2px]" style={{ background: color }} title={`Pick a colour for ${appKey}`}>
      <input
        type="color"
        data-testid="app-color"
        aria-label={`Colour for ${appKey}`}
        value={toHex(color)}
        onChange={(e) => void pick(appKey, e.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </span>
  );
}

export function Timeline({
  s,
  nowMs,
  compact = false,
  apps = true,
  selected = null,
  onPick,
}: {
  s: DaySummary;
  nowMs: number;
  compact?: boolean;
  /** P85: false shows the thin category strip from before P77 instead of the app track and its legend. */
  apps?: boolean;
  selected?: string | null;
  onPick?: (sessionId: string) => void;
}) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  const [picked, pick] = useAppColors();
  const uid = useId().replace(/:/g, '');

  // Range: work window ±1 h (08:00–20:00 on a day off), widened to whole hours to fit all data.
  const win = s.window;
  let t0 = win ? win.startMs - H : s.dayStartMs + 8 * H;
  let t1 = win ? win.endMs + H : s.dayStartMs + 20 * H;
  const tl = s.timeline;
  for (const b of [...tl.segments, ...tl.away, ...tl.activity, ...s.untracked]) {
    t0 = Math.min(t0, b.startMs);
    t1 = Math.max(t1, b.endMs);
  }
  t0 = Math.max(s.dayStartMs, s.dayStartMs + Math.floor((t0 - s.dayStartMs) / H) * H);
  t1 = Math.min(s.dayEndMs, s.dayStartMs + Math.ceil((t1 - s.dayStartMs) / H) * H);
  const PAD = 18; // room for the first and last hour labels
  const plotW = Math.max(100, width - 2 * PAD);
  const x = (ms: number) => PAD + ((ms - t0) / (t1 - t0)) * plotW;
  const w = (a: number, b: number) => Math.max(1.5, x(b) - x(a));

  const L = compact
    ? { flag: 4, track: { y: 8, h: 20 }, strip: { y: 31, h: 16 }, axis: 64 }
    : apps
      ? { flag: 4, track: { y: 9, h: 30 }, strip: { y: 43, h: 26 }, axis: 86 }
      : { flag: 4, track: { y: 9, h: 30 }, strip: { y: 43, h: 4 }, axis: 64 }; // P85: the thin category strip from before P77
  const runs = useMemo(() => (apps ? appRuns(tl.activity) : []), [apps, tl.activity]);
  const legend = useMemo(() => {
    const byApp = new Map<string, { slot: number; ms: number }>();
    for (const r of runs) byApp.set(r.key, { slot: r.slot, ms: (byApp.get(r.key)?.ms ?? 0) + r.endMs - r.startMs });
    return [...byApp].sort((a, b) => b[1].ms - a[1].ms || a[0].localeCompare(b[0]));
  }, [runs]);
  const height = L.axis + 4;
  const hours: number[] = [];
  for (let t = t0; t <= t1; t += H) hours.push(t);
  const step = Math.ceil(hours.length / Math.max(1, Math.floor(plotW / 52)));

  const show = (e: React.MouseEvent, lines: string[]) => {
    const r = ref.current!.getBoundingClientRect();
    setTip({ x: e.clientX - r.left, y: e.clientY - r.top, lines });
  };
  const span = (a: number, b: number) => `${fmtTime(a)}–${fmtTime(b)} · ${dur((b - a) / 1000)}`;
  const showNow = nowMs >= t0 && nowMs <= t1;
  const { y: ty, h: th } = L.track;

  return (
    <div ref={ref} className="relative" data-testid="timeline" onMouseLeave={() => setTip(null)}>
      <svg width={width} height={height} className="block">
        <defs>
          <pattern id={`un${uid}`} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1={0} y1={0} x2={0} y2={5} stroke="var(--color-faint)" strokeWidth={1.5} opacity={0.6} />
          </pattern>
          <pattern id={`aw${uid}`} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={5} height={5} fill="var(--color-away)" opacity={0.15} />
            <line x1={0} y1={0} x2={0} y2={5} stroke="var(--color-away)" strokeWidth={1.5} opacity={0.7} />
          </pattern>
        </defs>

        {/* Work hours are the lit part of the track. */}
        <rect x={PAD} y={ty} width={plotW} height={th} rx={8} fill="var(--color-surface-2)" opacity={0.45} />
        {win && <rect x={x(win.startMs)} y={ty} width={w(win.startMs, win.endMs)} height={th} rx={8} fill="var(--color-surface-2)" />}
        {apps && <rect x={PAD} y={L.strip.y} width={plotW} height={L.strip.h} rx={8} fill="var(--color-surface-2)" opacity={0.45} />}
        {hours.map((t, i) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={L.strip.y + L.strip.h + 2} y2={L.strip.y + L.strip.h + 6} stroke="var(--color-border-strong)" />
            {i % step === 0 && (
              <text x={x(t)} y={L.axis} fontSize={11} fill="var(--color-faint)" textAnchor="middle" className="tabular">
                {fmtTime(t)}
              </text>
            )}
          </g>
        ))}

        {s.untracked.map((b, i) => (
          <rect
            key={`u${i}`}
            data-block="untracked"
            x={x(b.startMs)}
            y={ty}
            width={w(b.startMs, b.endMs)}
            height={th}
            fill={`url(#un${uid})`}
            onMouseMove={(e) => show(e, ['Untracked', span(b.startMs, b.endMs)])}
          />
        ))}
        {tl.away.map((b, i) => (
          <rect
            key={`w${i}`}
            data-block="away"
            x={x(b.startMs)}
            y={ty}
            width={w(b.startMs, b.endMs)}
            height={th}
            rx={4}
            fill={b.classification === null ? `url(#aw${uid})` : 'var(--color-away)'}
            opacity={b.classification === null ? 1 : 0.35}
            onMouseMove={(e) =>
              show(e, [b.classification ? `Away · ${b.label ?? AWAY_LABEL[b.classification]}` : 'Away (not classified)', span(b.startMs, b.endMs)])
            }
          />
        ))}
        {tl.segments.map((b, i) => {
          const name = answerText(b);
          const isSel = selected === b.sessionId;
          const dim = selected !== null && !isSel;
          const isBreak = !isWorkTag(b.tag);
          return (
            <rect
              key={`s${i}`}
              data-block="session"
              data-session={b.sessionId}
              x={x(b.startMs)}
              y={ty}
              width={w(b.startMs, b.endMs)}
              height={th}
              rx={4}
              fill={blockColor(b)}
              opacity={(isBreak ? 0.4 : 1) * (dim ? 0.35 : 1)}
              stroke={isSel ? 'var(--color-text)' : 'var(--color-bg)'}
              strokeWidth={isSel ? 1.5 : 1}
              className={onPick ? 'cursor-pointer' : undefined}
              onClick={onPick ? () => onPick(b.sessionId) : undefined}
              onMouseMove={(e) => show(e, [name, span(b.startMs, b.endMs)])}
            />
          );
        })}
        {showNow && (
          <line x1={x(nowMs)} x2={x(nowMs)} y1={ty - 3} y2={L.strip.y + L.strip.h + 1} stroke="var(--color-accent)" strokeWidth={1.5} />
        )}

        {runs.map((b, i) => {
          const bw = w(b.startMs, b.endMs);
          const fit = Math.floor((bw - 10) / 6); // ~6 px a character at 11 px
          const label = fit >= b.key.length ? b.key : fit >= 4 ? `${b.key.slice(0, fit - 1)}…` : null;
          return (
            <g key={`a${i}`} onMouseMove={(e) => show(e, [b.key, `${CAT_LABEL[b.category]} · ${span(b.startMs, b.endMs)}`])}>
              <rect
                data-block="app"
                data-key={b.key}
                x={x(b.startMs)}
                y={L.strip.y}
                width={bw > 3 ? bw - 1 : bw}
                height={L.strip.h}
                rx={bw > 8 ? 4 : 0}
                fill={appColor(picked, b.key, b.slot)}
              />
              {label && !compact && (
                <text x={x(b.startMs) + 5} y={L.strip.y + L.strip.h / 2 + 4} fontSize={11} fontWeight={500} fill={inkFor(appColor(picked, b.key, b.slot))} pointerEvents="none">
                  {label}
                </text>
              )}
            </g>
          );
        })}
        {!apps &&
          tl.activity.map((b, i) => (
            <rect
              key={`c${i}`}
              data-block="category"
              x={x(b.startMs)}
              y={L.strip.y}
              width={w(b.startMs, b.endMs)}
              height={L.strip.h}
              fill={CAT_COLOR[b.category]}
              onMouseMove={(e) => show(e, [b.key, `${CAT_LABEL[b.category]} · ${span(b.startMs, b.endMs)}`])}
            />
          ))}
        {s.flags.map((f, i) => (
          <path
            key={`f${i}`}
            data-block="flag"
            d={`M ${x(f.tsMs) - 3.5} ${L.flag - 3} L ${x(f.tsMs) + 3.5} ${L.flag - 3} L ${x(f.tsMs)} ${L.flag + 3} Z`}
            fill="var(--color-red)"
            onMouseMove={(e) => show(e, [`Distracted: ${f.target}`, `${fmtTime(f.tsMs)} · ${dur(f.continuousSec)} straight`])}
          />
        ))}
      </svg>
      {!compact && legend.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 px-[18px] text-[11px] text-muted" data-testid="app-legend">
          {legend.slice(0, LEGEND_MAX).map(([key]) => (
            <label key={key} className="flex max-w-[180px] cursor-pointer items-center gap-1.5 hover:text-text" title={`Pick a colour for ${key}`}>
              <AppSwatch appKey={key} picked={picked} pick={pick} />
              <span className="truncate">{key}</span>
            </label>
          ))}
          {legend.length > LEGEND_MAX && <span className="text-faint">+{legend.length - LEGEND_MAX} more · Settings → App colours</span>}
        </div>
      )}
      {tip && (
        <div
          className="pointer-events-none absolute z-10 rounded-control border border-border bg-surface px-2.5 py-1.5 text-[12px] whitespace-nowrap shadow-pop tabular"
          style={{ left: Math.max(0, Math.min(tip.x + 12, width - 220)), top: tip.y + 14 }}
        >
          {tip.lines.map((l, i) => (
            <div key={i} className={i ? 'text-muted' : 'font-medium'}>
              {l}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
