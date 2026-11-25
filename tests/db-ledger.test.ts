import { describe, expect, it } from 'vitest';
import {
  LID_TABLES,
  createLidDatabase,
  recordLedgerEntry,
  getOrgEscrowBalances,
  appendAuditEvent,
} from '@lid/db';

function seedMinimalOrg(db: ReturnType<typeof createLidDatabase>) {
  const now = '2026-11-24T16:00:00.000Z';
  db.sqlite
    .prepare(
      `INSERT INTO principals (id, name, budget_cap_minor, currency, auth_token_hash, created_at, updated_at)
       VALUES ('pri_1', 'Homeowner', 200000, 'USD', 'hash', ?, ?)`,
    )
    .run(now, now);
  db.sqlite
    .prepare(
      `INSERT INTO organizations (
        id, principal_id, title, description, currency, budget_cap_minor, status,
        auto_close_on_complete, dag_order_json, ttl_seconds, expires_at, created_at, updated_at
      ) VALUES ('org_1', 'pri_1', 'Test Org', '', 'USD', 65000, 'ACTIVE', 1, '[]', 3600, '2026-11-25T16:00:00.000Z', ?, ?)`,
    )
    .run(now, now);
}

describe('@lid/db — 9-Table Schema, Append-Only Ledger & Minor-Unit Accounting', () => {
  it('initializes all 9 required relational tables', () => {
    const db = createLidDatabase(':memory:');
    const tables = db.sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name).sort();
    expect(names).toEqual([...LID_TABLES].sort());
    db.close();
  });

  it('physically blocks UPDATE and DELETE on escrow_ledger and audit_events via DB triggers', () => {
    const db = createLidDatabase(':memory:');
    seedMinimalOrg(db);

    const { entry } = recordLedgerEntry(db, {
      orgId: 'org_1',
      entryType: 'LOCK',
      amountMinor: 65_000,
      currency: 'USD',
      idempotencyKey: 'lock:org_1',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      reason: 'Lock escrow',
    });

    expect(() =>
      db.sqlite.prepare(`UPDATE escrow_ledger SET amount_minor = 1 WHERE id = ?`).run(entry.id),
    ).toThrow(/IMMUTABLE_LEDGER_VIOLATION/);

    expect(() =>
      db.sqlite.prepare(`DELETE FROM escrow_ledger WHERE id = ?`).run(entry.id),
    ).toThrow(/IMMUTABLE_LEDGER_VIOLATION/);

    const aud = appendAuditEvent(db, {
      orgId: 'org_1',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      eventType: 'TEST_EVENT',
    });

    expect(() =>
      db.sqlite.prepare(`UPDATE audit_events SET event_type = 'TAMPERED' WHERE id = ?`).run(aud.id),
    ).toThrow(/IMMUTABLE_AUDIT_VIOLATION/);

    expect(() =>
      db.sqlite.prepare(`DELETE FROM audit_events WHERE id = ?`).run(aud.id),
    ).toThrow(/IMMUTABLE_AUDIT_VIOLATION/);

    db.close();
  });

  it('enforces idempotency_key deduplication and exact integer conservation across LOCK/RELEASE/HOLDBACK/DISPUTE_HOLD/REFUND', () => {
    const db = createLidDatabase(':memory:');
    seedMinimalOrg(db);

    const lock1 = recordLedgerEntry(db, {
      orgId: 'org_1',
      entryType: 'LOCK',
      amountMinor: 65_000,
      currency: 'USD',
      idempotencyKey: 'k-lock',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      reason: 'Lock cap',
    });
    // Exact replay returns same entry idempotently
    const lockReplay = recordLedgerEntry(db, {
      orgId: 'org_1',
      entryType: 'LOCK',
      amountMinor: 65_000,
      currency: 'USD',
      idempotencyKey: 'k-lock',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      reason: 'Lock cap',
    });
    expect(lockReplay.replayed).toBe(true);
    expect(lockReplay.entry.id).toBe(lock1.entry.id);

    // Mutated payload with same idempotency_key throws 409 conflict
    expect(() =>
      recordLedgerEntry(db, {
        orgId: 'org_1',
        entryType: 'LOCK',
        amountMinor: 10_000,
        currency: 'USD',
        idempotencyKey: 'k-lock',
        actorType: 'PRINCIPAL',
        actorId: 'pri_1',
        reason: 'Tampered replay',
      }),
    ).toThrow(/already used with different ledger parameters/);

    // Release 36,000 + Holdback 9,000 + Dispute 9,000 against holdback + Refund remaining 20,000
    recordLedgerEntry(db, {
      orgId: 'org_1',
      entryType: 'RELEASE',
      amountMinor: 36_000,
      currency: 'USD',
      idempotencyKey: 'k-rel-1',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      reason: 'Plumber immediate payout',
    });

    const hb = recordLedgerEntry(db, {
      orgId: 'org_1',
      entryType: 'HOLDBACK',
      amountMinor: 9_000,
      currency: 'USD',
      idempotencyKey: 'k-hb-1',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      reason: '20% holdback',
      holdbackReleaseAt: '2026-11-25T16:00:00.000Z',
    });

    recordLedgerEntry(db, {
      orgId: 'org_1',
      entryType: 'DISPUTE_HOLD',
      amountMinor: 9_000,
      currency: 'USD',
      idempotencyKey: 'k-disp-1',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      reason: 'Dispute on holdback',
      parentEntryId: hb.entry.id,
    });

    // Cannot over-release beyond available 20,000
    expect(() =>
      recordLedgerEntry(db, {
        orgId: 'org_1',
        entryType: 'RELEASE',
        amountMinor: 20_001,
        currency: 'USD',
        idempotencyKey: 'k-over',
        actorType: 'PRINCIPAL',
        actorId: 'pri_1',
        reason: 'Overdraw attempt',
      }),
    ).toThrow(/available escrow is 20000/);

    recordLedgerEntry(db, {
      orgId: 'org_1',
      entryType: 'REFUND',
      amountMinor: 20_000,
      currency: 'USD',
      idempotencyKey: 'k-ref-1',
      actorType: 'PRINCIPAL',
      actorId: 'pri_1',
      reason: 'Refund unused escrow',
    });

    const balances = getOrgEscrowBalances(db, 'org_1');
    expect(balances.balanced).toBe(true);
    expect(balances.lockedMinor).toBe(65_000);
    expect(balances.releasedMinor).toBe(36_000);
    expect(balances.holdbackHeldMinor).toBe(0);
    expect(balances.disputedMinor).toBe(9_000);
    expect(balances.refundedMinor).toBe(20_000);
    expect(balances.availableEscrowMinor).toBe(0);

    db.close();
  });
});
