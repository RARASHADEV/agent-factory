/**
 * AF-51: Unit tests for env-sanitize.ts (the nested-spawn env sanitizer).
 *
 * Node.js built-in test runner (node:test) — pure, no disk reads, no network.
 *
 * Run: npx tsx --test src/__tests__/env-sanitize.test.ts
 *
 * Covers (design §8):
 *   - strips all 8 deny-listed keys while retaining PATH/HOME/custom vars
 *   - no-op (deep-equals input) when none of the deny-listed keys are present
 *   - does not mutate the input object (returns a copy)
 *   - CLAUDE_SESSION_ENV_DENYLIST contains each of the 8 known keys
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLAUDE_SESSION_ENV_DENYLIST,
  sanitizedSpawnEnv,
} from '../lib/env-sanitize.js';

const ALL_DENY_KEYS = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_AGENT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_TMPDIR',
  'AI_AGENT',
  'CLAUDE_EFFORT',
];

describe('env-sanitize (AF-51)', () => {
  it('strips all 8 deny-listed keys but retains PATH/HOME/custom vars', () => {
    const base: NodeJS.ProcessEnv = {
      PATH: '/usr/bin:/bin',
      HOME: '/home/user',
      FOO: 'bar',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CODE_SESSION_ID: 'abc-123',
      CLAUDE_CODE_AGENT: 'engineer',
      CLAUDE_CODE_EXECPATH: '/path/to/claude',
      CLAUDE_CODE_TMPDIR: '/tmp/cc',
      AI_AGENT: 'claude',
      CLAUDE_EFFORT: 'high',
    };

    const out = sanitizedSpawnEnv(base);

    for (const key of ALL_DENY_KEYS) {
      assert.equal(out[key], undefined, `expected ${key} to be removed`);
      assert.ok(!(key in out), `expected ${key} key to be absent`);
    }
    assert.equal(out.PATH, '/usr/bin:/bin');
    assert.equal(out.HOME, '/home/user');
    assert.equal(out.FOO, 'bar');
  });

  it('is a no-op (deep-equals input) when no deny-listed keys are present', () => {
    const base: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      HOME: '/home/user',
      LANG: 'en_US.UTF-8',
      MY_VAR: 'value',
    };

    const out = sanitizedSpawnEnv(base);

    assert.deepEqual(out, base);
  });

  it('does not mutate the input object (returns a copy)', () => {
    const base: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      CLAUDECODE: '1',
      CLAUDE_EFFORT: 'high',
    };
    const snapshot = { ...base };

    const out = sanitizedSpawnEnv(base);

    // input untouched
    assert.deepEqual(base, snapshot);
    assert.equal(base.CLAUDECODE, '1');
    assert.equal(base.CLAUDE_EFFORT, 'high');
    // returned a distinct object
    assert.notEqual(out, base);
  });

  it('defaults base to process.env and strips deny-listed keys from it', () => {
    // Pollute process.env, confirm the result omits the key, and that the
    // real process.env is left untouched (no global side effects).
    const KEY = 'CLAUDE_CODE_SESSION_ID';
    const had = KEY in process.env;
    const prev = process.env[KEY];
    process.env[KEY] = 'session-xyz';
    try {
      const out = sanitizedSpawnEnv();
      assert.equal(out[KEY], undefined);
      assert.ok(!(KEY in out));
      // process.env not mutated
      assert.equal(process.env[KEY], 'session-xyz');
    } finally {
      if (had) process.env[KEY] = prev;
      else delete process.env[KEY];
    }
  });

  it('CLAUDE_SESSION_ENV_DENYLIST contains each of the 8 known keys', () => {
    assert.equal(CLAUDE_SESSION_ENV_DENYLIST.length, 8);
    for (const key of ALL_DENY_KEYS) {
      assert.ok(
        (CLAUDE_SESSION_ENV_DENYLIST as readonly string[]).includes(key),
        `deny-list missing ${key}`,
      );
    }
  });
});
