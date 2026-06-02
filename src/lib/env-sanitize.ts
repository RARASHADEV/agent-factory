/**
 * AF-51: Env vars a parent Claude Code session sets that must NOT leak into a
 * nested SDK-spawned Claude process (they make the child think it is the parent
 * session and exit with code 1). Identity/runtime markers only — NOT auth
 * (auth is file-based in ~/.claude) and NOT PATH/HOME/locale.
 */
export const CLAUDE_SESSION_ENV_DENYLIST = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_AGENT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_TMPDIR',
  'AI_AGENT',
  'CLAUDE_EFFORT',
] as const;

/**
 * Build an environment for a nested Claude process: a full copy of `base`
 * (default process.env) with the deny-listed session markers removed. Everything
 * else — PATH, HOME, auth, locale, user vars — is preserved.
 *
 * Pure: does not mutate `base`; returns a fresh object.
 */
export function sanitizedSpawnEnv(
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...base };
  for (const key of CLAUDE_SESSION_ENV_DENYLIST) delete out[key];
  return out;
}
