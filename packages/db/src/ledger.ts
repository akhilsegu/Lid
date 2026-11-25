import { randomUUID } from 'node:crypto';
import {
  LidError,
  assertMinorUnits,
  type LedgerEntry,
  type LedgerEntryType,
} from '@lid/protocol';
import type { LidDatabase } from './client.js';

export type LedgerActorType = 'PRINCIPAL' | 'DETERMINISTIC_GATE' | 'SYSTEM_SWEEPER';

export interface RawLedgerRow {
  id: string;
  org_id: string;
  task_id: string | null;
  submission_id: string | null;
  participant_id: string | null;
  entry_type: LedgerEntryType;
  amount_minor: number;
  currency: string;
  idempotency_key: string;
  actor_type: LedgerActorType;
  actor_id: string;
  reason: string;
  holdback_release_at: string | null;
  parent_entry_id: string | null;
  created_at: string;
}

export interface LedgerEntryRecord extends LedgerEntry {
  parentEntryId: string | null;
}

export interface OrgEscrowBalances {
  orgId: string;
  currency: string;
  lockedMinor: number;
  releasedMinor: number;
  holdbackHeldMinor: number;
  disputedMinor: number;
  refundedMinor: number;
  availableEscrowMinor: number;
  /** Invariant check: lockedMinor === releasedMinor + holdbackHeldMinor + disputedMinor + refundedMinor + availableEscrowMinor */
  balanced: boolean;
}

export interface PrincipalBudgetSummary {
  principalId: string;
  currency: string;
  budgetCapMinor: number;
  /** Net committed across all orgs: sum(LOCK) - sum(REFUND). */
  committedMinor: number;
  activeLockedMinor: number;
  totalReleasedMinor: number;
  totalRefundedMinor: number;
  remainingCapMinor: number;
}

function mapRow(row: RawLedgerRow): LedgerEntryRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    taskId: row.task_id,
    submissionId: row.submission_id,
    participantId: row.participant_id,
    entryType: row.entry_type,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    idempotencyKey: row.idempotency_key,
    actorType: row.actor_type,
    actorId: row.actor_id,
    reason: row.reason,
    holdbackReleaseAt: row.holdback_release_at,
    parentEntryId: row.parent_entry_id,
    createdAt: row.created_at,
  };
}

