import { LidError } from './errors.js';

/**
 * Validates that a value is a safe integer in minor units (e.g., USD cents).
 * LID v0.1 prohibits floating-point currency math to prevent rounding drift.
 */
export function assertMinorUnits(
  amountMinor: number,
  label = 'amountMinor',
  opts: { allowZero?: boolean } = {},
): number {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new LidError(
      'VALIDATION_ERROR',
      `${label} must be a safe integer in minor units, received ${String(amountMinor)}`,
      400,
    );
  }
  const min = opts.allowZero ? 0 : 1;
  if (amountMinor < min) {
    throw new LidError(
      'VALIDATION_ERROR',
      `${label} must be >= ${min}, received ${amountMinor}`,
      400,
    );
  }
  return amountMinor;
}

/**
 * Splits a minor-unit amount into immediate release and holdback amounts using
 * basis points (0..10000). Guarantees exact conservation:
 *   immediateMinor + holdbackMinor === totalMinor
 */
export function computeHoldbackSplit(
  totalMinor: number,
  holdbackBps: number,
): { immediateMinor: number; holdbackMinor: number } {
  assertMinorUnits(totalMinor, 'totalMinor');
  if (!Number.isInteger(holdbackBps) || holdbackBps < 0 || holdbackBps > 10_000) {
    throw new LidError(
      'VALIDATION_ERROR',
      `holdbackBps must be an integer between 0 and 10000, received ${holdbackBps}`,
      400,
    );
  }
  const holdbackMinor = Math.floor((totalMinor * holdbackBps) / 10_000);
  const immediateMinor = totalMinor - holdbackMinor;
  return { immediateMinor, holdbackMinor };
}

/**
 * Formats integer minor units as human-readable currency (e.g., 65000 USD -> "$650.00").
 */
export function formatMinorUnits(amountMinor: number, currency = 'USD'): string {
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(amountMinor);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, '0');
  const symbol = currency === 'USD' ? '$' : `${currency} `;
  return `${sign}${symbol}${major.toLocaleString('en-US')}.${minor}`;
}
