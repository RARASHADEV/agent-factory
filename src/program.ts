// src/program.ts
// AF-76: the af command set. Everyday commands are short and named after what
// you want to do; old names keep working (hidden) and print the new name.

import { Command, Option } from 'commander';
import chalk from 'chalk';
import { initCommand } from './commands/init.js';
import { projectsCommand } from './commands/projects.js';
import { statusCommand } from './commands/status.js';
import {
  taskListCommand,
  taskCreateCommand,
  taskShowCommand,
  taskMoveCommand,
  taskAssignCommand,
  taskLogCommand,
} from './commands/task.js';
import {
  agentListCommand,
  agentShowCommand,
  agentCheckCommand,
  agentExportCommand,
  startCommand,
  editCommand,
  agentSpawnCommand,
  agentStatusCommand,
} from './commands/agent.js';
import { orchestrateCommand } from './commands/orchestrate.js';
import { syncCommand } from './commands/sync.js';
import { webhookServeCommand } from './commands/webhook.js';
import { serveCommand } from './commands/serve.js';
import {
  pipelineRunCommand,
  pipelineListCommand,
  pipelineStatusCommand,
  pipelinePauseCommand,
  pipelineResumeCommand,
} from './commands/pipeline.js';
import { STATUSES } from './lib/constants.js';

// ── Help ─────────────────────────────────────────────────────────────────────

/** Groups shown by `af help`: a concrete example and what it does. */
export const HELP_GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Agents',
    rows: [
      ['af agents', 'List all agents'],
      ['af show architect', "Read an agent's definition"],
      ['af start architect', 'Open Claude Code as that agent'],
      ['af run architect --task AF-12', 'Let an agent work on a task'],
      ['af run architect "summarize X"', 'Give an agent a one-off job'],
      ['af running', 'See agents working in the background'],
      ['af edit architect', 'Open the agent in the web UI'],
      ['af check', 'Check the agents folder'],
    ],
  },
  {
    title: 'Tasks',
    rows: [
      ['af tasks', 'List tasks in this project'],
      ['af task AF-12', 'Show one task'],
      ['af task new "Fix login"', 'Create a task'],
      ['af task move AF-12 closed', 'Move a task to another status'],
      ['af task assign AF-12 engineer', 'Give a task to an agent'],
      ['af task note AF-12 "text"', 'Add a note to a task'],
    ],
  },
  {
    title: 'Projects',
    rows: [
      ['af projects', 'List all projects'],
      ['af status', "Overview of this project's tasks"],
      ['af init XYZ', 'Start a project here with prefix XYZ'],
    ],
  },
  {
    title: 'Automation and services',
    rows: [
      ['af pipeline run dev --task AF-12', 'Run a pipeline of agents on a task'],
      ['af orchestrate dev "goal"', 'Let a supervisor agent split up a goal'],
      ['af loka sync', 'Sync tasks with Loka'],
      ['af loka webhook', 'Listen for changes from Loka'],
      ['af serve', 'Start the af HTTP service'],
    ],
  },
];

export function renderHelp(): string {
  const width = Math.max(...HELP_GROUPS.flatMap((g) => g.rows.map(([c]) => c.length))) + 4;
  const lines = [chalk.bold('Agent Factory') + ' — run and manage your AI agents', ''];
  for (const g of HELP_GROUPS) {
    lines.push(chalk.bold(g.title));
    for (const [cmd, what] of g.rows) lines.push(`  ${chalk.cyan(cmd.padEnd(width))}${what}`);
    lines.push('');
  }
  lines.push(chalk.dim('Use your own agent and task names in place of architect and AF-12.'));
  lines.push(chalk.dim('More about one command: af help run   ·   af help task new'));
  return lines.join('\n') + '\n';
}

/** Note printed when an old command name is used. */
function renamed(oldName: string, newName: string) {
  return () => console.error(chalk.dim(`Note: \`af ${oldName}\` is now \`af ${newName}\`.`));
}

function examples(...rows: string[]): string {
  return `\nExamples:\n${rows.map((r) => `  ${r}`).join('\n')}\n`;
}

// ── Program ──────────────────────────────────────────────────────────────────

