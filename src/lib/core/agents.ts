// src/lib/core/agents.ts
// AF-59: Presentation-free core read ops for the `agent` command family.
//
// Returns structured data only — no console.*, no chalk, no process.exit. The CLI
// (src/commands/agent.ts) formats the result for the terminal; the HTTP query plane
// (AF-59) serializes the SAME data as JSON. Both read from the agent registry
// (markdown files under AGENTS_DIR) so behaviour can never drift.
//
// The CLI's `agentListCommand` / `agentShowCommand` keep their presentation logic;
// these helpers expose the underlying registry read in a presentation-free form.

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import matter from 'gray-matter';
import { AGENTS_DIR } from '../constants.js';
import type { AgentFile, AgentMeta } from '../../commands/agent.js';

/** Result of {@link listAgents}. */
export interface AgentListResult {
  agents: AgentFile[];
}

/** Result of {@link showAgent}. */
export interface AgentShowResult {
  agent: AgentFile;
  /** Raw markdown file content (frontmatter + body). */
  raw: string;
}

/**
 * List every agent in the registry (markdown files under AGENTS_DIR).
 * Mirrors `af agent list`. Returns an empty array when the registry is absent.
 */
export function listAgents(): AgentListResult {
  if (!existsSync(AGENTS_DIR)) return { agents: [] };
  const files = readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md'));
  const agents: AgentFile[] = files.map((f) => {
    const filePath = join(AGENTS_DIR, f);
    const raw = readFileSync(filePath, 'utf-8');
    const { data, content } = matter(raw);
    return { meta: data as AgentMeta, content, filePath };
  });
  return { agents };
}

/**
 * Fetch a single agent by slug. Mirrors `af agent show`.
 *
 * @returns null if the agent does not exist in the registry.
 */
export function showAgent(slug: string): AgentShowResult | null {
  const filePath = join(AGENTS_DIR, `${slug}.md`);
  if (!existsSync(filePath)) return null;
  const raw = readFileSync(filePath, 'utf-8');
  const { data, content } = matter(raw);
  return { agent: { meta: data as AgentMeta, content, filePath }, raw };
}

// ── AF-73: one-store integrity check ─────────────────────────────────────────
//
// The agents directory is the single store: exactly one file per agent, named
// after it. Older versions live in git history, never as extra files, so an
// agent reading the folder can only ever find the current definition.

/** One problem found by {@link checkAgentStore}. */
export interface AgentStoreProblem {
  /** File name inside the agents directory. */
  file: string;
  problem: string;
}

/** A valid agent slug: lowercase words joined by single hyphens. */
export const AGENT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** File names that look like a kept old version rather than a separate agent. */
const OLD_VERSION_RE = /(?:-v\d+|-old|-copy|-backup|-bak)$/;

/**
 * Check the agents directory for anything that breaks "one current file per
 * agent". Returns an empty array when the store is clean.
 */
export function checkAgentStore(dir: string = AGENTS_DIR): AgentStoreProblem[] {
  if (!existsSync(dir)) return [];
  const problems: AgentStoreProblem[] = [];
  const seen = new Map<string, string>();

  for (const file of readdirSync(dir).sort()) {
    if (file.startsWith('.')) continue; // .gitkeep and similar
    if (!file.endsWith('.md')) {
      problems.push({ file, problem: 'not an agent file (only <name>.md belongs here)' });
      continue;
    }
    const base = file.slice(0, -3);
    if (!AGENT_SLUG_RE.test(base)) {
      problems.push({ file, problem: 'file name must be lowercase words joined by hyphens, e.g. devops-engineer.md' });
    } else if (OLD_VERSION_RE.test(base)) {
      problems.push({ file, problem: 'looks like an old version; old versions belong in git history, not in the folder' });
    }

    let data: Record<string, unknown>;
    try {
      data = matter(readFileSync(join(dir, file), 'utf-8')).data;
    } catch (err) {
      problems.push({ file, problem: `frontmatter cannot be read: ${(err as Error).message}` });
      continue;
    }
    const slug = typeof data.slug === 'string' ? data.slug : undefined;
    if (!slug) {
      problems.push({ file, problem: 'missing "slug" in frontmatter' });
    } else if (slug !== base) {
      problems.push({ file, problem: `slug "${slug}" does not match the file name "${base}"` });
    }
    if (typeof data.name !== 'string' || !data.name.trim()) {
      problems.push({ file, problem: 'missing "name" in frontmatter' });
    }
    const key = (slug ?? base).toLowerCase();
    const other = seen.get(key);
    if (other) {
      problems.push({ file, problem: `same agent as ${other}` });
    } else {
      seen.set(key, file);
    }
  }
  return problems;
}
