/**
 * AF-73: checkAgentStore — the agents folder holds exactly one current file per agent.
 *
 *   npx tsx --test src/__tests__/agent-store.test.ts
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { checkAgentStore } from '../lib/core/agents.js';

let dir: string;

function agent(file: string, fm: Record<string, string>): void {
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join('\n');
  writeFileSync(join(dir, file), `---\n${lines}\n---\n\n# Instructions\n`, 'utf-8');
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'af-agent-store-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('checkAgentStore', () => {
  it('passes a clean store', () => {
    agent('architect.md', { slug: 'architect', name: 'Architect' });
    agent('devops-engineer.md', { slug: 'devops-engineer', name: 'DevOps Engineer' });
    writeFileSync(join(dir, '.gitkeep'), '');
    assert.deepEqual(checkAgentStore(dir), []);
  });

  it('returns nothing for a missing folder', () => {
    assert.deepEqual(checkAgentStore(join(dir, 'nope')), []);
  });

  it('flags a slug that does not match the file name', () => {
    agent('architect.md', { slug: 'engineer', name: 'Architect' });
    const p = checkAgentStore(dir);
    assert.equal(p.length, 1);
    assert.match(p[0].problem, /does not match/);
  });

  it('flags file names with spaces or capitals', () => {
    agent('agent smith.md', { slug: "'agent smith'", name: 'Agent Smith' });
    agent('Coach.md', { slug: 'Coach', name: 'Coach' });
    const files = checkAgentStore(dir).map((p) => p.file);
    assert.ok(files.includes('agent smith.md'));
    assert.ok(files.includes('Coach.md'));
  });

  it('flags files that look like kept old versions', () => {
    agent('architect.md', { slug: 'architect', name: 'Architect' });
    agent('architect-v2.md', { slug: 'architect-v2', name: 'Architect' });
    agent('architect-old.md', { slug: 'architect-old', name: 'Architect' });
    const files = checkAgentStore(dir).map((p) => p.file);
    assert.deepEqual(files.sort(), ['architect-old.md', 'architect-v2.md']);
  });

  it('flags non-markdown files such as backups', () => {
    agent('architect.md', { slug: 'architect', name: 'Architect' });
    writeFileSync(join(dir, 'architect.md.bak'), 'old');
    const p = checkAgentStore(dir);
    assert.equal(p.length, 1);
    assert.equal(p[0].file, 'architect.md.bak');
  });

  it('flags missing slug and name', () => {
    agent('qa.md', { role: 'QA' });
    const problems = checkAgentStore(dir).map((p) => p.problem);
    assert.ok(problems.some((m) => /missing "slug"/.test(m)));
    assert.ok(problems.some((m) => /missing "name"/.test(m)));
  });

  it('flags two files claiming the same agent', () => {
    agent('qa.md', { slug: 'qa', name: 'QA' });
    agent('tester.md', { slug: 'qa', name: 'QA copy' });
    const p = checkAgentStore(dir);
    assert.ok(p.some((x) => x.file === 'tester.md' && /same agent as qa\.md/.test(x.problem)));
  });
});
