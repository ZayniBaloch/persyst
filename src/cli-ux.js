/**
 * Shared CLI UX helpers: help text, color/CI detection, and friendly errors.
 */

export function isDebugEnabled(argv = process.argv) {
  return argv.includes('--debug') || process.env.SCOPEKEEP_DEBUG === '1' || process.env.DEBUG === '1';
}

export function shouldUseColor({
  env = process.env,
  stdout = process.stdout,
  argv = process.argv
} = {}) {
  if (argv.includes('--no-color') || argv.includes('--json')) return false;
  if (env.NO_COLOR != null && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR === '0') return false;
  if (env.CI && env.CI !== 'false' && env.CI !== '0') return false;
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') return true;
  return Boolean(stdout && stdout.isTTY);
}

export function stripCliFlags(argv, flags = ['--debug', '--no-color']) {
  return argv.filter(arg => !flags.includes(arg));
}

export function formatCliError(err, { debug = isDebugEnabled() } = {}) {
  if (!err) return 'Unknown error.';
  const message = err.message || String(err);
  if (debug && err.stack) return err.stack;
  return message;
}

const HELP = {
  init: `Usage: scopekeep init [options]

  Initialize this workspace with zero required flags. Editors are auto-detected.

Options:
  --mcp=<list>     Editors to configure (default: auto-detect)
  --sealed         Project-only isolation
  --shared         Switch back to shared mode
  --dry-run        Print planned changes and write nothing
  --minimal        Only write editor MCP config
  --no-ingest      Skip baseline repository ingestion
  --no-hook        Skip the git post-commit hook
  --help           Show this help

Examples:
  scopekeep init
  scopekeep init --mcp=vscode,cursor
  scopekeep init --sealed --commit-config
  scopekeep init --dry-run`,

  setup: `Usage: scopekeep setup

  Install Claude Code SessionStart hooks for ScopeKeep.

Examples:
  scopekeep setup
  scopekeep setup --help`,

  doctor: `Usage: scopekeep doctor [--json]

  Check installation, database, editor configs, hooks, and MCP startup.

Examples:
  scopekeep doctor
  scopekeep doctor --json`,

  status: `Usage: scopekeep status

  Show workspace, database, memory mode, and editor configuration.

Examples:
  scopekeep status`,

  ingest: `Usage: scopekeep ingest [repo_path] [count]

  Ingest recent git commits into memory. Defaults: current directory, 10 commits.

Examples:
  scopekeep ingest
  scopekeep ingest . 20`,

  extract: `Usage: scopekeep extract <text> | --file <path> | -

  Extract memories from text, a file, or stdin.

Examples:
  scopekeep extract "Prefer Postgres over SQLite"
  scopekeep extract --file ./notes.txt
  echo "always use camelCase" | scopekeep extract -`,

  export: `Usage: scopekeep export [file.jsonl] [--scope=project|global|all] [--namespace=<ns>] [--all]

  Export memories to versioned JSONL (schema v1.0). Default file: scopekeep-export-<timestamp>.jsonl

Examples:
  scopekeep export
  scopekeep export memories.jsonl --scope=all --all`,

  import: `Usage: scopekeep import <file.jsonl> [--dry-run] [--scope=project|global] [--namespace=<ns>] [--skip-embeddings]
       scopekeep import --from=rules [path] [--dry-run] [--scope=project|global]

  Import memories from a JSONL export (schema v1.0 or legacy), or project rules when --from=rules is passed.

Examples:
  scopekeep import memories.jsonl
  scopekeep import memories.jsonl --dry-run
  scopekeep import --from=rules --dry-run`,

  'import-rules': `Usage: scopekeep import-rules [path] [--dry-run] [--scope=project|global] [--namespace=<ns>] [--skip-embeddings]

  Import atomic project rules & decisions from CLAUDE.md, AGENTS.md, .cursorrules,
  .cursor/rules/*.mdc, and .github/copilot-instructions.md with code anchors.

Examples:
  scopekeep import-rules
  scopekeep import-rules --dry-run
  scopekeep import-rules CLAUDE.md --scope=project`,

  'privacy-export': `Usage: scopekeep privacy-export [output.json] [--include-global]

  Export all records owned by the active workspace.

Examples:
  scopekeep privacy-export
  scopekeep privacy-export backup.json --include-global`,

  'purge-workspace': `Usage: scopekeep purge-workspace --confirm=<workspace-id>

  Permanently delete memories for the active workspace.

Examples:
  scopekeep status
  scopekeep purge-workspace --confirm=<workspace-id>`,

  'purge-global': `Usage: scopekeep purge-global --confirm=global

  Permanently delete the global user preference layer.

Examples:
  scopekeep purge-global --confirm=global`,

  savings: `Usage: scopekeep savings [--json] [--optimize]

  Show token-savings metrics. Aliases: roi, metrics.

Examples:
  scopekeep savings
  scopekeep savings --json
  scopekeep savings --optimize`,

  daemon: `Usage: scopekeep daemon

  Run the ScopeKeep daemon.

Examples:
  scopekeep daemon`,

  monitor: `Usage: scopekeep monitor [--context]

  Monitor a running ScopeKeep server.

Examples:
  scopekeep monitor
  scopekeep monitor --context`,

  aider: `Usage: scopekeep aider

  Run the Aider integration helper.

Examples:
  scopekeep aider`,

  worker: `Usage: scopekeep worker

  Run the background extraction worker.

Examples:
  scopekeep worker`,

  uninstall: `Usage: scopekeep uninstall

  Remove workspace integration without deleting memories.

Examples:
  scopekeep uninstall`
};

export function printCommandHelp(command) {
  const key = command === 'roi' || command === 'metrics' ? 'savings' : command;
  const text = HELP[key];
  if (!text) return false;
  console.log(text);
  console.log('');
  console.log('Global flags: --help, --version, --debug, --no-color');
  return true;
}

export function printRootHelp(commands) {
  console.log('ScopeKeep - governed memory for AI coding tools (shared by default, opt-in sealed mode)');
  console.log('');
  console.log('Usage:');
  console.log('  scopekeep [--profile core|full|compact]  Start the MCP server on stdio (default profile: core)');
  console.log('  scopekeep <command>                      Run a command');
  console.log('  scopekeep --help                         Show this help');
  console.log('  scopekeep --version                      Show the version');
  console.log('');
  console.log('First run:');
  console.log('  scopekeep init                           Auto-detect editors and configure this workspace');
  console.log('');
  console.log('Server flags:');
  console.log('  --profile <mode>  MCP tool profile: core (default, 8 tools), full (all 23), compact (5 + router)');
  console.log('  --compact         Legacy alias for --profile compact');
  console.log('  --debug           Show stack traces on CLI errors');
  console.log('  --no-color        Disable ANSI colors');
  console.log('');
  console.log('Commands:');
  for (const [name, desc] of Object.entries(commands)) {
    console.log(`  ${name.padEnd(16)} ${desc}`);
  }
  console.log('');
  console.log('Examples:');
  console.log('  scopekeep init');
  console.log('  scopekeep doctor');
  console.log('  scopekeep --profile full');
  console.log('  scopekeep export memories.jsonl');
}
