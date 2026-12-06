// IPC contract (plan §11). Channels are `spyder:<method>`. Later phases add the remaining data handlers.
import { app, dialog, ipcMain, shell } from 'electron';
import { join, parse } from 'node:path';
import type { Rule } from '../core/categorize';
import { cleanSettings, type ScheduleRow } from '../core/settings';
import type { DayOverride } from '../core/schedule';
import type { TitlePattern } from '../core/titlePatterns';
import { isEfficiency, TAGS, type Efficiency, type EngineError, type Tag } from '../core/types';
import type { BlockAnswer } from '../preload/api';
import { appIcons } from './appIcons';
import { applyAutostart } from './autostart';
import type { AppCtx } from './context';
import * as repo from './db/repo';
import { exportRange } from './export';
import type { EngineHost } from './engineHost';
import { registerHotkey } from './hotkey';
import * as report from './report';
import { dateKey } from '../core/schedule';
import { loadSettings, saveSettings } from './settings';
import { BlockEditor } from './blockEdit';
import { applyStyle, applyTheme } from './theme';
import { isAppUrl } from './paths';
import type { SleepAnswer } from './sleep';
import { hideWidget, minimizeWidget, openDashboard, resizePrompt, setWidgetClickThrough, showWidget } from './windows';

const documentsDir = () => app.getPath('documents');
const result = (err: EngineError | null) => err ?? { ok: true as const };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: unknown): v is string => typeof v === 'string' && DATE_RE.test(v);
const MATCH_TYPES: readonly Rule['matchType'][] = ['app', 'domain', 'title'];
const CATEGORIES: readonly Rule['category'][] = ['productive', 'neutral', 'distracting'];
const PATTERN_MATCHES: readonly TitlePattern['match'][] = ['suffix', 'prefix', 'contains'];

export interface IpcHooks {
  /** The tracker re-reads title patterns after one changes. */
  titlePatternsChanged: () => void;
}