export function listOrgLedgerEntries(db: LidDatabase, orgId: string): LedgerEntryRecord[] {
  const rows = db.sqlite
    .prepare(
      `SELECT id, org_id, task_id, submission_id, participant_id, entry_type,
              amount_minor, currency, idempotency_key, actor_type, actor_id,
              reason, holdback_release_at, parent_entry_id, created_at
       FROM escrow_ledger
       WHERE org_id = ?
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(orgId) as RawLedgerRow[];
  return rows.map(mapRow);
}

/**
 * Computes exact minor-unit escrow balances purely from the append-only escrow_ledger.
 *
 * Accounting equation (exact integer conservation):
 *   lockedMinor = releasedMinor + holdbackHeldMinor + disputedMinor + refundedMinor + availableEscrowMinor
 *
 * Where:
 * - A RELEASE with parent_entry_id = NULL draws from availableEscrowMinor.
 * - A HOLDBACK draws from availableEscrowMinor into holdbackHeldMinor.
 * - A RELEASE with parent_entry_id = <holdbackId> moves funds from holdbackHeldMinor -> releasedMinor.
 * - A DISPUTE_HOLD with parent_entry_id = <holdbackId> moves funds from holdbackHeldMinor -> disputedMinor.
 * - A DISPUTE_HOLD with parent_entry_id = NULL moves funds from availableEscrowMinor -> disputedMinor.
 * - A REFUND with parent_entry_id = NULL returns availableEscrowMinor -> refundedMinor.
 * - A REFUND with parent_entry_id = <disputeId> returns disputedMinor -> refundedMinor.
 */
export function getOrgEscrowBalances(db: LidDatabase, orgId: string): OrgEscrowBalances {
  const orgRow = db.sqlite
    .prepare(`SELECT currency FROM organizations WHERE id = ?`)
    .get(orgId) as { currency: string } | undefined;

  if (!orgRow) {
    throw new LidError('NOT_FOUND', `Organization "${orgId}" not found`, 404);
  }

  const entries = listOrgLedgerEntries(db, orgId);
  const byId = new Map<string, LedgerEntryRecord>();
  for (const e of entries) {
    byId.set(e.id, e);
  }

  let lockedMinor = 0;
  let releasedMinor = 0;
  let holdbackHeldMinor = 0;
  let disputedMinor = 0;
  let refundedMinor = 0;

  for (const e of entries) {
    const parent = e.parentEntryId ? byId.get(e.parentEntryId) : undefined;
    switch (e.entryType) {
      case 'LOCK':
        lockedMinor += e.amountMinor;
        break;
      case 'HOLDBACK':
        holdbackHeldMinor += e.amountMinor;
        break;
      case 'RELEASE':
        releasedMinor += e.amountMinor;
        if (parent?.entryType === 'HOLDBACK') {
          holdbackHeldMinor -= e.amountMinor;
        } else if (parent?.entryType === 'DISPUTE_HOLD') {
          disputedMinor -= e.amountMinor;
        }
        break;
      case 'DISPUTE_HOLD':
        disputedMinor += e.amountMinor;
        if (parent?.entryType === 'HOLDBACK') {
          holdbackHeldMinor -= e.amountMinor;
        }
        break;
      case 'REFUND':
        refundedMinor += e.amountMinor;
        if (parent?.entryType === 'DISPUTE_HOLD') {
          disputedMinor -= e.amountMinor;
        } else if (parent?.entryType === 'HOLDBACK') {
          holdbackHeldMinor -= e.amountMinor;
        }
        break;
    }
  }

  const availableEscrowMinor =
    lockedMinor - releasedMinor - holdbackHeldMinor - disputedMinor - refundedMinor;

  const balanced =
    lockedMinor >= 0 &&
    releasedMinor >= 0 &&
    holdbackHeldMinor >= 0 &&
    disputedMinor >= 0 &&
    refundedMinor >= 0 &&
    availableEscrowMinor >= 0 &&
    lockedMinor ===
      releasedMinor + holdbackHeldMinor + disputedMinor + refundedMinor + availableEscrowMinor;

  return {
    orgId,
    currency: orgRow.currency,
    lockedMinor,
    releasedMinor,
    holdbackHeldMinor,
    disputedMinor,
    refundedMinor,
    availableEscrowMinor,
    balanced,
  };
}

/**
 * Computes live Principal budget utilization across all owned organizations.
 */
export function getPrincipalBudgetSummary(
  db: LidDatabase,
  principalId: string,
): PrincipalBudgetSummary {
  const principal = db.sqlite
    .prepare(`SELECT id, budget_cap_minor, currency FROM principals WHERE id = ?`)
    .get(principalId) as
    | { id: string; budget_cap_minor: number; currency: string }
    | undefined;

  if (!principal) {
    throw new LidError('NOT_FOUND', `Principal "${principalId}" not found`, 404);
  }

  const agg = db.sqlite
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN l.entry_type = 'LOCK' THEN l.amount_minor ELSE 0 END), 0) AS total_locked,
         COALESCE(SUM(CASE WHEN l.entry_type = 'RELEASE' THEN l.amount_minor ELSE 0 END), 0) AS total_released,
         COALESCE(SUM(CASE WHEN l.entry_type = 'REFUND' THEN l.amount_minor ELSE 0 END), 0) AS total_refunded
       FROM escrow_ledger l
       INNER JOIN organizations o ON o.id = l.org_id
       WHERE o.principal_id = ?`,
    )
    .get(principalId) as {
    total_locked: number;
    total_released: number;
    total_refunded: number;
  };

  const totalLocked = Number(agg.total_locked);
  const totalReleased = Number(agg.total_released);
  const totalRefunded = Number(agg.total_refunded);
  const committedMinor = totalLocked - totalRefunded;
  const activeLockedMinor = Math.max(0, totalLocked - totalReleased - totalRefunded);
  const budgetCapMinor = Number(principal.budget_cap_minor);
  const remainingCapMinor = budgetCapMinor - committedMinor;

  return {
    principalId,
    currency: principal.currency,
    budgetCapMinor,
    committedMinor,
    activeLockedMinor,
    totalReleasedMinor: totalReleased,
    totalRefundedMinor: totalRefunded,
    remainingCapMinor,
  };
}

