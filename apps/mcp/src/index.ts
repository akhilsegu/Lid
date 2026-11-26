import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  EvmAddressSchema,
  OrgSpecSchema,
  ParticipantKindSchema,
  ProofMetadataSchema,
  TxHashSchema,
} from '@lid/protocol';

export interface LidMcpClientOptions {
  apiBaseUrl?: string;
  fetchFn?: typeof fetch;
}

export class LidHttpClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: LidMcpClientOptions = {}) {
    this.baseUrl = (options.apiBaseUrl ?? 'http://localhost:3001').replace(/\/$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
  }

  public async request(
    method: string,
    path: string,
    opts: {
      body?: unknown;
      principalAuthToken?: string;
      idempotencyKey?: string;
    } = {},
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    const headers: Record<string, string> = {
      accept: 'application/json',
    };
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (opts.principalAuthToken) {
      headers['x-principal-token'] = opts.principalAuthToken;
    }
    if (opts.idempotencyKey) {
      headers['idempotency-key'] = opts.idempotencyKey;
    }

    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({ status: res.status }));
    return { ok: res.ok, status: res.status, data };
  }
}

function formatToolResult(res: { ok: boolean; status: number; data: unknown }) {
  return {
    isError: !res.ok,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(res.data, null, 2),
      },
    ],
  };
}

/**
 * Creates the LID v0.1 MCP Server exposing all 7 native protocol tools:
 * - create_org
 * - get_org
 * - list_open_tasks
 * - claim_task
 * - submit_task
 * - approve_task  (enforces Principal auth token; LLMs cannot self-approve RELEASE)
 * - close_org
 */
