export type LidErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'FORBIDDEN'
  | 'UNAUTHORIZED'
  | 'DAG_CYCLE_DETECTED'
  | 'DAG_MISSING_DEPENDENCY'
  | 'BUDGET_EXCEEDED'
  | 'INSUFFICIENT_ESCROW'
  | 'IDEMPOTENCY_CONFLICT'
  | 'TASK_NOT_OPEN'
  | 'TASK_NOT_CLAIMED'
  | 'CLAIM_EXPIRED'
  | 'ORG_EXPIRED'
  | 'ORG_NOT_ACTIVE'
  | 'GATE_FAILED'
  | 'DISPUTE_ACTIVE'
  | 'IMMUTABLE_LEDGER_VIOLATION';

export class LidError extends Error {
  public readonly code: LidErrorCode;
  public readonly httpStatus: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: LidErrorCode,
    message: string,
    httpStatus = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'LidError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}
