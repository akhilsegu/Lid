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

    // 1. Verify all 10 required MCP tools are registered
    const listed = await mcpClient.listTools();
    const toolNames = listed.tools.map((t) => t.name).sort();
    expect(toolNames).toEqual([
      'approve_task',
      'claim_task',
      'close_org',
      'create_org',
      'create_sandbox_principal',
      'get_org',
      'get_participant_reputation',
      'list_open_tasks',
      'register_participant',
      'submit_task',
    ]);

    // 1b. Verify Tool Definition Quality (title, rich description, annotations, recursive property descriptions)
    const assertDescribed = (schema: Record<string, any> | undefined, path: string) => {
      if (!schema || typeof schema !== 'object') return;
      if (schema.properties && typeof schema.properties === 'object') {
        for (const [key, prop] of Object.entries<any>(schema.properties)) {
          expect(prop.description, `Missing description on ${path}.${key}`).toBeTruthy();
          expect(String(prop.description).trim().length, `Too short description on ${path}.${key}`).toBeGreaterThanOrEqual(15);
          assertDescribed(prop, `${path}.${key}`);
        }
      }
      if (schema.items && typeof schema.items === 'object') {
        assertDescribed(schema.items, `${path}[]`);
      }
    };
    for (const tool of listed.tools) {
      expect(tool.title, `Missing title on ${tool.name}`).toBeTruthy();
      expect(tool.description && tool.description.length, `Short description on ${tool.name}`).toBeGreaterThanOrEqual(120);
      expect(tool.annotations, `Missing annotations on ${tool.name}`).toBeDefined();
      expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
      expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
      expect(typeof tool.annotations?.idempotentHint).toBe('boolean');
      expect(typeof tool.annotations?.openWorldHint).toBe('boolean');
      assertDescribed(tool.inputSchema as Record<string, any>, tool.name);
    }

    const parseText = (res: Awaited<ReturnType<typeof mcpClient.callTool>>) => {
      const content = res.content as Array<{ type: string; text: string }>;
      return JSON.parse(content[0]!.text);
    };

    // 1c. Verify create_sandbox_principal works natively over MCP (sandbox USD only)
    const sandboxPrincipalRes = await mcpClient.callTool({
      name: 'create_sandbox_principal',
      arguments: {
        name: 'MCP Sandbox Demo Principal',
        budgetCapMinor: 50_000,
      },
    });
    expect(sandboxPrincipalRes.isError).toBe(false);
    const sandboxPrincipalData = parseText(sandboxPrincipalRes);
    expect(sandboxPrincipalData.principal.currency).toBe('USD');
    expect(sandboxPrincipalData.principal.budgetCapMinor).toBe(50_000);
    expect(typeof sandboxPrincipalData.authToken).toBe('string');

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
    expect(names).toContain('create_sandbox_principal');
    expect(names).toContain('register_participant');
    expect(names).toContain('get_participant_reputation');
    expect(names).toContain('create_org');
    expect(names).toHaveLength(10);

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

  it('serves the full Agent-Readable Discovery Suite (/llms.txt, /openapi.json, /.well-known/agent.json, /robots.txt, /sitemap.xml)', async () => {
    const { app, db } = createLidApp({ dbPath: ':memory:' });
    const proxyHeaders = {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'lid-v01.onrender.com',
    };

    // 1. /llms.txt
    const llmsRes = await app.fetch(
      new Request('http://127.0.0.1:3001/llms.txt', { headers: proxyHeaders }),
    );
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get('content-type')).toContain('text/markdown');
    const llmsText = await llmsRes.text();
    expect(llmsText).toContain('https://lid-v01.onrender.com/mcp');
    expect(llmsText).toContain('https://lid-v01.onrender.com/openapi.json');
    expect(llmsText).toContain('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
    expect(llmsText).toContain('register_participant');

    // 2. /openapi.json
    const openApiRes = await app.fetch(
      new Request('http://127.0.0.1:3001/openapi.json', { headers: proxyHeaders }),
    );
    expect(openApiRes.status).toBe(200);
    const openApi = (await openApiRes.json()) as any;
    expect(openApi.openapi).toBe('3.1.0');
    expect(openApi.servers[0].url).toBe('https://lid-v01.onrender.com');
    expect(openApi.components.securitySchemes.PrincipalToken.name).toBe('x-principal-token');
    expect(openApi.paths['/v1/tasks/open']).toBeDefined();
    expect(openApi.paths['/v1/participants']).toBeDefined();
    expect(openApi.paths['/v1/orgs']).toBeDefined();
    expect(openApi.paths['/v1/defi/config']).toBeDefined();

    // 3. /.well-known/agent.json (A2A Agent Card)
    const agentCardRes = await app.fetch(
      new Request('http://127.0.0.1:3001/.well-known/agent.json', { headers: proxyHeaders }),
    );
    expect(agentCardRes.status).toBe(200);
    const agentCard = (await agentCardRes.json()) as any;
    expect(agentCard.url).toBe('https://lid-v01.onrender.com');
    expect(agentCard.documentationUrl).toBe('https://lid-v01.onrender.com/llms.txt');
    expect(agentCard.settlement.defi.chainId).toBe(8453);
    expect(agentCard.interfaces.map((i: { type: string }) => i.type)).toEqual(
      expect.arrayContaining(['mcp', 'openapi', 'lid-manifest', 'llms-txt']),
    );

    // 4. /.well-known/lid.json cross-links
    const lidManifestRes = await app.fetch(
      new Request('http://127.0.0.1:3001/.well-known/lid.json', { headers: proxyHeaders }),
    );
    expect(lidManifestRes.status).toBe(200);
    const lidManifest = (await lidManifestRes.json()) as any;
    expect(lidManifest.endpoints.llmsTxt).toBe('https://lid-v01.onrender.com/llms.txt');
    expect(lidManifest.endpoints.openApi).toBe('https://lid-v01.onrender.com/openapi.json');
    expect(lidManifest.endpoints.agentCard).toBe('https://lid-v01.onrender.com/.well-known/agent.json');
    expect(lidManifest.defi.chainId).toBe(8453);

    // 5. /robots.txt
    const robotsRes = await app.fetch(
      new Request('http://127.0.0.1:3001/robots.txt', { headers: proxyHeaders }),
    );
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.headers.get('content-type')).toContain('text/plain');
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain('User-agent: GPTBot');
    expect(robotsText).toContain('User-agent: ClaudeBot');
    expect(robotsText).toContain('User-agent: PerplexityBot');
    expect(robotsText).toContain('Disallow: /worker/');
    expect(robotsText).toContain('Sitemap: https://lid-v01.onrender.com/sitemap.xml');

    // 6. /sitemap.xml
    const sitemapRes = await app.fetch(
      new Request('http://127.0.0.1:3001/sitemap.xml', { headers: proxyHeaders }),
    );
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get('content-type')).toContain('application/xml');
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).toContain('<loc>https://lid-v01.onrender.com/llms.txt</loc>');
    expect(sitemapXml).toContain('<loc>https://lid-v01.onrender.com/openapi.json</loc>');
    expect(sitemapXml).toContain('<loc>https://lid-v01.onrender.com/.well-known/agent.json</loc>');
    expect(sitemapXml).toContain('<loc>https://lid-v01.onrender.com/.well-known/mcp/server-card.json</loc>');

    // 7. /.well-known/mcp/server-card.json (Smithery / Official MCP Registry card)
    const cardRes = await app.fetch(
      new Request('http://127.0.0.1:3001/.well-known/mcp/server-card.json', { headers: proxyHeaders }),
    );
    expect(cardRes.status).toBe(200);
    const card = (await cardRes.json()) as any;
    expect(card.name).toBe('io.github.lokesh1011/lid');
    expect(card.remotes[0].url).toBe('https://lid-v01.onrender.com/mcp');
    expect(card.tools).toContain('register_participant');

    // 8. Built-in privacy-preserving visitor & agent analytics (/v1/stats/visit + /v1/stats)
    const visitRes = await app.fetch(
      new Request('http://127.0.0.1:3001/v1/stats/visit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'TestBrowser/1.0' },
        body: JSON.stringify({ path: '/' }),
      }),
    );
    expect(visitRes.status).toBe(201);

    const statsRes = await app.fetch(new Request('http://127.0.0.1:3001/v1/stats'));
    expect(statsRes.status).toBe(200);
    const stats = ((await statsRes.json()) as any).stats;
    expect(stats.traffic.totalPageVisits).toBe(1);
    expect(stats.traffic.uniqueVisitors).toBe(1);
    expect(stats.traffic.discoveryFetches).toBeGreaterThanOrEqual(4);

    db.close();
  });
});
