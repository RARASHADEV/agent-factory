# Agent Factory MCP server (prototype)

A thin [Model Context Protocol](https://modelcontextprotocol.io) server that exposes the
`af serve` HTTP surface (AF-53) as MCP tools, so **any** MCP client — Claude Desktop, Claude
Code, Vayu, other agents — can drive Agent Factory **without a bespoke per-client HTTP
integration**.

It owns no AF logic. Every tool forwards to a typed, authenticated `af serve` route; all
validation, queuing, the project guardrail, and the audit journal stay in the service. The
MCP layer is just a standard envelope around the API you already built — write it once, every
agent reuses it.

## Tools (20) — mirror the three service planes

| Plane | Tools |
|-------|-------|
| **Reads — observability** | `af_health`, `af_audit` |
| **Reads — query** | `af_list_projects`, `af_project_status`, `af_list_tasks`, `af_get_task`, `af_list_agents`, `af_get_agent`, `af_list_pipelines`, `af_get_pipeline` |
| **Reads — execution registry** | `af_list_jobs`, `af_get_job` |
| **Mutations** | `af_create_task`, `af_update_task`, `af_create_project`, `af_sync_project`, `af_sync_agents` |
| **Execution (async)** | `af_spawn_job` (→ 202 + ticket, poll `af_get_job` or supply `callback_url`), `af_pause_job`, `af_resume_job` |

## Configuration (env)

| Var | Default | Notes |
|-----|---------|-------|
| `AF_SERVICE_URL` | `http://127.0.0.1:4150` | Base URL of the running `af serve`. It binds to the **Tailscale** interface (never 0.0.0.0), so off-box clients set the tailnet address; on Hanuman alongside the service, `127.0.0.1:4150` works. |
| `AF_SERVICE_SECRET` | — (required) | The same `Authorization: Bearer` secret the service was started with. |

## Transports

Selected via `MCP_TRANSPORT` (default `stdio`):

| Mode | When | Extra env |
|------|------|-----------|
| **stdio** (default) | Client spawns the process (Claude Desktop/Code) | — |
| **http** (streamable-HTTP) | Long-running server other hosts/containers connect to (e.g. **Vayu**) | `MCP_HTTP_PORT` (4151), `MCP_HTTP_BIND` (0.0.0.0), `MCP_HTTP_TOKEN` (optional MCP-layer Bearer), `MCP_HTTP_PATH` (/mcp) |

`MCP_HTTP_TOKEN` guards the MCP endpoint itself and is **distinct** from `AF_SERVICE_SECRET`
(which the tools forward downstream to `af serve`). `GET /healthz` is unauthenticated.

## Build & run

```sh
npm install        # @modelcontextprotocol/sdk
npm run build      # tsc → dist/

# stdio (local client spawns it):
AF_SERVICE_SECRET=… npm run mcp

# http (e.g. for Vayu) — durable via deploy/af-mcp.service, or ad-hoc:
MCP_TRANSPORT=http MCP_HTTP_PORT=4151 MCP_HTTP_TOKEN=… \
  AF_SERVICE_SECRET=… AF_SERVICE_URL=http://100.64.41.76:4150 node dist/mcp/server.js
# → http://0.0.0.0:4151/mcp   (curl http://localhost:4151/healthz → {"ok":true,"tools":20})
```

Vayu (jarvis-research) consumes the **http** endpoint via its MCP-client adapter (JAR-102):
`MCP_SERVERS=[{"alias":"af","transport":"http","url":"http://host.docker.internal:4151/mcp","headers":{"Authorization":"Bearer <MCP_HTTP_TOKEN>"}}]`.

Smoke-test the stdio path without a client:

```sh
printf '%s\n%s\n' \
 '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}' \
 '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
 | AF_SERVICE_SECRET=… node dist/mcp/server.js
```

## Register with a client

**Claude Code:**
```sh
claude mcp add agent-factory \
  --env AF_SERVICE_SECRET=… --env AF_SERVICE_URL=http://127.0.0.1:4150 \
  -- node /home/vanara/projects/agent-factory/dist/mcp/server.js
```

**Claude Desktop** (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "agent-factory": {
      "command": "node",
      "args": ["/home/vanara/projects/agent-factory/dist/mcp/server.js"],
      "env": { "AF_SERVICE_SECRET": "…", "AF_SERVICE_URL": "http://127.0.0.1:4150" }
    }
  }
}
```

**Vayu (jarvis-research):** Vayu currently runs a local Ollama tool-calling loop with its own
`@tool` registry — it is **not yet an MCP client**. To consume this server it needs a one-time
MCP-client adapter that lists this server's tools (`tools/list`) into its Ollama `tools=` array
and routes `tool_calls` → `tools/call`. After that adapter exists, onboarding *any* MCP server
(this one, a Loka one, etc.) is config-only.

## Status

Prototype. Verified: builds clean, lists all 20 tools over the MCP protocol, and forwards a
live call to `af serve` (a wrong-secret `af_health` correctly returns the service's
`HTTP 401`). A full happy-path run needs the real `AF_SERVICE_SECRET`. Errors degrade
gracefully — missing args, a bad secret, or an unreachable service each return an `isError`
tool result rather than crashing.
