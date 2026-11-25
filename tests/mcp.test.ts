import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createLidApp } from '@lid/api';
import { createLidMcpServer } from '@lid/mcp';

describe('@lid/mcp — Native MCP Server Tools & Safety Enforcement', () => {
  it('exposes all 7 LID tools and enforces Principal auth on approve_task', async () => {
    const { app, service, db } = createLidApp({ dbPath: ':memory:' });

    const { principal, authToken: principalToken } = service.createPrincipal({
      name: 'MCP Principal',
      budgetCapMinor: 100_000,
      currency: 'USD',
    });
    const aiWorker = service.createParticipant({
      name: 'MCP Agent Worker',
      kind: 'AI_AGENT',
      capabilities: ['triage'],
    });

    const mcpServer = createLidMcpServer({
      apiBaseUrl: 'http://lid.mcp',
      fetchFn: async (input, init) => app.fetch(new Request(input, init)),
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: 'test-agent', version: '0.1.0' });

    await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);

    // 1. Verify all 7 required MCP tools are registered
    const listed = await mcpClient.listTools();
    const toolNames = listed.tools.map((t) => t.name).sort();
    expect(toolNames).toEqual([
      'approve_task',
      'claim_task',
      'close_org',
      'create_org',
      'get_org',
      'list_open_tasks',
      'submit_task',
    ]);

    const parseText = (res: Awaited<ReturnType<typeof mcpClient.callTool>>) => {
      const content = res.content as Array<{ type: string; text: string }>;
      return JSON.parse(content[0]!.text);
    };

    // 2. create_org
    const createdRes = await mcpClient.callTool({
      name: 'create_org',
      arguments: {
        orgSpec: {
          principalId: principal.id,
          title: 'MCP Test Org',
          currency: 'USD',
          budgetCapMinor: 15_000,
          ttlSeconds: 3600,
          autoCloseOnComplete: false,
          roles: [
            {
              slug: 'triage-role',
              title: 'Triage Role',
              description: 'Produce triage report requiring Principal approval',
              participantKind: 'AI_AGENT',
              requiredCapabilities: ['triage'],
              dependsOn: [],
              budgetMinor: 10_000,
              claimTtlSeconds: 600,
              taskPayload: { symptom: 'pressure drop' },
              acceptance: {
                jsonSchema: { type: 'object', required: ['diagnosis'] },
                requirePrincipalApproval: true,
                exportFields: ['diagnosis'],
              },
            },
          ],
        },
      },
    });
    expect(createdRes.isError).toBe(false);
    const orgId = parseText(createdRes).organization.id as string;

    // 3. list_open_tasks
    const openRes = await mcpClient.callTool({
      name: 'list_open_tasks',
      arguments: { capability: 'triage', orgId },
    });
    const tasks = parseText(openRes).tasks;
    expect(tasks).toHaveLength(1);
    const taskId = tasks[0].id as string;

    // 4. claim_task
    const claimRes = await mcpClient.callTool({
      name: 'claim_task',
      arguments: { taskId, participantId: aiWorker.id },
    });
    expect(claimRes.isError).toBe(false);

    // 5. submit_task
    const submitRes = await mcpClient.callTool({
      name: 'submit_task',
      arguments: {
        taskId,
        participantId: aiWorker.id,
        payload: { diagnosis: 'ruptured supply line' },
      },
    });
    expect(submitRes.isError).toBe(false);
    expect(parseText(submitRes).submission.status).toBe('AWAITING_PRINCIPAL_APPROVAL');

    // 6a. approve_task with forged token MUST FAIL CLOSED (Invariant #1)
    const rogueApprove = await mcpClient.callTool({
      name: 'approve_task',
      arguments: { taskId, principalAuthToken: 'forged_llm_token' },
    });
    expect(rogueApprove.isError).toBe(true);
    expect(parseText(rogueApprove).error.code).toBe('FORBIDDEN');

    // 6b. approve_task with real Principal auth token succeeds
    const realApprove = await mcpClient.callTool({
      name: 'approve_task',
      arguments: { taskId, principalAuthToken: principalToken, note: 'Approved via MCP' },
    });
    expect(realApprove.isError).toBe(false);
    expect(parseText(realApprove).balances.releasedMinor).toBe(10_000);

    // 7. get_org & close_org (refunds unused $50 contingency)
    const orgBeforeClose = await mcpClient.callTool({
      name: 'get_org',
      arguments: { orgId },
    });
    expect(parseText(orgBeforeClose).organization.balances.availableEscrowMinor).toBe(5_000);

    const closedRes = await mcpClient.callTool({
      name: 'close_org',
      arguments: { orgId, principalAuthToken: principalToken, reason: 'Done via MCP' },
    });
    expect(closedRes.isError).toBe(false);
    expect(parseText(closedRes).balances.refundedMinor).toBe(5_000);

    await mcpClient.close();
    await mcpServer.close();
    db.close();
  });
});
