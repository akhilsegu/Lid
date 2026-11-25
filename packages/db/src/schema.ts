/**
 * LID v0.1 Canonical 9-Table Relational Schema
 *
 * Tables:
 *   1. principals
 *   2. participants
 *   3. organizations
 *   4. roles
 *   5. tasks
 *   6. claims
 *   7. submissions
 *   8. escrow_ledger  (append-only enforced via triggers; BIGINT integer minor units; UNIQUE idempotency_key)
 *   9. audit_events   (append-only enforced via triggers)
 */
export const LID_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS principals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  budget_cap_minor BIGINT NOT NULL CHECK (budget_cap_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  auth_token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('AI_AGENT', 'HUMAN_WORKER')),
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  verified INTEGER NOT NULL DEFAULT 1 CHECK (verified IN (0, 1)),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL REFERENCES principals(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'USD',
  budget_cap_minor BIGINT NOT NULL CHECK (budget_cap_minor > 0),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'COMPLETED', 'CLOSED', 'EXPIRED')),
  auto_close_on_complete INTEGER NOT NULL DEFAULT 1 CHECK (auto_close_on_complete IN (0, 1)),
  principal_private_notes TEXT,
  dag_order_json TEXT NOT NULL,
  ttl_seconds INTEGER NOT NULL CHECK (ttl_seconds > 0),
  expires_at TEXT NOT NULL,
  closed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  participant_kind TEXT NOT NULL CHECK (participant_kind IN ('AI_AGENT', 'HUMAN_WORKER')),
  required_capabilities_json TEXT NOT NULL DEFAULT '[]',
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  dag_depth INTEGER NOT NULL DEFAULT 0,
  budget_minor BIGINT NOT NULL CHECK (budget_minor > 0),
  claim_ttl_seconds INTEGER NOT NULL CHECK (claim_ttl_seconds > 0),
  task_payload_json TEXT NOT NULL DEFAULT '{}',
  acceptance_spec_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(org_id, slug)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  role_id TEXT NOT NULL REFERENCES roles(id),
  role_slug TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN (
      'BLOCKED',
      'OPEN',
      'CLAIMED',
      'AWAITING_PRINCIPAL_APPROVAL',
      'COMPLETED',
      'CANCELLED',
      'EXPIRED'
    )
  ),
  payout_minor BIGINT NOT NULL CHECK (payout_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  scoped_input_json TEXT NOT NULL DEFAULT '{}',
  upstream_artifacts_json TEXT NOT NULL DEFAULT '[]',
  otp_salt TEXT,
  otp_hash TEXT,
  otp_principal_plaintext TEXT,
  worker_link_token TEXT UNIQUE,
  active_claim_id TEXT,
  approved_submission_id TEXT,
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(org_id, role_slug)
);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  org_id TEXT NOT NULL REFERENCES organizations(id),
  participant_id TEXT NOT NULL REFERENCES participants(id),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'RELEASED', 'EXPIRED', 'COMPLETED')),
  idempotency_key TEXT UNIQUE,
  claimed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  released_at TEXT
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  org_id TEXT NOT NULL REFERENCES organizations(id),
  claim_id TEXT NOT NULL REFERENCES claims(id),
  participant_id TEXT NOT NULL REFERENCES participants(id),
  status TEXT NOT NULL CHECK (
    status IN (
      'QUARANTINED',
      'REJECTED',
      'AWAITING_PRINCIPAL_APPROVAL',
      'VERIFIED',
      'APPROVED'
    )
  ),
  untrusted_payload_json TEXT NOT NULL,
  proof_metadata_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  quarantine_flags_json TEXT NOT NULL DEFAULT '[]',
  gate_result_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT UNIQUE,
  submitted_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS escrow_ledger (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  task_id TEXT REFERENCES tasks(id),
  submission_id TEXT REFERENCES submissions(id),
  participant_id TEXT REFERENCES participants(id),
  entry_type TEXT NOT NULL CHECK (
    entry_type IN ('LOCK', 'RELEASE', 'HOLDBACK', 'REFUND', 'DISPUTE_HOLD')
  ),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  idempotency_key TEXT NOT NULL UNIQUE,
  actor_type TEXT NOT NULL CHECK (
    actor_type IN ('PRINCIPAL', 'DETERMINISTIC_GATE', 'SYSTEM_SWEEPER')
  ),
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  holdback_release_at TEXT,
  parent_entry_id TEXT REFERENCES escrow_ledger(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(id),
  task_id TEXT REFERENCES tasks(id),
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARN', 'SECURITY_ALERT')),
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orgs_principal_status ON organizations(principal_id, status);
CREATE INDEX IF NOT EXISTS idx_orgs_expires_at ON organizations(expires_at);
CREATE INDEX IF NOT EXISTS idx_roles_org ON roles(org_id);
CREATE INDEX IF NOT EXISTS idx_tasks_org_status ON tasks(org_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_claims_task_status ON claims(task_id, status);
CREATE INDEX IF NOT EXISTS idx_claims_expires_at ON claims(expires_at);
CREATE INDEX IF NOT EXISTS idx_submissions_task ON submissions(task_id, submitted_at);
CREATE INDEX IF NOT EXISTS idx_ledger_org ON escrow_ledger(org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_parent ON escrow_ledger(parent_entry_id);
CREATE INDEX IF NOT EXISTS idx_ledger_holdback ON escrow_ledger(entry_type, holdback_release_at);
CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_events(org_id, created_at);

CREATE TRIGGER IF NOT EXISTS escrow_ledger_no_update
BEFORE UPDATE ON escrow_ledger
BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_LEDGER_VIOLATION: escrow_ledger is append-only and cannot be updated');
END;

CREATE TRIGGER IF NOT EXISTS escrow_ledger_no_delete
BEFORE DELETE ON escrow_ledger
BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_LEDGER_VIOLATION: escrow_ledger is append-only and cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_AUDIT_VIOLATION: audit_events is append-only and cannot be updated');
END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_AUDIT_VIOLATION: audit_events is append-only and cannot be deleted');
END;
`;

export const LID_TABLES = [
  'principals',
  'participants',
  'organizations',
  'roles',
  'tasks',
  'claims',
  'submissions',
  'escrow_ledger',
  'audit_events',
] as const;
