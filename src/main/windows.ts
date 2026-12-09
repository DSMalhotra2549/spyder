import { BrowserWindow, powerMonitor, screen } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { helperPath } from './capture/chromeUrl';
import type { AppCtx } from './context';
import { rendererUrl } from './paths';
import { saveSettings } from './settings';
import { applyStyleTo, titleBarOverlay } from './theme';

/**
 * e2e only (SPYDER_QUIET with SPYDER_DEBUG): windows are invisible, click-through and never take focus, and no
 * system toasts show, so a test run doesn't take over the screen. Playwright drives the pages without OS focus.
 */
export const QUIET = process.env.SPYDER_DEBUG === '1' && process.env.SPYDER_QUIET === '1';

/** The bar (P49): 512 × 34 plus an 8 px margin on every side (design/DESIGN.md §2). */
export const WIDGET_SIZE = { width: 528, height: 50 } as const;

/** Prompt card is 420 wide plus an 8 px shadow margin each side (DESIGN.md §3). */
export const PROMPT_WIDTH = 436;

const webPreferences = () => ({
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  // The widget plays the ring and the prompt must update while unfocused.
  backgroundThrottling: false,
});

function load(ctx: AppCtx, win: BrowserWindow, hash: string): void {
  win.webContents.on('did-finish-load', () => void applyStyleTo(ctx, win)); // P78, P93
  const r = rendererUrl(hash);
  if (r.url) void win.loadURL(r.url);
  else void win.loadFile(r.file!, { hash: r.hash });
}

/** Top-center of the primary display, or the saved position if it's still on a connected display. */
export function widgetPosition(
  saved: { x: number; y: number } | null,
  size: { width: number; height: number },
): { x: number; y: number } {
  if (saved) {
    const d = screen.getDisplayMatching({ ...saved, ...size });
    const a = d.workArea;
    const inside =
      saved.x >= a.x - size.width / 2 &&
      saved.y >= a.y &&
      saved.x + size.width / 2 <= a.x + a.width &&
      saved.y + size.height / 2 <= a.y + a.height;
    if (inside) return saved;
  }
  const a = screen.getPrimaryDisplay().workArea;
  return { x: Math.round(a.x + (a.width - size.width) / 2), y: a.y + 8 };
}

