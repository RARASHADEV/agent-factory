/**
 * AF-74: Claude Code subagents generated from the af agent store.
 *
 *   npx tsx --test src/__tests__/claude-agents.test.ts
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import matter from 'gray-matter';
import {
  claudeModel,
  renderClaudeAgent,
  writeClaudeAgents,
  GENERATED_MARKER,
} from '../lib/core/claude-agents.js';

let root: string;
let store: string;
let target: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'af-claude-agents-'));
  store = join(root, 'agents');
  target = join(root, 'claude');
  mkdirSync(store);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function storeAgent(slug: string, fm: Record<string, unknown>, body = '# Instructions\n\nDo the work.'): void {
  writeFileSync(join(store, `${slug}.md`), matter.stringify(`\n${body}\n`, { slug, ...fm }), 'utf-8');
}

describe('claudeModel', () => {
  it('maps model ids to Claude Code aliases', () => {
    assert.equal(claudeModel('claude-opus-4-6'), 'opus');
    assert.equal(claudeModel('claude-haiku-4-5-20251001'), 'haiku');
    assert.equal(claudeModel('sonnet'), 'sonnet');
    assert.equal(claudeModel(''), undefined);
    assert.equal(claudeModel(undefined), undefined);
  });
});

describe('renderClaudeAgent', () => {
  it('writes Claude Code frontmatter and keeps the prompt body', () => {
    const out = renderClaudeAgent(
      'qa',
      { name: 'QA Tester', model: 'claude-opus-4-6', maxTurns: 150, disallowedTools: ['AskUserQuestion'], version: 3, role: 'QA' },
      '\n# Instructions\n\nTest it.\n',
    );
    const { data, content } = matter(out);
    assert.deepEqual(data, {
      name: 'qa',
      description: 'QA Tester agent. Use when tasks require qa tester capabilities.',
      model: 'opus',
      disallowedTools: 'AskUserQuestion',
      maxTurns: 150,
    });
    assert.ok(content.includes(GENERATED_MARKER));
    assert.ok(content.includes('# Instructions\n\nTest it.'));
  });

  it('uses an explicit description and leaves out the model for local agents', () => {
    const { data } = matter(
      renderClaudeAgent('coach', { name: 'Coach', description: 'Helps you plan.', model: 'qwen3', execution: { backend: 'local' } }, 'x'),
    );
    assert.equal(data.description, 'Helps you plan.');
    assert.equal(data.model, undefined);
  });
});

describe('writeClaudeAgents', () => {
  it('writes every store agent, then reports them unchanged', () => {
    storeAgent('architect', { name: 'Architect' });
    storeAgent('qa', { name: 'QA' });
    const first = writeClaudeAgents(store, target);
    assert.deepEqual(first.written, ['architect', 'qa']);
    const second = writeClaudeAgents(store, target);
    assert.deepEqual(second.written, []);
    assert.deepEqual(second.unchanged, ['architect', 'qa']);
  });

  it('overwrites an existing hand-made file for a store agent', () => {
    storeAgent('architect', { name: 'Architect' });
    mkdirSync(target);
    writeFileSync(join(target, 'architect.md'), '---\nname: architect\n---\nold copy\n');
    writeClaudeAgents(store, target);
    assert.ok(readFileSync(join(target, 'architect.md'), 'utf-8').includes(GENERATED_MARKER));
  });

  it('removes generated files for deleted agents but keeps hand-made ones', () => {
    storeAgent('architect', { name: 'Architect' });
    storeAgent('old', { name: 'Old' });
    writeClaudeAgents(store, target);
    writeFileSync(join(target, 'mine.md'), '---\nname: mine\n---\nmy own agent\n');
    rmSync(join(store, 'old.md'));
    const r = writeClaudeAgents(store, target);
    assert.deepEqual(r.removed, ['old']);
    assert.ok(!existsSync(join(target, 'old.md')));
    assert.ok(existsSync(join(target, 'mine.md')));
  });

  it('skips files whose name is not a valid agent name', () => {
    writeFileSync(join(store, 'agent smith.md'), matter.stringify('x', { slug: 'agent smith', name: 'Agent Smith' }));
    const r = writeClaudeAgents(store, target);
    assert.equal(r.skipped.length, 1);
    assert.equal(r.written.length, 0);
  });
});
