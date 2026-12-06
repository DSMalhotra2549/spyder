// Firefox (and Zen, which is built on it) window title → page title + domain (plan §9.3, ADR-0007, P69).
import type { PatternMatch } from './defaults';

export interface TitlePattern {
  match: PatternMatch;
  pattern: string;
  domain: string;
}

export interface FirefoxPage {
  title: string | null;
  domain: string | null;
  isPrivate: boolean;
}

const SUFFIX = /^(.*?)\s[—–-]\s(?:(?:Mozilla\s)?Firefox|Zen Browser)(\sPrivate Browsing)?$/;

function matchSorted(page: string, sorted: { match: PatternMatch; pat: string; domain: string }[]): string | null {
  const t = page.toLowerCase();
  for (const p of sorted) {
    const hit = p.match === 'suffix' ? t.endsWith(p.pat) : p.match === 'prefix' ? t.startsWith(p.pat) : t.includes(p.pat);
    if (hit) return p.domain;
  }
  return null;
}

const prepPatterns = (patterns: TitlePattern[]) =>
  [...patterns]
    .sort((a, b) => b.pattern.length - a.pattern.length)
    .map((p) => ({ match: p.match, pat: p.pattern.toLowerCase(), domain: p.domain }));

export function matchTitle(page: string, patterns: TitlePattern[]): string | null {
  return matchSorted(page, prepPatterns(patterns));
}

export function parseFirefoxTitle(windowTitle: string, patterns: TitlePattern[]): FirefoxPage {
  const raw = windowTitle.trim();
  const m = SUFFIX.exec(raw);
  if (m?.[2] || /^((Mozilla\s)?Firefox|Zen Browser) Private Browsing$/i.test(raw)) return { title: null, domain: null, isPrivate: true };
  if (!m) {
    // "Mozilla Firefox" / "Zen Browser" alone is a new tab.
    if (/^((Mozilla\s)?Firefox|Zen Browser)$/i.test(raw)) return { title: null, domain: null, isPrivate: false };
    return { title: raw || null, domain: raw ? matchTitle(raw, patterns) : null, isPrivate: false };
  }
  const page = m[1].trim();
  return { title: page || null, domain: page ? matchTitle(page, patterns) : null, isPrivate: false };
}

/**
 * Re-runs the title patterns over stored Firefox rows that have no domain yet, so a pattern added
 * later re-labels past activity in reports (P39). Rows that already have a domain are kept.
 */
export function relabelFirefox<T extends { browser: string | null; domain: string | null; title: string | null; isPrivate: boolean }>(
  rows: T[],
  patterns: TitlePattern[],
): T[] {
  const sorted = prepPatterns(patterns);
  return rows.map((r) => {
    if (r.browser !== 'firefox' || r.domain || r.isPrivate || !r.title) return r;
    const domain = matchSorted(r.title, sorted);
    return domain ? { ...r, domain } : r;
  });
}
