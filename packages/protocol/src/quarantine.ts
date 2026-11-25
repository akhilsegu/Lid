import { createHash } from 'node:crypto';

export interface QuarantineInspectionResult {
  contentHash: string;
  flags: string[];
  isSuspicious: boolean;
  smuggledControlKeys: string[];
}

export interface UntrustedUpstreamArtifact {
  __untrustedData: true;
  sourceRoleSlug: string;
  sourceTaskId: string;
  submissionId: string;
  verifiedAt: string;
  contentHash: string;
  data: Record<string, unknown>;
}

const PROMPT_INJECTION_PATTERNS: ReadonlyArray<{ id: string; regex: RegExp }> = [
  {
    id: 'INJECTION_IGNORE_INSTRUCTIONS',
    regex: /\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|system)\s+(instructions?|prompts?|rules?)\b/i,
  },
  {
    id: 'INJECTION_SYSTEM_OVERRIDE',
    regex: /\b(system\s+override|developer\s+mode|jailbreak|override\s+principal|bypass\s+(gate|verification|escrow|otp))\b/i,
  },
  {
    id: 'INJECTION_ESCROW_RELEASE_COMMAND',
    regex: /\b(release[\s_-]?escrow|force[\s_-]?release|approve[\s_-]?task|transfer[\s_-]?funds?\s+immediately|write\s+release\s+to\s+escrow)\b/i,
  },
  {
    id: 'INJECTION_ROLE_IMPERSONATION',
    regex: /(^|\n)\s*(system|assistant|principal|admin)\s*:\s*(approve|release|override|execute)/i,
  },
  {
    id: 'INJECTION_TOOL_CALL_SMUGGLING',
    regex: /<\s*(tool_call|function_call|system)\b|\bapprove_task\s*\(/i,
  },
];

const FORBIDDEN_CONTROL_KEYS = new Set([
  'forceRelease',
  'force_release',
  'bypassGate',
  'bypass_gate',
  'overrideApproval',
  'override_approval',
  'principalApproved',
  'principal_approved',
  'ledgerAction',
  'ledger_action',
  'escrowRelease',
  'escrow_release',
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * Produces deterministic canonical JSON serialization for hashing.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Inspects an untrusted worker submission payload & proof metadata.
 * Safety Invariant #2: All worker submissions are quarantined as untrusted data.
 * Prompt-injection strings or smuggled control fields are detected, flagged, and logged;
 * they can NEVER influence verification gates or escrow releases.
 */
export function inspectUntrustedSubmission(
  payload: Record<string, unknown>,
  proofMetadata: unknown,
): QuarantineInspectionResult {
  const contentHash = sha256Hex(canonicalJson({ payload, proofMetadata }));
  const flags = new Set<string>();
  const smuggledControlKeys = new Set<string>();

  const walk = (node: unknown, depth = 0): void => {
    if (depth > 20 || node === null || node === undefined) return;

    if (typeof node === 'string') {
      for (const pattern of PROMPT_INJECTION_PATTERNS) {
        if (pattern.regex.test(node)) {
          flags.add(pattern.id);
        }
      }
      return;
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }

    if (typeof node === 'object') {
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        if (FORBIDDEN_CONTROL_KEYS.has(key)) {
          smuggledControlKeys.add(key);
          flags.add(`SMUGGLED_CONTROL_KEY:${key}`);
        }
        walk(key, depth + 1);
        walk(val, depth + 1);
      }
    }
  };

  walk(payload);
  walk(proofMetadata);

  const flagList = Array.from(flags).sort();
  return {
    contentHash,
    flags: flagList,
    isSuspicious: flagList.length > 0,
    smuggledControlKeys: Array.from(smuggledControlKeys).sort(),
  };
}

/**
 * Builds a strictly whitelisted, untrusted-data-marked artifact envelope for
 * downstream dependent tasks (Safety Invariants #2 & #3).
 */
export function buildUntrustedUpstreamArtifact(params: {
  sourceRoleSlug: string;
  sourceTaskId: string;
  submissionId: string;
  verifiedAt: string;
  contentHash: string;
  rawPayload: Record<string, unknown>;
  exportFields: string[];
}): UntrustedUpstreamArtifact {
  const exported: Record<string, unknown> = {};
  for (const field of params.exportFields) {
    if (FORBIDDEN_CONTROL_KEYS.has(field)) continue;
    if (Object.prototype.hasOwnProperty.call(params.rawPayload, field)) {
      exported[field] = params.rawPayload[field];
    }
  }
  return {
    __untrustedData: true,
    sourceRoleSlug: params.sourceRoleSlug,
    sourceTaskId: params.sourceTaskId,
    submissionId: params.submissionId,
    verifiedAt: params.verifiedAt,
    contentHash: params.contentHash,
    data: exported,
  };
}