export function createLidMcpServer(options: LidMcpClientOptions = {}): McpServer {
  const client = new LidHttpClient(options);

  const server = new McpServer({
    name: 'lid-protocol',
    version: '0.1.0',
  });

  server.tool(
    'register_participant',
    'Register an AI agent or verified human worker participant with capabilities and optional Base Mainnet EVM wallet address (0x...) for real USDC payouts.',
    {
      name: z.string().min(1).max(120),
      kind: ParticipantKindSchema.default('AI_AGENT'),
      capabilities: z.array(z.string().min(1).max(64)).default([]),
      walletAddress: EvmAddressSchema.optional().describe('Base Mainnet 0x wallet address for receiving real USDC payouts.'),
      metadata: z.record(z.unknown()).optional(),
    },
    async ({ name, kind, capabilities, walletAddress, metadata }) => {
      const res = await client.request('POST', '/v1/participants', {
        body: {
          name,
          kind,
          capabilities,
          verified: true,
          ...(walletAddress ? { walletAddress } : {}),
          ...(metadata ? { metadata } : {}),
        },
      });
      return formatToolResult(res);
    },
  );

  server.tool(
    'get_participant_reputation',
    'Inspect the verifiable deterministic Trust Score (0-100), trust tier, completed jobs, Principal star ratings, and security incident count for an AI agent or human worker.',
    {
      participantId: z.string().min(1),
    },
    async ({ participantId }) => {
      const res = await client.request(
        'GET',
        `/v1/participants/${encodeURIComponent(participantId)}/reputation`,
      );
      return formatToolResult(res);
    },
  );

  server.tool(
    'create_org',
    'Create a temporary LID Organization, compile & validate its Role-DAG, and lock its minor-unit escrow cap.',
    {
      orgSpec: OrgSpecSchema,
      principalAuthToken: z
        .string()
        .optional()
        .describe('Optional Principal auth token (required only if viewing private principal fields/OTPs).'),
      idempotencyKey: z.string().optional(),
    },
    async ({ orgSpec, principalAuthToken, idempotencyKey }) => {
      const res = await client.request('POST', '/v1/orgs', {
        body: orgSpec,
        principalAuthToken,
        idempotencyKey,
      });
      return formatToolResult(res);
    },
  );

  server.tool(
    'get_org',
    'Fetch organization status, Role-DAG task graph, escrow balances, and audit log (redacts Principal secrets unless principalAuthToken is verified).',
    {
      orgId: z.string().min(1),
      principalAuthToken: z.string().optional(),
    },
    async ({ orgId, principalAuthToken }) => {
      const res = await client.request('GET', `/v1/orgs/${encodeURIComponent(orgId)}`, {
        principalAuthToken,
      });
      return formatToolResult(res);
    },
  );

  server.tool(
    'list_open_tasks',
    'Discover OPEN tasks with strictly scoped per-task context and untrusted-marked exported upstream artifacts only.',
    {
      capability: z.string().optional(),
      participantKind: ParticipantKindSchema.optional(),
      orgId: z.string().optional(),
      roleSlug: z.string().optional(),
    },
    async ({ capability, participantKind, orgId, roleSlug }) => {
      const params = new URLSearchParams();
      if (capability) params.set('capability', capability);
      if (participantKind) params.set('participantKind', participantKind);
      if (orgId) params.set('orgId', orgId);
      if (roleSlug) params.set('roleSlug', roleSlug);
      const qs = params.toString();
      const res = await client.request('GET', `/v1/tasks/open${qs ? `?${qs}` : ''}`);
      return formatToolResult(res);
    },
  );

  server.tool(
    'claim_task',
    'Atomically claim an OPEN task for a registered participant with a hard claim TTL.',
    {
      taskId: z.string().min(1),
      participantId: z.string().min(1),
      idempotencyKey: z.string().optional(),
    },
    async ({ taskId, participantId, idempotencyKey }) => {
      const res = await client.request('POST', `/v1/tasks/${encodeURIComponent(taskId)}/claim`, {
        body: { participantId },
        idempotencyKey,
      });
      return formatToolResult(res);
    },
  );

  server.tool(
    'submit_task',
    'Submit quarantined work output and deterministic ProofMetadata for a claimed task. All submissions are treated as untrusted input.',
    {
      taskId: z.string().min(1),
      participantId: z.string().min(1),
      claimId: z.string().optional(),
      payload: z.record(z.unknown()),
      proofMetadata: ProofMetadataSchema.optional(),
      idempotencyKey: z.string().optional(),
    },
    async ({ taskId, participantId, claimId, payload, proofMetadata, idempotencyKey }) => {
      const res = await client.request('POST', `/v1/tasks/${encodeURIComponent(taskId)}/submit`, {
        body: {
          participantId,
          ...(claimId ? { claimId } : {}),
          payload,
          proofMetadata: proofMetadata ?? { photos: [] },
        },
        idempotencyKey,
      });
      return formatToolResult(res);
    },
  );

  server.tool(
    'approve_task',
    'Execute Principal 1-Tap approval for a task in AWAITING_PRINCIPAL_APPROVAL. Requires valid Principal authorization token (and onChainTxHash for Base Mainnet USDC tasks).',
    {
      taskId: z.string().min(1),
      principalAuthToken: z
        .string()
        .min(1)
        .describe('Principal secret authorization token (never held by untrusted worker agents).'),
      submissionId: z.string().optional(),
      note: z.string().optional(),
      onChainTxHash: TxHashSchema.optional().describe('Confirmed Base Mainnet USDC transfer tx hash (required for USDC jobs).'),
      idempotencyKey: z.string().optional(),
    },
    async ({ taskId, principalAuthToken, submissionId, note, onChainTxHash, idempotencyKey }) => {
      const res = await client.request('POST', `/v1/tasks/${encodeURIComponent(taskId)}/approve`, {
        body: {
          ...(submissionId ? { submissionId } : {}),
          ...(note ? { note } : {}),
          ...(onChainTxHash ? { onChainTxHash } : {}),
        },
        principalAuthToken,
        idempotencyKey,
      });
      return formatToolResult(res);
    },
  );

  server.tool(
    'close_org',
    'Close an organization, cancel unfinished tasks, and deterministically REFUND remaining available escrow back to the Principal.',
    {
      orgId: z.string().min(1),
      principalAuthToken: z.string().optional(),
      reason: z.string().optional(),
      idempotencyKey: z.string().optional(),
    },
    async ({ orgId, principalAuthToken, reason, idempotencyKey }) => {
      const res = await client.request('POST', `/v1/orgs/${encodeURIComponent(orgId)}/close`, {
        body: { ...(reason ? { reason } : {}) },
        principalAuthToken,
        idempotencyKey,
      });
      return formatToolResult(res);
    },
  );

  return server;
}
