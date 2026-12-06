// The only module that touches the SQLite driver (ADR-0003). If node:sqlite ever has to be
// swapped for better-sqlite3, this file is the one to change.
import { DatabaseSync, type StatementSync } from 'node:sqlite';

export type SqlValue = null | number | bigint | string | Uint8Array;
export type Row = Record<string, SqlValue>;

export class Db {
  private readonly raw: DatabaseSync;
  private readonly stmts = new Map<string, StatementSync>();

  constructor(file: string, opts?: { readOnly?: boolean }) {
    this.raw = opts?.readOnly ? new DatabaseSync(file, { readOnly: true }) : new DatabaseSync(file);
    if (!opts?.readOnly) {
      this.raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
    }
  }

  private stmt(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      // Cap cache size so dynamic IN (...) queries can't grow it unboundedly.
      if (this.stmts.size < 256) this.stmts.set(sql, s);
    }
    return s;
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  all<T = Row>(sql: string, ...params: SqlValue[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }

  get<T = Row>(sql: string, ...params: SqlValue[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }

  run(sql: string, ...params: SqlValue[]): { changes: number; lastInsertRowid: number } {
    const r = this.stmt(sql).run(...params);
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        // SQLite may have already auto-rolled back on error.
      }
      throw e;
    }
  }

  close(): void {
    this.stmts.clear();
    this.raw.close();
  }
}
