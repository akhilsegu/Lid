import { randomUUID } from 'node:crypto';
import type { LidDatabase } from './client.js';

export type AuditSeverity = 'INFO' | 'WARN' | 'SECURITY_ALERT';

export interface AuditEventRow {
  id: string;
  orgId: string | null;
  taskId: string | null;
  actorType: string;
  actorId: string;
  eventType: string;
  severity: AuditSeverity;
  details: Record<string, unknown>;
  createdAt: string;
}

export function appendAuditEvent(
  db: LidDatabase,
  params: {
    orgId?: string | null;
    taskId?: string | null;
    actorType: string;
    actorId: string;
    eventType: string;
    severity?: AuditSeverity;
    details?: Record<string, unknown>;
    nowIso?: string;
  },
): AuditEventRow {
  const id = `aud_${randomUUID()}`;
  const createdAt = params.nowIso ?? new Date().toISOString();
  const severity: AuditSeverity = params.severity ?? 'INFO';
  const details = params.details ?? {};

  db.sqlite
    .prepare(
      `INSERT INTO audit_events (
        id, org_id, task_id, actor_type, actor_id, event_type, severity, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      params.orgId ?? null,
      params.taskId ?? null,
      params.actorType,
      params.actorId,
      params.eventType,
      severity,
      JSON.stringify(details),
      createdAt,
    );

  db.markMutated();

  return {
    id,
    orgId: params.orgId ?? null,
    taskId: params.taskId ?? null,
    actorType: params.actorType,
    actorId: params.actorId,
    eventType: params.eventType,
    severity,
    details,
    createdAt,
  };
}

export function listAuditEvents(
  db: LidDatabase,
  orgId: string,
): AuditEventRow[] {
  const rows = db.sqlite
    .prepare(
      `SELECT id, org_id, task_id, actor_type, actor_id, event_type, severity, details_json, created_at
       FROM audit_events
       WHERE org_id = ?
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(orgId) as Array<{
    id: string;
    org_id: string | null;
    task_id: string | null;
    actor_type: string;
    actor_id: string;
    event_type: string;
    severity: AuditSeverity;
    details_json: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    taskId: r.task_id,
    actorType: r.actor_type,
    actorId: r.actor_id,
    eventType: r.event_type,
    severity: r.severity,
    details: JSON.parse(r.details_json) as Record<string, unknown>,
    createdAt: r.created_at,
  }));
}