export interface AppendLedgerInput {
  orgId: string;
  taskId?: string | null;
  submissionId?: string | null;
  participantId?: string | null;
  entryType: LedgerEntryType;
  amountMinor: number;
  currency: string;
  idempotencyKey: string;
  actorType: LedgerActorType;
  actorId: string;
  reason: string;
  holdbackReleaseAt?: string | null;
  parentEntryId?: string | null;
  nowIso?: string;
}

/**
 * Computes remaining unsettled amount on a HOLDBACK or DISPUTE_HOLD parent ledger entry.
 */
export function getParentEntryRemainingMinor(db: LidDatabase, parentEntryId: string): number {
  const parent = db.sqlite
    .prepare(`SELECT id, entry_type, amount_minor FROM escrow_ledger WHERE id = ?`)
    .get(parentEntryId) as { id: string; entry_type: LedgerEntryType; amount_minor: number } | undefined;

  if (!parent) {
    throw new LidError('NOT_FOUND', `Parent ledger entry "${parentEntryId}" not found`, 404);
  }

  const settled = db.sqlite
    .prepare(
      `SELECT COALESCE(SUM(amount_minor), 0) AS total
       FROM escrow_ledger
       WHERE parent_entry_id = ?`,
    )
    .get(parentEntryId) as { total: number };

  return Number(parent.amount_minor) - Number(settled.total);
}

/**
 * Low-level transactional append to `escrow_ledger`.
 * Enforces:
 * 1. Integer minor-unit validation (`amountMinor > 0`)
 * 2. Idempotency via UNIQUE `idempotency_key` (safe replay if identical payload, 409 conflict if mutated)
 * 3. Balance / conservation invariants before inserting
 *
 * NOTE: Caller MUST execute inside `db.transaction(...)` or let this helper wrap in a transaction.
 */
