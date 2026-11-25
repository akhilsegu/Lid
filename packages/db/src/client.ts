import Database from 'better-sqlite3';
import { LID_SCHEMA_SQL } from './schema.js';

export type SqliteDatabase = Database.Database;

export class LidDatabase {
  public readonly sqlite: SqliteDatabase;

  constructor(filename: string = ':memory:') {
    this.sqlite = new Database(filename);
    this.sqlite.pragma('foreign_keys = ON');
    if (filename !== ':memory:') {
      this.sqlite.pragma('journal_mode = WAL');
    }
    this.migrate();
  }

  public migrate(): void {
    this.sqlite.exec(LID_SCHEMA_SQL);
  }

  /**
   * Executes a synchronous ACID transaction (BEGIN IMMEDIATE to prevent
   * concurrent double-spends / race conditions on claims and ledger entries).
   */
  public transaction<T>(fn: () => T): T {
    const tx = this.sqlite.transaction(fn);
    return tx.immediate();
  }

  public close(): void {
    this.sqlite.close();
  }
}

export function createLidDatabase(filename: string = ':memory:'): LidDatabase {
  return new LidDatabase(filename);
}