export function registerIpc(ctx: AppCtx, host: EngineHost, hooks: IpcHooks): void {
  const h = (method: string, fn: (...args: never[]) => unknown) =>
    ipcMain.handle(`spyder:${method}`, (e, ...args: unknown[]) => {
      if (!isAppUrl(e.senderFrame?.url)) throw new Error('IPC from a page that is not Spyder');
      return (fn as (...a: unknown[]) => unknown)(...args);
    });
  /** Workbooks this run exported: the only paths showInFolder will reveal. */
  const exported = new Set<string>();

  // Settings
  h('getSettings', () => ({ ...ctx.settings, hotkeyOk: ctx.hotkeyOk, dataDir: ctx.dataDir, today: dateKey(ctx.clock.now()) }));
  h('setSettings', (raw: Record<string, unknown>) => {
    const partial = cleanSettings(raw);
    saveSettings(ctx.db, partial);
    ctx.settings = loadSettings(ctx.db);
    if ('hotkey' in partial) registerHotkey(ctx);
    if ('autostart' in partial) applyAutostart(ctx);
    if ('theme' in partial) applyTheme(ctx);
    if ('font' in partial || 'accentColor' in partial) applyStyle(ctx);
    if ('goalSec' in partial || 'appPercentScope' in partial) host.reloadRules();
    if (partial.blockLengthSec !== undefined) host.setLength(partial.blockLengthSec);
    if (partial.trackFromStartup && !host.state.loop) host.start(ctx.settings.blockLengthSec); // P76
    host.push();
    return { ...ctx.settings, hotkeyOk: ctx.hotkeyOk, dataDir: ctx.dataDir, today: dateKey(ctx.clock.now()) };
  });
  h('getSchedule', () => ({ rows: repo.loadSchedule(ctx.db).sort((a, b) => a.weekday - b.weekday), overrides: Object.fromEntries(repo.loadOverrides(ctx.db)) }));
  h('setSchedule', (rows: ScheduleRow[]) => {
    if (!Array.isArray(rows)) return;
    repo.saveSchedule(ctx.db, rows.filter((r) => r && Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday <= 6 && Number.isFinite(r.startMin) && Number.isFinite(r.endMin) && r.startMin >= 0 && r.endMin <= 1440 && r.startMin < r.endMin));
    host.scheduleChanged();
  });
  h('setDayOverride', (date: string, o: Omit<DayOverride, 'date'> | null) => {
    if (!isDate(date)) return;
    if (o) {
      if (!(Number.isFinite(o.startMin) && Number.isFinite(o.endMin) && o.startMin >= 0 && o.endMin <= 1440 && o.startMin < o.endMin)) return;
      repo.upsertOverride(ctx.db, { ...o, date });
    } else repo.deleteOverride(ctx.db, date);
    host.scheduleChanged();
  });
  h('openDataFolder', () => shell.openPath(ctx.dataDir));

  // Export (P28): one .xlsx, plus the same sheets as CSVs in a folder next to it.
  h('exportData', async (o: { from: string; to: string; xlsxPath?: string; csvDir?: string }) => {
    const ok = /^\d{4}-\d{2}-\d{2}$/;
    if (!ok.test(o.from) || !ok.test(o.to) || o.from > o.to) return { error: 'range' as const };
    // Only the e2e tests pass paths; the app always asks.
    let xlsxPath = ctx.debug ? (o.xlsxPath ?? process.env.SPYDER_EXPORT_PATH) : undefined;
    if (!xlsxPath) {
      const parent = ctx.dashboard ?? undefined;
      const opts = {
        title: 'Export to Excel',
        defaultPath: join(documentsDir(), `Spyder ${o.from} to ${o.to}.xlsx`),
        filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }],
      };
      const r = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
      if (r.canceled || !r.filePath) return { canceled: true as const };
      xlsxPath = r.filePath;
    }
    const p = parse(xlsxPath);
    const csvDir = (ctx.debug ? o.csvDir : undefined) ?? join(p.dir, `${p.name} (CSV)`);
    await exportRange(ctx.db, { from: o.from, to: o.to, xlsxPath, csvDir }, ctx.clock.now(), ctx.settings);
    exported.add(xlsxPath);
    return { ok: true as const, xlsxPath, csvDir };
  });
  h('showInFolder', (path: string) => {
    if (!exported.has(path)) throw new Error('Only an exported workbook can be shown');
    shell.showItemInFolder(path);
  });

  // The block loop (P58–P62)
  h('getWidget', () => host.widget());
  h('start', (lengthSec: number) => host.start(lengthSec));
  h('stop', () => result(host.dispatch({ type: 'STOP' })));
  h('setBlockLength', (lengthSec: number) => host.setLength(lengthSec));
  h('dismissReminder', () => result(host.dispatch({ type: 'DISMISS_REMINDER' })));
  h('keepWorking', () => result(host.dispatch({ type: 'KEEP_WORKING' })));
  h('answerBlocks', (answers: BlockAnswer[]) => (Array.isArray(answers) ? host.answer(answers) : { error: 'invalid', message: 'Pick a block' }));
  h('answerSuggestions', (prefix: string) => repo.answerSuggestions(ctx.db, typeof prefix === 'string' ? prefix : ''));
  h('getPrompt', () => host.promptState());
  h('saveSleep', (id: string, a: SleepAnswer | null) => host.saveSleep(id, a));
  h('saveReflection', (date: string, lists: { win: string[]; improve: string[] } | null) => host.saveReflection(date, lists));

  // Editing blocks after the fact (P64)
  const editor = new BlockEditor(ctx, host);
  h('deleteBlocks', (ids: string[]) => editor.delete(ids));
  h('mergeBlocks', (ids: string[], answer: string | null) => editor.merge(ids, answer));
  h('mergeRepeats', (date: string) => (isDate(date) ? editor.mergeRepeats(date) : { error: 'invalid', message: 'Pick a day' }));
  h('unmergeBlock', (id: string) => editor.unmerge(id));
  h('fillUntracked', (startMs: number, endMs: number, answer: string | null, tag: Tag) =>
    TAGS.includes(tag) ? editor.fill(startMs, endMs, answer, tag) : { error: 'invalid', message: 'Pick a tag' },
  );
  h('tagBlocks', (ids: string[], tag: Tag) => (TAGS.includes(tag) ? editor.tag(ids, tag) : { error: 'invalid', message: 'Pick a tag' }));
  h('rateBlocks', (ids: string[], efficiency: Efficiency | null) =>
    efficiency === null || isEfficiency(efficiency) ? editor.rate(ids, efficiency) : { error: 'invalid', message: 'Pick 25, 50, 75 or 100%' },
  );
  h('undoEdit', (undoId: string) => editor.undo(undoId));

  // Data
  h('getDay', (date?: string) => report.dayVM(ctx.db, isDate(date) ? date : undefined, ctx.clock.now(), ctx.settings));
  h('getRange', (from: string, to: string) => {
    const today = dateKey(ctx.clock.now());
    const f = isDate(from) ? from : today;
    const t = isDate(to) ? to : f;
    return report.rangeVM(ctx.db, f, t, ctx.clock.now(), ctx.settings);
  });
  h('listToAsk', () => report.listToAsk(ctx.db));
  h('appIcons', (exes: string[]) => appIcons(ctx.db, Array.isArray(exes) ? exes.filter((x) => typeof x === 'string') : []));
  h('listRules', () => repo.listRules(ctx.db));
  h('saveRule', (r: { id?: string; matchType: Rule['matchType']; pattern: string; category: Rule['category'] }) => {
    if (!r || typeof r.pattern !== 'string' || !MATCH_TYPES.includes(r.matchType) || !CATEGORIES.includes(r.category)) return;
    repo.saveRule(ctx.db, r, ctx.clock.now());
    host.reloadRules();
  });
  h('deleteRule', (id: string) => {
    if (typeof id !== 'string') return;
    repo.deleteRule(ctx.db, id);
    host.reloadRules();
  });
  h('listTitlePatterns', () => repo.listTitlePatternRows(ctx.db));
  h('saveTitlePattern', (p: TitlePattern & { id?: string }) => {
    if (!p || typeof p.pattern !== 'string' || typeof p.domain !== 'string' || !PATTERN_MATCHES.includes(p.match)) return;
    repo.saveTitlePattern(ctx.db, p);
    hooks.titlePatternsChanged();
    host.reloadRules();
  });
  h('deleteTitlePattern', (id: string) => {
    if (typeof id !== 'string') return;
    repo.deleteTitlePattern(ctx.db, id);
    hooks.titlePatternsChanged();
    host.reloadRules();
  });

  // Review
  h('getReview', (date?: string) => report.reviewVM(ctx.db, isDate(date) ? date : undefined, ctx.clock.now(), ctx.settings));
  // P98: the midnight card follows what the review already has.
  h('saveReviewItem', (it: Parameters<typeof report.saveReviewItem>[1]) => {
    if (!it || !isDate(it.date) || (it.kind !== 'win' && it.kind !== 'improve') || typeof it.text !== 'string') throw new Error('Invalid review item');
    const r = report.saveReviewItem(ctx.db, it, ctx.clock.now());
    host.dataChanged();
    return r;
  });
  h('deleteReviewItem', (id: string) => {
    if (typeof id !== 'string') return;
    report.deleteReviewItem(ctx.db, id);
    host.dataChanged();
  });
  h('completeReview', (date: string) => (isDate(date) ? report.completeReview(ctx.db, date, ctx.clock.now(), ctx.settings) : { error: 'leftovers' as const, count: 0 }));
  h('listKpis', () => report.listKpis(ctx.db));
  h('saveKpi', (k: Parameters<typeof report.saveKpi>[1]) => {
    if (!k || typeof k.name !== 'string' || !k.name.trim()) throw new Error('Invalid KPI');
    return report.saveKpi(ctx.db, k);
  });
  h('setKpiValue', (date: string, kpiId: string, value: number | null) => {
    if (!isDate(date) || typeof kpiId !== 'string') return;
    report.setKpiValue(ctx.db, date, kpiId, value);
  });

  // Windows
  h('hideWidget', () => hideWidget(ctx));
  h('minimizeWidget', () => minimizeWidget(ctx));
  h('setWidgetClickThrough', (on: boolean) => setWidgetClickThrough(ctx, on === true));
  h('showWidget', () => showWidget(ctx));
  h('openDashboard', (route?: string) => openDashboard(ctx, route));
  h('resizePrompt', (height: number) => resizePrompt(ctx, height));
}
