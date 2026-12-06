// Light / Dark / System (P57). nativeTheme.themeSource drives `prefers-color-scheme` in every window,
// so the renderer's CSS tokens follow it live; only native window backgrounds need setting here.
import { nativeTheme, type BrowserWindow, type WebContents } from 'electron';
import { accentCss } from '../core/settings';
import type { AppCtx } from './context';

/** The dashboard's window buttons sit on the glass, so their symbols follow the theme. */
export const titleBarOverlay = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#ECECEF' : '#18181B', height: 36 });

let listeningTheme: AppCtx | null = null;
const updateOverlay = () => {
  const d = listeningTheme?.dashboard;
  if (d && !d.isDestroyed()) d.setTitleBarOverlay(titleBarOverlay());
};

export function applyTheme(ctx: AppCtx): void {
  if (!listeningTheme) nativeTheme.on('updated', updateOverlay);
  listeningTheme = ctx;
  nativeTheme.themeSource = ctx.settings.theme;
  updateOverlay();
}

/** P78: the font stack per setting; Segoe UI stays the fallback if the chosen font isn't installed. */
const FONT: Record<AppCtx['settings']['font'], string | null> = {
  system: null,
  atkinson: "'Atkinson Hyperlegible Next VF', 'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
};
const styleCss = new WeakMap<WebContents, string>();
const styleSeq = new WeakMap<WebContents, number>();

/**
 * Puts the chosen font (P78) and accent colour (P93) on one window; runs again after every load, since a load drops
 * inserted CSS.
 */
export async function applyStyleTo(ctx: AppCtx, win: BrowserWindow | null): Promise<void> {
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  const seq = (styleSeq.get(wc) ?? 0) + 1;
  styleSeq.set(wc, seq);
  const old = styleCss.get(wc);
  if (old) {
    styleCss.delete(wc);
    await wc.removeInsertedCSS(old).catch(() => undefined);
  }
  if (win.isDestroyed() || styleSeq.get(wc) !== seq) return;
  const stack = FONT[ctx.settings.font];
  const css = [stack && `:root { --font-sans: ${stack}; }`, accentCss(ctx.settings.accentColor)].filter(Boolean).join('\n');
  if (!css) return;
  const key = await wc.insertCSS(css).catch(() => null);
  if (!key) return;
  if (win.isDestroyed() || styleSeq.get(wc) !== seq) {
    await wc.removeInsertedCSS(key).catch(() => undefined);
    return;
  }
  styleCss.set(wc, key);
}

export function applyStyle(ctx: AppCtx): void {
  for (const w of [ctx.widget, ctx.prompt, ctx.dashboard]) void applyStyleTo(ctx, w);
}