export function recordLedgerEntryTx(
  db: LidDatabase,
  input: AppendLedgerInput,
): { entry: LedgerEntryRecord; replayed: boolean } {
  assertMinorUnits(input.amountMinor, 'amountMinor');
  if (!input.idempotencyKey || input.idempotencyKey.trim().length === 0) {
    throw new LidError('VALIDATION_ERROR', 'idempotencyKey is required for all ledger writes', 400);
  }

  // 1. Check idempotency key first
  const existing = db.sqlite
    .prepare(
      `SELECT id, org_id, task_id, submission_id, participant_id, entry_type,
              amount_minor, currency, idempotency_key, actor_type, actor_id,
              reason, holdback_release_at, parent_entry_id, created_at
       FROM escrow_ledger
       WHERE idempotency_key = ?`,
    )
    .get(input.idempotencyKey) as RawLedgerRow | undefined;

  if (existing) {
    const mapped = mapRow(existing);
    if (
      mapped.orgId !== input.orgId ||
      mapped.entryType !== input.entryType ||
      mapped.amountMinor !== input.amountMinor ||
      mapped.currency !== input.currency ||
      mapped.taskId !== (input.taskId ?? null)
    ) {
      throw new LidError(
        'IDEMPOTENCY_CONFLICT',
        `Idempotency key "${input.idempotencyKey}" already used with different ledger parameters`,
        409,
        { idempotencyKey: input.idempotencyKey },
      );
    }
    return { entry: mapped, replayed: true };
  }

  // 2. Enforce accounting invariants prior to insert
  if (input.entryType !== 'LOCK') {
    const balances = getOrgEscrowBalances(db, input.orgId);

    if (input.parentEntryId) {
      const parentRemaining = getParentEntryRemainingMinor(db, input.parentEntryId);
      if (input.amountMinor > parentRemaining) {
        throw new LidError(
          'INSUFFICIENT_ESCROW',
          `Cannot ${input.entryType} ${input.amountMinor} against parent entry "${input.parentEntryId}" with remaining ${parentRemaining}`,
          409,
          { requestedMinor: input.amountMinor, parentRemainingMinor: parentRemaining },
        );
      }
    } else {
      if (input.amountMinor > balances.availableEscrowMinor) {
        throw new LidError(
          'INSUFFICIENT_ESCROW',
          `Cannot ${input.entryType} ${input.amountMinor} minor units; available escrow is ${balances.availableEscrowMinor}`,
          409,
          {
            entryType: input.entryType,
            requestedMinor: input.amountMinor,
            availableEscrowMinor: balances.availableEscrowMinor,
          },
        );
      }
    }
  }

  const id = `led_${randomUUID()}`;
  const createdAt = input.nowIso ?? new Date().toISOString();

  db.sqlite
    .prepare(
      `INSERT INTO escrow_ledger (
        id, org_id, task_id, submission_id, participant_id, entry_type,
        amount_minor, currency, idempotency_key, actor_type, actor_id,
        reason, holdback_release_at, parent_entry_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.orgId,
      input.taskId ?? null,
      input.submissionId ?? null,
      input.participantId ?? null,
      input.entryType,
      input.amountMinor,
      input.currency,
      input.idempotencyKey,
      input.actorType,
      input.actorId,
      input.reason,
      input.holdbackReleaseAt ?? null,
      input.parentEntryId ?? null,
      createdAt,
    );

  const inserted = db.sqlite
    .prepare(
      `SELECT id, org_id, task_id, submission_id, participant_id, entry_type,
              amount_minor, currency, idempotency_key, actor_type, actor_id,
              reason, holdback_release_at, parent_entry_id, created_at
       FROM escrow_ledger
       WHERE id = ?`,
    )
    .get(id) as RawLedgerRow;

  return { entry: mapRow(inserted), replayed: false };
}

export function recordLedgerEntry(
  db: LidDatabase,
  input: AppendLedgerInput,
): { entry: LedgerEntryRecord; replayed: boolean } {
  return db.transaction(() => recordLedgerEntryTx(db, input));
}

/**
 * Lists all HOLDBACK ledger entries whose holdback_release_at <= nowIso and
 * still have a positive remaining balance (neither released nor disputed).
 */
export function listMaturedHoldbacks(
  db: LidDatabase,
  nowIso: string,
): Array<LedgerEntryRecord & { remainingMinor: number }> {
  const rows = db.sqlite
    .prepare(
      `SELECT h.id, h.org_id, h.task_id, h.submission_id, h.participant_id, h.entry_type,
              h.amount_minor, h.currency, h.idempotency_key, h.actor_type, h.actor_id,
              h.reason, h.holdback_release_at, h.parent_entry_id, h.created_at,
              (h.amount_minor - COALESCE((
                SELECT SUM(c.amount_minor) FROM escrow_ledger c WHERE c.parent_entry_id = h.id
              ), 0)) AS remaining_minor
       FROM escrow_ledger h
       WHERE h.entry_type = 'HOLDBACK'
         AND h.holdback_release_at IS NOT NULL
         AND h.holdback_release_at <= ?
       ORDER BY h.holdback_release_at ASC`,
    )
    .all(nowIso) as Array<RawLedgerRow & { remaining_minor: number }>;

  return rows
    .filter((r) => Number(r.remaining_minor) > 0)
    .map((r) => ({
      ...mapRow(r),
      remainingMinor: Number(r.remaining_minor),
    }));
}
