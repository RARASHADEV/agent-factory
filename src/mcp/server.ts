#!/usr/bin/env node
/**
 * Agent Factory MCP server (prototype).
 *
 * Exposes the `af serve` HTTP surface (AF-53) as Model Context Protocol tools so
 * any MCP client — Claude Desktop/Code, Vayu, other agents — can drive Agent
 * Factory without a bespoke per-client HTTP integration. This is a *thin
 * wrapper*: every tool forwards to a typed `af serve` route (see af-client.ts).
 *
 * Transport: stdio (the client spawns this process and talks JSON-RPC over
 * stdin/stdout). Run after `npm run build`:
 *
 *   AF_SERVICE_SECRET=… AF_SERVICE_URL=http://127.0.0.1:4150 node dist/mcp/server.js
 *
 * Tool surface mirrors the three service planes:
 *   - reads      (projects/status/tasks/agents/pipelines/jobs/audit/health)
 *   - mutations  (create/update task, create project, sync)
 *   - execution  (spawn job — async; returns a ticket, result via callback/poll)
 */
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { afRequest, serviceConfigError, AF_BASE } from './af-client.js';

type Json = Record<string, unknown>;

interface ServiceCall {
  method: string;
  path: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
}

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Json;
  /** Map validated args → the AF route to call. Throw Error(msg) for a bad arg. */
  build: (args: Json) => ServiceCall;
}

// ── small JSON-schema helpers (no zod dependency for the prototype) ───────────

function schema(props: Record<string, Json>, required: string[] = []): Json {
  return { type: 'object', properties: props, required, additionalProperties: false };
}
const str = (description: string): Json => ({ type: 'string', description });
const strEnum = (values: string[], description: string): Json => ({
  type: 'string',
  enum: values,
  description,
});