export function buildProgram(): Command {
  const program = new Command();
  program
    .name('af')
    .description('Agent Factory — run and manage your AI agents')
    .version('0.2.0')
    .helpCommand(false)
    .showSuggestionAfterError(true)
    .showHelpAfterError(chalk.dim('Run `af help` to see all commands.'));
  program.helpInformation = renderHelp;

  program
    .command('help [command...]')
    .description('Show all commands, or details about one')
    .action((words: string[]) => {
      if (!words?.length) return void process.stdout.write(renderHelp());
      let cmd: Command | undefined = program;
      for (const w of words) cmd = cmd?.commands.find((c) => c.name() === w || c.aliases().includes(w));
      if (!cmd || cmd === program) {
        console.error(`No command "${words.join(' ')}". Run \`af help\` to see all commands.`);
        process.exitCode = 1;
        return;
      }
      cmd.outputHelp();
    });

  // ── Agents ──
  program.command('agents').description('List all agents').action(agentListCommand);

  program
    .command('show <agent>')
    .description("Read an agent's definition")
    .addHelpText('after', examples('af show architect'))
    .action(agentShowCommand);

  program
    .command('start <agent> [claudeArgs...]')
    .description('Open Claude Code with that agent loaded')
    .allowUnknownOption()
    .addHelpText('after', examples('af start architect', 'af start qa -p "check the login page"   (extra words go to Claude Code)'))
    .action((slug: string, claudeArgs: string[]) => startCommand(slug, claudeArgs));

  const spawnAction = (slug: string, prompt: string | undefined, opts: Record<string, unknown>) =>
    agentSpawnCommand(slug, { ...opts, prompt: prompt ?? (opts.prompt as string | undefined) } as Parameters<typeof agentSpawnCommand>[1]);
  const withRunOptions = (c: Command) =>
    c
      .option('--task <ticket>', 'The task to work on')
      .option('--output-dir <path>', 'Where a one-off job writes its results')
      .option('-p, --project <prefix>', 'Project prefix (defaults to this folder)')
      .option('-b, --background', 'Run in the background (see `af running`)')
      .option('--dry-run', 'Show the prompt without running the agent')
      .addOption(new Option('--prompt <text>', 'Job text, or @file').hideHelp());

  withRunOptions(
    program
      .command('run <agent> [job]')
      .description('Let an agent work on a task, or give it a one-off job')
      .addHelpText('after', examples('af run architect --task AF-12', 'af run researcher "compare three vector databases"', 'af run engineer --task AF-12 --background')),
  ).action(spawnAction);

  program
    .command('running [ticket]')
    .description('See agents working in the background')
    .option('-p, --project <prefix>', 'Project prefix')
    .action(agentStatusCommand);

  program
    .command('edit <agent>')
    .description('Open the agent in the web UI')
    .addHelpText('after', examples('af edit architect'))
    .action(editCommand);

  program.command('check').description('Check the agents folder: one current file per agent').action(agentCheckCommand);

  // ── Tasks ──
  const withListFilters = (c: Command) =>
    c
      .option('-s, --status <status>', 'Only this status')
      .option('-a, --assignee <assignee>', 'Only tasks given to this agent')
      .option('--priority <priority>', 'Only this priority')
      .option('-p, --project <prefix>', 'Project prefix');
  withListFilters(program.command('tasks').description('List tasks in this project')).action(taskListCommand);

  const task = program
    .command('task')
    .description('Show, create or change a task')
    .argument('[ticket]', 'Task to show, e.g. AF-12')
    .option('-p, --project <prefix>', 'Project prefix')
    .addHelpText('after', examples('af task AF-12', 'af task new "Fix login" --type bug', 'af task move AF-12 closed', 'af task assign AF-12 engineer', 'af task note AF-12 "waiting for review"'))
    .action((ticket: string | undefined, opts: { project?: string }, cmd: Command) => {
      if (!ticket) return cmd.outputHelp();
      return taskShowCommand(ticket, opts);
    });

  const withCreateOptions = (c: Command) =>
    c
      .option('-t, --type <type>', 'bug | chore | epic | feature | improvement | task', 'task')
      .option('--priority <priority>', 'critical | high | medium | low', 'medium')
      .option('--complexity <complexity>', 'low | medium | high', 'medium')
      .option('-a, --assignee <assignee>', 'Agent to give it to')
      .option('-d, --depends <tickets>', 'Tasks it waits for (comma-separated)')
      .option('--due <date>', 'Due date (YYYY-MM-DD)')
      .option('-p, --project <prefix>', 'Project prefix');
  withCreateOptions(task.command('new <title>').description('Create a task')).action(taskCreateCommand);
  task
    .command('move <ticket> <status>')
    .description('Move a task to another status')
    .option('-p, --project <prefix>', 'Project prefix')
    .addHelpText('after', `\nStatuses, in order:\n  ${STATUSES.join(' → ')}\n` + examples('af task move AF-12 in-progress', 'af task move AF-12 closed'))
    .action(taskMoveCommand);
  task.command('assign <ticket> <agent>').description('Give a task to an agent').option('-p, --project <prefix>', 'Project prefix').action(taskAssignCommand);
  task.command('note <ticket> <text>').description('Add a note to a task').option('-p, --project <prefix>', 'Project prefix').action(taskLogCommand);

  // Old task names (hidden)
  withListFilters(task.command('list', { hidden: true })).hook('preAction', renamed('task list', 'tasks')).action(taskListCommand);
  task.command('show <ticket>', { hidden: true }).option('-p, --project <prefix>').hook('preAction', renamed('task show AF-12', 'task AF-12')).action(taskShowCommand);
  withCreateOptions(task.command('create <title>', { hidden: true })).hook('preAction', renamed('task create', 'task new')).action(taskCreateCommand);
  task.command('log <ticket> <entry>', { hidden: true }).option('-p, --project <prefix>').hook('preAction', renamed('task log', 'task note')).action(taskLogCommand);

  // ── Projects ──
  program.command('projects').description('List all projects').option('-d, --detail', 'Show task counts per status').action(projectsCommand);
  program.command('status').description("Overview of this project's tasks").option('-p, --project <prefix>', 'Project prefix (defaults to this folder)').action(statusCommand);
  program
    .command('init <prefix>')
    .description('Start a project in this folder')
    .option('-n, --name <name>', 'Project name (defaults to the folder name)')
    .addHelpText('after', examples('af init XYZ --name "My project"'))
    .action(initCommand);

  // ── Automation and services ──
  const pipeline = program.command('pipeline').description('Run a pipeline of agents on a task');
  pipeline
    .command('run <name>')
    .description('Run a pipeline end-to-end on a task')
    .requiredOption('--task <ticket>', 'Task to run the pipeline on')
    .option('-p, --project <prefix>', 'Project prefix')
    .option('--dry-run', 'Show the plan without running agents')
    .option('--from <phase>', 'Start from this phase')
    .action(pipelineRunCommand);
  pipeline.command('list').description('List pipelines').option('-p, --project <prefix>', 'Project prefix').action(pipelineListCommand);
  pipeline.command('status [ticket]').description('Show pipeline progress').option('-p, --project <prefix>', 'Project prefix').option('--json', 'Raw JSON').action(pipelineStatusCommand);
  pipeline.command('pause <ticket>').description('Pause after the current phase').option('-p, --project <prefix>', 'Project prefix').action(pipelinePauseCommand);
  pipeline.command('resume <ticket>').description('Continue a paused pipeline').option('-p, --project <prefix>', 'Project prefix').action(pipelineResumeCommand);

  program
    .command('orchestrate <domain> <objective>')
    .description('Let a supervisor agent split up a goal and hand it out')
    .option('--dry-run', 'Show the plan without running agents')
    .option('--max-delegations <n>', 'Limit how many times work is handed out')
    .option('--domains-dir <path>', 'Use another orchestration/domains folder')
    .option('--json', 'Raw JSON result')
    .option('-p, --project <prefix>', 'Project prefix')
    .action(orchestrateCommand);

  const withSyncOptions = (c: Command) =>
    c
      .option('-m, --mode <mode>', 'push | pull | bidirectional', 'push')
      .option('--pull', 'Same as --mode pull')
      .option('--bidirectional', 'Same as --mode bidirectional')
      .option('--dry-run', 'Show what would change without changing it')
      .option('-v, --verbose', 'Show each task')
      .option('-p, --project <prefix>', 'Project prefix');
  const webhookAction = async (opts: { port?: string; project?: string; verbose?: boolean }) =>
    webhookServeCommand({ port: opts.port ? parseInt(opts.port, 10) : undefined, project: opts.project, verbose: opts.verbose ?? false });
  const withWebhookOptions = (c: Command) =>
    c.option('-p, --port <port>', 'Port (default: 4100)').option('--project <prefix>', 'Only this project').option('-v, --verbose', 'Verbose logging');

  const loka = program.command('loka').description('Work with Loka');
  withSyncOptions(loka.command('sync').description('Sync tasks with Loka')).action(syncCommand);
  withWebhookOptions(loka.command('webhook').description('Listen for changes from Loka')).action(webhookAction);

  program
    .command('serve')
    .description('Start the af HTTP service (tailnet only, needs a key)')
    .option('-p, --port <port>', 'Port (default: 4150)')
    .option('--bind <address>', 'Address to listen on (default: Tailscale IPv4)')
    .action(async (opts) => serveCommand({ port: opts.port ? parseInt(opts.port, 10) : undefined, bind: opts.bind }));

  // ── Old names (hidden; they still work) ──
  withSyncOptions(program.command('sync', { hidden: true })).hook('preAction', renamed('sync', 'loka sync')).action(syncCommand);
  const webhook = program.command('webhook', { hidden: true });
  withWebhookOptions(webhook.command('serve')).hook('preAction', renamed('webhook serve', 'loka webhook')).action(webhookAction);

  const agent = program.command('agent', { hidden: true }).description('Old agent commands');
  agent.command('list').hook('preAction', renamed('agent list', 'agents')).action(agentListCommand);
  agent.command('show <slug>').hook('preAction', renamed('agent show', 'show')).action(agentShowCommand);
  agent.command('check').hook('preAction', renamed('agent check', 'check')).action(agentCheckCommand);
  // Used by the af-agents-export watcher; runs automatically, so no note.
  agent.command('export').option('-q, --quiet', 'Only report problems').action(agentExportCommand);
  withRunOptions(agent.command('spawn <slug>'))
    .hook('preAction', renamed('agent spawn', 'run'))
    .action((slug: string, opts: Record<string, unknown>) => spawnAction(slug, undefined, opts));
  agent.command('status [ticket]').option('-p, --project <prefix>').hook('preAction', renamed('agent status', 'running')).action(agentStatusCommand);

  return program;
}
