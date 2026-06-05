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

## Build & run

```sh
npm install        # @modelcontextprotocol/sdk
npm run build      # tsc → dist/
AF_SERVICE_SECRET=… npm run mcp     # or: node dist/mcp/server.js
```

Transport is **stdio** — the MCP client spawns the process and speaks JSON-RPC over
stdin/stdout. Smoke-test without a client:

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
