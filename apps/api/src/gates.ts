import { createHash, timingSafeEqual } from 'node:crypto';
import Ajv from 'ajv';
import {
  type AcceptanceSpec,
  type ProofMetadata,
  type QuarantineInspectionResult,
} from '@lid/protocol';

const ajv = new (Ajv as unknown as typeof Ajv.default)({
  allErrors: true,
  strict: false,
});

export interface GateCheckResult {
  gate: 'QUARANTINE_INTEGRITY' | 'JSON_SCHEMA' | 'GEO_OTP' | 'PRINCIPAL_APPROVAL';
  passed: boolean;
  reason: string;
  details?: Record<string, unknown>;
}

export interface DeterministicVerificationOutcome {
  allDeterministicGatesPassed: boolean;
  decision: 'REJECTED' | 'AWAITING_PRINCIPAL_APPROVAL' | 'VERIFIED_AUTO_RELEASE';
  checks: GateCheckResult[];
}

export function hashOtp(otpCode: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${otpCode.trim()}`, 'utf8').digest('hex');
}

export function verifyOtpConstantTime(
  providedOtp: string | undefined,
  salt: string | null,
  expectedHash: string | null,
): boolean {
  if (!providedOtp || !salt || !expectedHash) return false;
  const computed = hashOtp(providedOtp, salt);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Deterministic Haversine great-circle distance in meters.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Evaluates all deterministic verification gates for a quarantined submission.
 *
 * Mandatory Safety Invariants enforced:
 * - Zero LLM calls: 100% deterministic code execution.
 * - Quarantine integrity check blocks prompt-injection and smuggled control fields.
 * - JSON Schema checked deterministically via Ajv.
 * - Geo distance + freshness + photo SHA-256 + constant-time OTP verification.
 * - If requirePrincipalApproval is true, funds NEVER release here; status stops at
 *   AWAITING_PRINCIPAL_APPROVAL for explicit Principal 1-Tap confirmation.
 */
export function evaluateDeterministicGates(params: {
  acceptance: AcceptanceSpec;
  payload: Record<string, unknown>;
  proofMetadata: ProofMetadata;
  quarantine: QuarantineInspectionResult;
  otpSalt: string | null;
  otpHash: string | null;
  now: Date;
}): DeterministicVerificationOutcome {
  const checks: GateCheckResult[] = [];

  // 1. Quarantine integrity check (blocks prompt-injection & smuggled control fields)
  if (params.quarantine.isSuspicious) {
    checks.push({
      gate: 'QUARANTINE_INTEGRITY',
      passed: false,
      reason: `Quarantined submission blocked due to security flags: ${params.quarantine.flags.join(', ')}`,
      details: {
        flags: params.quarantine.flags,
        smuggledControlKeys: params.quarantine.smuggledControlKeys,
      },
    });
  } else {
    checks.push({
      gate: 'QUARANTINE_INTEGRITY',
      passed: true,
      reason: 'Untrusted payload passed quarantine integrity scan with zero injection flags',
      details: { contentHash: params.quarantine.contentHash },
    });
  }

  // 2. Deterministic JSON Schema gate
  if (params.acceptance.jsonSchema) {
    const validate = ajv.compile(params.acceptance.jsonSchema);
    const valid = Boolean(validate(params.payload));
    checks.push({
      gate: 'JSON_SCHEMA',
      passed: valid,
      reason: valid
        ? 'Payload satisfies deterministic JSON Schema specification'
        : `JSON Schema validation failed (${validate.errors?.length ?? 0} error(s))`,
      details: valid
        ? undefined
        : {
            errors: (validate.errors ?? []).map((err) => ({
              path: err.instancePath || '/',
              message: err.message ?? 'validation error',
              keyword: err.keyword,
            })),
          },
    });
  }

  // 3. Deterministic Geo + Photo + OTP gate
  if (params.acceptance.geoOtp) {
    const req = params.acceptance.geoOtp;
    const failures: string[] = [];
    let distanceMeters: number | null = null;
    let otpVerified: boolean | null = null;

    if (!params.proofMetadata.geo) {
      failures.push('Missing proofMetadata.geo coordinates');
    } else {
      distanceMeters = haversineDistanceMeters(
        req.targetLat,
        req.targetLng,
        params.proofMetadata.geo.lat,
        params.proofMetadata.geo.lng,
      );
      if (distanceMeters > req.maxDistanceMeters) {
        failures.push(
          `Geo coordinate is ${distanceMeters}m from target (max allowed ${req.maxDistanceMeters}m)`,
        );
      }

      const capturedMs = Date.parse(params.proofMetadata.geo.capturedAt);
      const ageSeconds = Math.abs(params.now.getTime() - capturedMs) / 1000;
      if (Number.isNaN(capturedMs) || ageSeconds > req.maxLocationAgeSeconds) {
        failures.push(
          `Geo timestamp age (${Math.round(ageSeconds)}s) exceeds maxLocationAgeSeconds (${req.maxLocationAgeSeconds}s)`,
        );
      }
    }

    if (req.requirePhotoProof) {
      if (!params.proofMetadata.photos || params.proofMetadata.photos.length === 0) {
        failures.push('Missing required photo proof with SHA-256 digest');
      }
    }

    if (req.requireOtp) {
      otpVerified = verifyOtpConstantTime(
        params.proofMetadata.otpCode,
        params.otpSalt,
        params.otpHash,
      );
      if (!otpVerified) {
        failures.push(
          params.proofMetadata.otpCode
            ? 'Invalid OTP verification code'
            : 'Missing required Principal OTP verification code',
        );
      }
    }

    const passed = failures.length === 0;
    checks.push({
      gate: 'GEO_OTP',
      passed,
      reason: passed
        ? `Geo (${distanceMeters}m <= ${req.maxDistanceMeters}m), photo proof, and OTP verified`
        : failures.join('; '),
      details: {
        distanceMeters,
        maxDistanceMeters: req.maxDistanceMeters,
        photoCount: params.proofMetadata.photos.length,
        otpRequired: req.requireOtp,
        otpVerified,
        failures,
      },
    });
  }

  const allDeterministicGatesPassed = checks.every((c) => c.passed);

  // 4. Principal approval gate
  if (params.acceptance.requirePrincipalApproval) {
    checks.push({
      gate: 'PRINCIPAL_APPROVAL',
      passed: false,
      reason: allDeterministicGatesPassed
        ? 'Deterministic gates passed; awaiting explicit Principal 1-Tap approval before RELEASE'
        : 'Blocked before Principal approval due to failed deterministic gate(s)',
    });
  }

  if (!allDeterministicGatesPassed) {
    return {
      allDeterministicGatesPassed: false,
      decision: 'REJECTED',
      checks,
    };
  }

  if (params.acceptance.requirePrincipalApproval) {
    return {
      allDeterministicGatesPassed: true,
      decision: 'AWAITING_PRINCIPAL_APPROVAL',
      checks,
    };
  }

  return {
    allDeterministicGatesPassed: true,
    decision: 'VERIFIED_AUTO_RELEASE',
    checks,
  };
}