/** Require a non-empty string arg or throw a clear error the client will see. */
function reqStr(args: Json, key: string): string {
  const v = args[key];
  if (typeof v !== 'string' || !v.trim()) {
    throw new Error(`Missing required argument '${key}'.`);
  }
  return v.trim();
}
function optStr(args: Json, key: string): string | undefined {
  const v = args[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}
const enc = encodeURIComponent;

// ── tool catalogue (one entry per af serve route) ─────────────────────────────

const TOOLS: ToolDef[] = [
  // ── reads: observability ────────────────────────────────────────────────
  {
    name: 'af_health',
    description: "Service health: { ok, running, queued, capacity }. Use to check af serve is up.",
    inputSchema: schema({}),
    build: () => ({ method: 'GET', path: '/health' }),
  },
  {
    name: 'af_audit',
    description: 'Cross-plane audit journal — every job/inquiry/instruction with timestamps. Filter by project, caller, plane (execution|query|mutation), op, or since (ISO).',
    inputSchema: schema({
      project: str('Project prefix filter, e.g. "AF".'),
      caller: str('Caller filter.'),
      plane: strEnum(['execution', 'query', 'mutation'], 'Plane filter.'),
      op: str('Operation filter.'),
      since: str('ISO timestamp lower bound.'),
      limit: str('Max rows (string integer).'),
    }),
    build: (a) => ({
      method: 'GET',
      path: '/audit',
      query: {
        project: optStr(a, 'project'),
        caller: optStr(a, 'caller'),
        plane: optStr(a, 'plane'),
        op: optStr(a, 'op'),
        since: optStr(a, 'since'),
        limit: optStr(a, 'limit'),
      },
    }),
  },

  // ── reads: query plane ──────────────────────────────────────────────────
  {
    name: 'af_list_projects',
    description: 'List all Agent Factory projects (prefix, name, summary).',
    inputSchema: schema({}),
    build: () => ({ method: 'GET', path: '/projects' }),
  },
  {
    name: 'af_project_status',
    description: 'Status overview for one project (mirrors `af status -p`).',
    inputSchema: schema({ project: str('Project prefix, e.g. "AF".') }, ['project']),
    build: (a) => ({ method: 'GET', path: `/projects/${enc(reqStr(a, 'project'))}/status` }),
  },
  {
    name: 'af_list_tasks',
    description: "List a project's tasks, optionally filtered by status (mirrors `af task list`).",
    inputSchema: schema(
      { project: str('Project prefix, e.g. "AF".'), status: str('Optional status filter.') },
      ['project'],
    ),
    build: (a) => ({
      method: 'GET',
      path: `/projects/${enc(reqStr(a, 'project'))}/tasks`,
      query: { status: optStr(a, 'status') },
    }),
  },
  {
    name: 'af_get_task',
    description: 'Show one task by ticket (e.g. "AF-69"). 404 if it does not exist.',
    inputSchema: schema({ ticket: str('Ticket ref, e.g. "AF-69".') }, ['ticket']),
    build: (a) => ({ method: 'GET', path: `/tasks/${enc(reqStr(a, 'ticket'))}` }),
  },
  {
    name: 'af_list_agents',
    description: 'List the agent registry (mirrors `af agent list`).',
    inputSchema: schema({}),
    build: () => ({ method: 'GET', path: '/agents' }),
  },
  {
    name: 'af_get_agent',
    description: 'Show one agent by slug.',
    inputSchema: schema({ slug: str('Agent slug, e.g. "engineer".') }, ['slug']),
    build: (a) => ({ method: 'GET', path: `/agents/${enc(reqStr(a, 'slug'))}` }),
  },
  {
    name: 'af_list_pipelines',
    description: 'List pipeline runs (mirrors `af pipeline status`).',
    inputSchema: schema({}),
    build: () => ({ method: 'GET', path: '/pipelines' }),
  },
  {
    name: 'af_get_pipeline',
    description: 'Show one pipeline run by ticket.',
    inputSchema: schema({ ticket: str('Pipeline ticket ref.') }, ['ticket']),
    build: (a) => ({ method: 'GET', path: `/pipelines/${enc(reqStr(a, 'ticket'))}` }),
  },

  // ── reads: execution registry ───────────────────────────────────────────
  {
    name: 'af_list_jobs',
    description: 'List execution jobs (in-flight + history), filter by project/status.',
    inputSchema: schema({
      project: str('Project prefix filter.'),
      status: str('Status filter (queued|running|completed|failed|…).'),
    }),
    build: (a) => ({
      method: 'GET',
      path: '/jobs',
      query: { project: optStr(a, 'project'), status: optStr(a, 'status') },
    }),
  },
  {
    name: 'af_get_job',
    description: 'Inspect one job by id → { id, kind, project, status, startedAt, completedAt, result }.',
    inputSchema: schema({ id: str('Job id (the ticket returned by af_spawn_job).') }, ['id']),
    build: (a) => ({ method: 'GET', path: `/jobs/${enc(reqStr(a, 'id'))}` }),
  },

  // ── mutations ───────────────────────────────────────────────────────────
  {
    name: 'af_create_task',
    description: 'Create a task in a project (mirrors `af task create`).',
    inputSchema: schema(
      {
        project: str('Project prefix, e.g. "AF".'),
        title: str('Task title.'),
        description: str('Optional task description/body.'),
      },
      ['project', 'title'],
    ),
    build: (a) => ({
      method: 'POST',
      path: `/projects/${enc(reqStr(a, 'project'))}/tasks`,
      body: {
        title: reqStr(a, 'title'),
        ...(optStr(a, 'description') ? { description: optStr(a, 'description') } : {}),
      },
    }),
  },
  {
    name: 'af_update_task',
    description: 'Update a task: move status, (re)assign, or append a log entry (mirrors `af task move/assign/log`). Provide at least one of status/assignee/log.',
    inputSchema: schema(
      {
        ticket: str('Ticket ref, e.g. "AF-69".'),
        status: str('New status (e.g. "In Progress").'),
        assignee: str('New assignee.'),
        log: str('A log entry to append.'),
      },
      ['ticket'],
    ),
    build: (a) => {
      const body: Json = {};
      const status = optStr(a, 'status');
      const assignee = optStr(a, 'assignee');
      const log = optStr(a, 'log');
      if (status) body.status = status;
      if (assignee) body.assignee = assignee;
      if (log) body.log = log;
      if (Object.keys(body).length === 0) {
        throw new Error('Provide at least one of: status, assignee, log.');
      }
      return { method: 'PATCH', path: `/tasks/${enc(reqStr(a, 'ticket'))}`, body };
    },
  },
  {
    name: 'af_create_project',
    description: 'Initialise a new project workspace (mirrors `af init`).',
    inputSchema: schema(
      { prefix: str('Project prefix, e.g. "AF".'), name: str('Optional human name.') },
      ['prefix'],
    ),
    build: (a) => ({
      method: 'POST',
      path: '/projects',
      body: {
        prefix: reqStr(a, 'prefix'),
        ...(optStr(a, 'name') ? { name: optStr(a, 'name') } : {}),
      },
    }),
  },
  {
    name: 'af_sync_project',
    description: 'Synchronise a project with Loka (mirrors `af sync`).',
    inputSchema: schema(
      { project: str('Project prefix.'), mode: str('Optional sync mode.') },
      ['project'],
    ),
    build: (a) => ({
      method: 'POST',
      path: '/sync',
      body: {
        project: reqStr(a, 'project'),
        ...(optStr(a, 'mode') ? { mode: optStr(a, 'mode') } : {}),
      },
    }),
  },
  {
    name: 'af_sync_agents',
    description: 'Import/refresh agents from the upstream platform (mirrors `af agent sync`).',
    inputSchema: schema({}),
    build: () => ({ method: 'POST', path: '/agents/sync' }),
  },

  // ── execution plane (async) ─────────────────────────────────────────────
  {
    name: 'af_spawn_job',
    description: 'Enqueue an execution job (async). Returns 202 + a job ticket immediately; '
      + 'poll af_get_job or supply callback_url for push. kind=agent spawns one agent; '
      + 'orchestration/pipeline run multi-step flows.',
    inputSchema: schema(
      {
        kind: strEnum(['agent', 'orchestration', 'pipeline'], 'Job kind.'),
        project: str('Project prefix, e.g. "AF" (required — never guessed).'),
        objective: str('What the job should accomplish.'),
        role: str('Agent role/slug (for kind=agent), e.g. "engineer".'),
        domain: str('Domain (for kind=orchestration).'),
        name: str('Pipeline/flow name (for kind=pipeline).'),
        callback_url: str('Optional URL to POST { jobId, status, result } on completion.'),
      },
      ['kind', 'project', 'objective'],
    ),
    build: (a) => ({
      method: 'POST',
      path: '/jobs',
      body: {
        kind: reqStr(a, 'kind'),
        project: reqStr(a, 'project'),
        objective: reqStr(a, 'objective'),
        ...(optStr(a, 'role') ? { role: optStr(a, 'role') } : {}),
        ...(optStr(a, 'domain') ? { domain: optStr(a, 'domain') } : {}),
        ...(optStr(a, 'name') ? { name: optStr(a, 'name') } : {}),
        ...(optStr(a, 'callback_url') ? { callback_url: optStr(a, 'callback_url') } : {}),
      },
    }),
  },
  {
    name: 'af_pause_job',
    description: 'Pause a running pipeline job.',
    inputSchema: schema({ id: str('Job id.') }, ['id']),
    build: (a) => ({ method: 'POST', path: `/jobs/${enc(reqStr(a, 'id'))}/pause` }),
  },
  {
    name: 'af_resume_job',
    description: 'Resume a paused pipeline job.',
    inputSchema: schema({ id: str('Job id.') }, ['id']),
    build: (a) => ({ method: 'POST', path: `/jobs/${enc(reqStr(a, 'id'))}/resume` }),
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// ── server factory ────────────────────────────────────────────────────────────

/** Build a configured MCP Server with the tool handlers. A fresh instance is
 *  created per stateless HTTP request, or once for the stdio transport. */
function buildServer(): Server {
  const server = new Server(
    { name: 'agent-factory', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = BY_NAME.get(req.params.name);
    if (!tool) {
      return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${req.params.name}` }] };
    }

    const configError = serviceConfigError();
    if (configError) {
      return { isError: true, content: [{ type: 'text', text: configError }] };
    }

    const args = (req.params.arguments ?? {}) as Json;
    let call: ServiceCall;
    try {
      call = tool.build(args);
    } catch (err) {
      // Bad/missing argument — surface a clear message, no request made.
      return { isError: true, content: [{ type: 'text', text: (err as Error).message }] };
    }

    try {
      const res = await afRequest(call.method, call.path, { query: call.query, body: call.body });
      const summary = `${call.method} ${call.path} → HTTP ${res.status}`;
      const bodyText =
        typeof res.body === 'string' ? res.body : JSON.stringify(res.body, null, 2);
      return {
        isError: !res.ok,
        content: [{ type: 'text', text: `${summary}\n${bodyText}` }],
      };
    } catch (err) {
      // Transport failure (service down / unreachable) — report, never crash.
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Could not reach af serve at ${AF_BASE} (${(err as Error).message}). `
              + 'Is the service running and AF_SERVICE_URL correct?',
          },
        ],
      };
    }
  });

  return server;
}

