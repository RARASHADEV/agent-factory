#!/usr/bin/env node

// Hide Node's "SQLite is an experimental feature" warning (node:sqlite is used
// by the service database). Must run before any module that imports it, so
// the program is loaded with a dynamic import below.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === 'string' ? warning : warning?.message;
  const type = typeof rest[0] === 'string' ? rest[0] : (rest[0] as { type?: string } | undefined)?.type;
  if (type === 'ExperimentalWarning' && /SQLite/i.test(text ?? '')) return;
  return (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const { buildProgram } = await import('./program.js');
await buildProgram().parseAsync();
