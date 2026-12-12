import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Command } from 'commander';
import { buildProgram, HELP_GROUPS, renderHelp } from '../program.js';

/** Walk the command tree along the words of an example, skipping arguments. */
function resolve(program: Command, words: string[]): Command | null {
  let cmd: Command = program;
  let matched = false;
  for (const w of words) {
    if (w.startsWith('-') || w.startsWith('"')) break;
    const sub = cmd.commands.find((c) => c.name() === w);
    if (!sub) break;
    cmd = sub;
    matched = true;
  }
  return matched ? cmd : null;
}

describe('af command set (AF-76)', () => {
  const program = buildProgram();

  it('every example in af help names a real, visible command', () => {
    for (const g of HELP_GROUPS) {
      for (const [example] of g.rows) {
        const words = example.split(' ').slice(1);
        const cmd = resolve(program, words);
        assert.ok(cmd, `no command for "${example}"`);
        assert.equal((cmd as unknown as { _hidden: boolean })._hidden, false, `"${example}" points to a hidden command`);
      }
    }
  });

  it('every visible top-level command appears in af help', () => {
    const shown = new Set(HELP_GROUPS.flatMap((g) => g.rows.map(([c]) => c.split(' ')[1])));
    const visible = program.commands.filter((c) => !(c as unknown as { _hidden: boolean })._hidden).map((c) => c.name());
    for (const name of visible) if (name !== 'help') assert.ok(shown.has(name), `"af ${name}" missing from af help`);
  });

  it('old names still exist, hidden', () => {
    for (const old of [['agent', 'list'], ['agent', 'show'], ['agent', 'spawn'], ['agent', 'status'], ['agent', 'check'], ['agent', 'export'], ['task', 'list'], ['task', 'show'], ['task', 'create'], ['task', 'log'], ['sync'], ['webhook', 'serve']]) {
      const cmd = resolve(program, old);
      assert.ok(cmd && cmd.name() === old[old.length - 1], `old command "af ${old.join(' ')}" is gone`);
    }
  });

  it('renders help with all groups', () => {
    const text = renderHelp();
    for (const g of HELP_GROUPS) assert.ok(text.includes(g.title));
  });
});
