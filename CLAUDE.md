# Agent Factory

CLI tool for spawning and managing AI agents across projects.

## Stack

TypeScript, Node.js, Claude Agent SDK

## Commands

- `npm run build` — compile TypeScript (`src/` → `dist/`)
- `npm run dev` — watch mode
- `npx tsc --noEmit` — type check without emitting
- `npx tsx --test src/__tests__/*.test.ts` — run tests

## Deploy (local CLI)

After merging to master:

- [ ] `git checkout master && git pull origin master`
- [ ] `npm run build`
- [ ] Verify: `af help`

No server, no CI. Rebuild = deployed.

## Conventions

- Agents: markdown files in `agents/` (frontmatter + prompt), one file per agent. Edit them only in the web UI (`web/`, port 3500): every save is a git commit. The CLI and Claude Code only read them; `~/.claude/agents` is generated (watcher `af-agents-export`).
- CLI commands live in `src/program.ts`; `af help` is generated from `HELP_GROUPS` there. Renamed commands stay as hidden aliases that print the new name.
- Tasks: markdown files in `.af/tasks/<status>/`
- Feature flags: `ENABLE_AF_XX` in `src/lib/constants.ts`
- Commits: `AF-XX: description`
- Branches: `engineer/AF-XX`
- PRs: `gh pr create --base master`
