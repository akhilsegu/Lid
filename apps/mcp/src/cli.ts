#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createLidMcpServer } from './index.js';

const apiBaseUrl = process.env.LID_API_URL ?? 'http://localhost:3001';
const server = createLidMcpServer({ apiBaseUrl });
const transport = new StdioServerTransport();

await server.connect(transport);
