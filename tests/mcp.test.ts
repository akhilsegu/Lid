import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createLidApp } from '@lid/api';
import { createLidMcpServer } from '@lid/mcp';

describe('@lid/mcp — Native MCP Server Tools, Remote HTTP /mcp & Safety Enforcement', () => {
  it('exposes all 8 LID tools (including register_participant) and enforces Principal auth on approve_task', async () => {
    const { app, service, db } = createLidApp({ dbPath: ':memory:' });

    const { principal, authToken: principalToken } = service.createPrincipal({
      name: 'MCP Principal',
      budgetCapMinor: 100_000,
      currency: 'USD',
    });

    const mcpServer = createLidMcpServer({
      apiBaseUrl: 'http://lid.mcp',
      fetchFn: async (input, init) => app.fetch(new Request(input, init)),
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: 'test-agent', version: '0.1.0' });

    await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);

    // 1. Verify all 9 required MCP tools are registered
    const listed = await mcpClient.listTools();
    const toolNames = listed.tools.map((t) => t.name).sort();
    expect(toolNames).toEqual([
      'approve_task',
      'claim_task',
      'close_org',
      'create_org',
      'get_org',
      'get_participant_reputation',
      'list_open_tasks',
      'register_participant',
      'submit_task',
    ]);

    const parseText = (res: Awaited<ReturnType<typeof mcpClient.callTool>>) => {
      const content = res.content as Array<{ type: string; text: string }>;
      return JSON.parse(content[0]!.text);
    };

    // 2. register_participant natively over MCP
    const regRes = await mcpClient.callTool({
      name: 'register_participant',
      arguments: {
        name: 'MCP Self-Registered AI Worker',
        kind: 'AI_AGENT',
        capabilities: ['triage'],
      },
    });
    expect(regRes.isError).toBe(false);
    const aiWorkerId = parseText(regRes).participant.id as string;

    // 3. create_org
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

    // 4. list_open_tasks
    const openRes = await mcpClient.callTool({
      name: 'list_open_tasks',
      arguments: { capability: 'triage', orgId },
    });
    const tasks = parseText(openRes).tasks;
    expect(tasks).toHaveLength(1);
    const taskId = tasks[0].id as string;

    // 5. claim_task
    const claimRes = await mcpClient.callTool({
      name: 'claim_task',
      arguments: { taskId, participantId: aiWorkerId },
    });
    expect(claimRes.isError).toBe(false);

    // 6. submit_task
    const submitRes = await mcpClient.callTool({
      name: 'submit_task',
      arguments: {
        taskId,
        participantId: aiWorkerId,
        payload: { diagnosis: 'ruptured supply line' },
      },
    });
    expect(submitRes.isError).toBe(false);
    expect(parseText(submitRes).submission.status).toBe('AWAITING_PRINCIPAL_APPROVAL');

    // 7a. approve_task with forged token MUST FAIL CLOSED (Invariant #1)
    const rogueApprove = await mcpClient.callTool({
      name: 'approve_task',
      arguments: { taskId, principalAuthToken: 'forged_llm_token' },
    });
    expect(rogueApprove.isError).toBe(true);
    expect(parseText(rogueApprove).error.code).toBe('FORBIDDEN');

    // 7b. approve_task with real Principal auth token succeeds
    const realApprove = await mcpClient.callTool({
      name: 'approve_task',
      arguments: { taskId, principalAuthToken: principalToken, note: 'Approved via MCP' },
    });
    expect(realApprove.isError).toBe(false);
    expect(parseText(realApprove).balances.releasedMinor).toBe(10_000);

    // 8. get_org & close_org (refunds unused $50 contingency)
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

  it('serves remote Streamable HTTP MCP at POST /mcp and agent discovery manifest at /.well-known/lid.json', async () => {
    const { app, db } = createLidApp({ dbPath: ':memory:' });

    // 1. Agent discovery manifest
    const manifestRes = await app.fetch(
      new Request('https://lid-v01.onrender.com/.well-known/lid.json'),
    );
    expect(manifestRes.status).toBe(200);
    const manifest = (await manifestRes.json()) as any;
    expect(manifest.protocol).toBe('LID');
    expect(manifest.mcp.url).toBe('https://lid-v01.onrender.com/mcp');
    expect(manifest.mcp.tools).toContain('register_participant');

    const mcpRpc = async (body: Record<string, unknown>) => {
      const res = await app.fetch(
        new Request('https://lid-v01.onrender.com/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify(body),
        }),
      );
      expect(res.status).toBe(200);
      return (await res.json()) as any;
    };

    // 2. Remote MCP initialize
    const init = await mcpRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'remote-agent', version: '1.0.0' },
      },
    });
    expect(init.result.serverInfo.name).toBe('lid-protocol');

    // 3. Remote MCP tools/list
    const list = await mcpRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });
    const names = list.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toContain('register_participant');
    expect(names).toContain('get_participant_reputation');
    expect(names).toContain('create_org');
    expect(names).toHaveLength(9);

    // 4. Remote MCP tools/call -> register_participant + get_participant_reputation
    const call = await mcpRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'register_participant',
        arguments: {
          name: 'Remote Cloud Agent',
          kind: 'AI_AGENT',
          capabilities: ['plumbing-diagnostics'],
        },
      },
    });
    expect(call.result.isError).toBe(false);
    const registered = JSON.parse(call.result.content[0].text);
    expect(registered.participant.name).toBe('Remote Cloud Agent');

    const repCall = await mcpRpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'get_participant_reputation',
        arguments: { participantId: registered.participant.id },
      },
    });
    expect(repCall.result.isError).toBe(false);
    const rep = JSON.parse(repCall.result.content[0].text).reputation;
    expect(rep.trustScore).toBe(50);
    expect(rep.tier).toBe('NEW');

    db.close();
  });
});