// ── transports ─────────────────────────────────────────────────────────────────

async function runStdio(): Promise<void> {
  await buildServer().connect(new StdioServerTransport());
  // stderr is safe for logs (stdout is the JSON-RPC channel).
  console.error(`agent-factory MCP server (stdio) ready (${TOOLS.length} tools) → ${AF_BASE}`);
}

/** Read + JSON-parse a request body (bounded). Returns undefined for empty. */
function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 4_000_000) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : undefined);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  opts: { token: string; path: string },
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');

  // Unauthenticated liveness probe.
  if (req.method === 'GET' && url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, tools: TOOLS.length }));
    return;
  }
  if (url.pathname !== opts.path) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
    return;
  }
  // Optional MCP-layer bearer — distinct from the AF_SERVICE_SECRET the tools
  // forward downstream. Guards the MCP endpoint itself on a shared network.
  if (opts.token) {
    if (req.headers['authorization'] !== `Bearer ${opts.token}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
  }

  // Stateless Streamable HTTP: a fresh server + transport per request.
  const body = req.method === 'POST' ? await readBody(req) : undefined;
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

async function runHttp(): Promise<void> {
  const port = Number(process.env.MCP_HTTP_PORT ?? 4151);
  const host = process.env.MCP_HTTP_BIND ?? '0.0.0.0';
  const token = process.env.MCP_HTTP_TOKEN ?? '';
  const path = process.env.MCP_HTTP_PATH ?? '/mcp';

  const httpServer = createHttpServer((req, res) => {
    handleHttp(req, res, { token, path }).catch((err) => {
      console.error('HTTP handler error:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'internal error' }));
      }
    });
  });
  httpServer.listen(port, host, () => {
    console.error(
      `agent-factory MCP server (http) on http://${host}:${port}${path} `
        + `(${TOOLS.length} tools) → ${AF_BASE}${token ? ' [bearer required]' : ' [no MCP auth]'}`,
    );
  });
}

async function main(): Promise<void> {
  const transport = (process.env.MCP_TRANSPORT ?? 'stdio').toLowerCase();
  if (transport === 'http' || transport === 'streamable-http') {
    await runHttp();
  } else {
    await runStdio();
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