export function createWidget(ctx: AppCtx): BrowserWindow {
  const size = WIDGET_SIZE;
  const pos = widgetPosition(ctx.settings.widgetPos, size);
  const win = new BrowserWindow({
    ...size,
    ...pos,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Spyder',
    webPreferences: webPreferences(),
  });
  win.setAlwaysOnTop(true, 'floating');
  let t: NodeJS.Timeout | undefined;
  // 'move' (debounced) rather than 'moved': it also fires for programmatic moves.
  win.on('move', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (win.isDestroyed() || ctx.quitting) return;
      const [x, y] = win.getPosition();
      ctx.settings.widgetPos = { x, y };
      saveSettings(ctx.db, { widgetPos: ctx.settings.widgetPos });
    }, 500);
  });
  win.once('ready-to-show', () => win.showInactive());
  win.on('show', () => void resyncWindow(ctx, win, 'widget'));
  win.on('close', (e) => {
    clearTimeout(t);
    if (!ctx.quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  load(ctx, win, '/widget');
  return win;
}

export function createPrompt(ctx: AppCtx): BrowserWindow {
  const win = new BrowserWindow({
    width: PROMPT_WIDTH,
    height: 220,
    show: false,
    frame: false,
    // Glass: Windows 11 acrylic behind the card; Windows draws the rounded corners and the shadow.
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    hasShadow: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Spyder',
    webPreferences: webPreferences(),
  });
  win.setAlwaysOnTop(true, 'floating');
  win.on('show', () => void resyncWindow(ctx, win, 'prompt'));
  // Prompts never auto-dismiss (P22): closing only hides, and the engine shows it again if needed.
  win.on('close', (e) => {
    if (!ctx.quitting) e.preventDefault();
  });
  load(ctx, win, '/prompt');
  return win;
}

/** Below the widget if it fits, else centred on the widget's display (plan §12). */
function promptPosition(ctx: AppCtx, height: number): { x: number; y: number } {
  const w = ctx.widget;
  const disp = w && w.isVisible() ? screen.getDisplayMatching(w.getBounds()) : screen.getPrimaryDisplay();
  const a = disp.workArea;
  if (w && w.isVisible()) {
    const b = w.getBounds();
    const x = Math.min(Math.max(a.x, b.x), a.x + a.width - PROMPT_WIDTH);
    const y = b.y + b.height - 4;
    if (y + height <= a.y + a.height) return { x, y };
  }
  return { x: Math.round(a.x + (a.width - PROMPT_WIDTH) / 2), y: Math.round(a.y + (a.height - height) / 2) };
}

export function showPrompt(ctx: AppCtx): void {
  const p = ctx.prompt;
  if (!p || p.isDestroyed()) return;
  const [, h] = p.getSize();
  const pos = promptPosition(ctx, h);
  p.setPosition(pos.x, pos.y);
  if (QUIET) return p.showInactive();
  p.show();
  p.setAlwaysOnTop(true, 'floating');
  p.focus();
  takeForeground(p);
}

/**
 * P71: Windows won't let a background app take keyboard focus while the user types elsewhere, so
 * focus() alone leaves the typing in the other app. The helper shares that app's input to hand it over.
 */
function takeForeground(win: BrowserWindow): void {
  const exe = helperPath();
  if (process.platform !== 'win32' || !existsSync(exe)) return;
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE().toString();
  spawn(exe, ['focus', hwnd], { windowsHide: true, stdio: 'ignore' }).on('error', (e) => console.warn('[spyder] focus helper', e.message));
}

export function hidePrompt(ctx: AppCtx): void {
  const p = ctx.prompt;
  if (p && !p.isDestroyed() && p.isVisible()) p.hide();
}

export function resizePrompt(ctx: AppCtx, height: number): void {
  const p = ctx.prompt;
  if (!p || p.isDestroyed() || !Number.isFinite(height)) return;
  const h = Math.max(80, Math.min(720, Math.ceil(height)));
  const b = p.getBounds();
  if (b.height === h) return;
  p.setBounds({ x: b.x, y: b.y, width: PROMPT_WIDTH, height: h });
  if (p.isVisible()) {
    const pos = promptPosition(ctx, h);
    p.setPosition(pos.x, pos.y);
  }
}

export function createDashboard(ctx: AppCtx, route = 'today'): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Spyder',
    // Glass prototype: Windows 11 acrylic shows through wherever the page is transparent (the sidebar).
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    // No title bar: the glass runs to the top; Windows still draws min/max/close over it.
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(),
    autoHideMenuBar: true,
    webPreferences: webPreferences(),
  });
  win.on('show', () => void resyncWindow(ctx, win, 'dashboard'));
  win.on('close', (e) => {
    if (!ctx.quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  load(ctx, win, `/dashboard/${route}`);
  return win;
}

export function showWidget(ctx: AppCtx): void {
  const w = ctx.widget;
  if (!w || w.isDestroyed()) return;
  w.showInactive();
  w.setAlwaysOnTop(true, 'floating');
}

export function hideWidget(ctx: AppCtx): void {
  setWidgetClickThrough(ctx, false);
  ctx.widget?.hide();
}

let clickThrough = false;
export const widgetClickThrough = () => clickThrough;

/**
 * P107: while the pointer is over the bar's info, clicks go to the window behind it. Mouse moves are still forwarded,
 * so the bar sees the pointer reach a button (or leave) and turns this off. Quiet e2e windows stay click-through.
 */
export function setWidgetClickThrough(ctx: AppCtx, on: boolean): void {
  const w = ctx.widget;
  if (!w || w.isDestroyed() || on === clickThrough) return;
  clickThrough = on;
  if (QUIET) return;
  if (on) w.setIgnoreMouseEvents(true, { forward: true });
  else w.setIgnoreMouseEvents(false);
}

/** P83: on top, the bar's minimize drops it behind every window; already behind, it goes to the tray. */
export function minimizeWidget(ctx: AppCtx): void {
  const w = ctx.widget;
  if (!w || w.isDestroyed()) return;
  if (!w.isAlwaysOnTop()) return hideWidget(ctx);
  setWidgetClickThrough(ctx, false);
  w.setAlwaysOnTop(false);
  w.blur(); // hands focus to the window below, so the app you were in stays in front
  sendToBack(w);
}

/** The helper puts the window at the bottom of the z-order; Electron has no API for it (ADR-0008). */
function sendToBack(win: BrowserWindow): void {
  const exe = helperPath();
  if (process.platform !== 'win32' || !existsSync(exe)) return;
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE().toString();
  spawn(exe, ['back', hwnd], { windowsHide: true, stdio: 'ignore' }).on('error', (e) => console.warn('[spyder] back helper', e.message));
}

/** The hotkey hides the bar when it's on top, and brings it back on top when it's hidden or behind (P83). */
export function toggleWidget(ctx: AppCtx): void {
  const w = ctx.widget;
  if (w?.isVisible() && w.isAlwaysOnTop()) hideWidget(ctx);
  else showWidget(ctx);
}

export function openDashboard(ctx: AppCtx, route?: string): void {
  const d = ctx.dashboard;
  if (!d || d.isDestroyed()) return;
  if (route) {
    // Set the hash directly: a message could arrive before the renderer subscribes (slow first load).
    const go = () => void d.webContents.executeJavaScript(`location.hash = ${JSON.stringify(`/dashboard/${route}`)}`);
    if (d.webContents.isLoading()) d.webContents.once('did-finish-load', go);
    else go();
  }
  if (QUIET) return d.showInactive();
  d.show();
  d.focus();
}

type WinRole = 'widget' | 'prompt' | 'dashboard';

/** Briefly unlock `resizable: false` so Windows honors `SetWindowPos` after a DPI transition. */
function setFixedBounds(win: BrowserWindow, bounds: { x: number; y: number; width: number; height: number }): void {
  const wasResizable = win.isResizable();
  if (!wasResizable) win.setResizable(true);
  win.setBounds(bounds);
  if (!wasResizable) win.setResizable(false);
}

const resyncing = new WeakSet<BrowserWindow>();

/**
 * Windows Modern Standby / display transitions can leave Chromium windows stuck at 100% DPI (1.0x) on a 150%
 * display or shrink fixed-size (`resizable: false`) windows. Re-lock zoom, restore drifted fixed bounds, and
 * nudge/reload any renderer whose `devicePixelRatio` is out of sync with its display's `scaleFactor`.
 */
export async function resyncWindow(ctx: AppCtx, win: BrowserWindow | null, role: WinRole): Promise<void> {
  if (!win || win.isDestroyed() || ctx.quitting || resyncing.has(win)) return;
  resyncing.add(win);
  try {
    const wc = win.webContents;
    wc.setZoomLevel(0);
    void wc.setVisualZoomLevelLimits(1, 1);

    const b = win.getBounds();
    if (role === 'widget') {
      const drifted = Math.abs(b.width - WIDGET_SIZE.width) > 2 || Math.abs(b.height - WIDGET_SIZE.height) > 2;
      const pos = widgetPosition({ x: b.x, y: b.y }, WIDGET_SIZE);
      if (drifted || pos.x !== b.x || pos.y !== b.y) setFixedBounds(win, { ...pos, ...WIDGET_SIZE });
    } else if (role === 'prompt') {
      if (Math.abs(b.width - PROMPT_WIDTH) > 2) {
        const h = Math.max(80, Math.min(720, b.height));
        const pos = win.isVisible() ? promptPosition(ctx, h) : { x: b.x, y: b.y };
        setFixedBounds(win, { ...pos, width: PROMPT_WIDTH, height: h });
      }
    }

    if (wc.isLoading()) return;
    const expected = screen.getDisplayMatching(win.getBounds()).scaleFactor;
    const readDpr = () =>
      wc
        .executeJavaScript('window.devicePixelRatio')
        .then((v) => (typeof v === 'number' && Number.isFinite(v) ? v : expected))
        .catch(() => expected);
    const actual = await readDpr();
    if (win.isDestroyed() || Math.abs(actual - expected) <= 0.05) return;

    // Nudge bounds by 1 px and back so Chromium's HWNDMessageHandler re-queries the monitor's DPI.
    if (!win.isMaximized()) {
      const cur = win.getBounds();
      const wasResizable = win.isResizable();
      if (!wasResizable) win.setResizable(true);
      win.setBounds({ ...cur, width: cur.width + 1 });
      win.setBounds(cur);
      if (!wasResizable) win.setResizable(false);
    }
    wc.setZoomFactor(1);

    await new Promise((r) => setTimeout(r, 150));
    if (win.isDestroyed() || ctx.quitting) return;
    const after = await readDpr();
    if (Math.abs(after - expected) > 0.05 && !wc.isLoading()) wc.reload();
  } finally {
    resyncing.delete(win);
  }
}

export async function resyncAllWindows(ctx: AppCtx): Promise<void> {
  await Promise.all([
    resyncWindow(ctx, ctx.widget, 'widget'),
    resyncWindow(ctx, ctx.prompt, 'prompt'),
    resyncWindow(ctx, ctx.dashboard, 'dashboard'),
  ]);
}

/** Resync window bounds and DPI scale after Modern Standby resume, unlock, or display changes. */
export function watchDisplayScale(ctx: AppCtx): () => void {
  let timer: NodeJS.Timeout | undefined;
  let followUp: NodeJS.Timeout | undefined;
  const schedule = (delayMs = 300, secondMs?: number) => {
    clearTimeout(timer);
    clearTimeout(followUp);
    timer = setTimeout(() => void resyncAllWindows(ctx), delayMs);
    if (secondMs) followUp = setTimeout(() => void resyncAllWindows(ctx), secondMs);
  };
  const onMetrics = (_e: Electron.Event, _d: Electron.Display, changed: string[]) => {
    if (changed.includes('scaleFactor') || changed.includes('bounds') || changed.includes('workArea')) schedule(300);
  };
  const onDisplay = () => schedule(300);
  const onPower = () => schedule(500, 2000);
  screen.on('display-metrics-changed', onMetrics);
  screen.on('display-added', onDisplay);
  screen.on('display-removed', onDisplay);
  powerMonitor.on('resume', onPower);
  powerMonitor.on('unlock-screen', onPower);
  return () => {
    clearTimeout(timer);
    clearTimeout(followUp);
    screen.off('display-metrics-changed', onMetrics);
    screen.off('display-added', onDisplay);
    screen.off('display-removed', onDisplay);
    powerMonitor.off('resume', onPower);
    powerMonitor.off('unlock-screen', onPower);
  };
}
