#!/usr/bin/env node

/**
 * ScopeKeep MCP Server - Entry Point
 * 
 * A local-first memory server for coding agents.
 * Starts the MCP server on stdio transport.
 * 
 * Usage:
 *   node index.js                                        (direct - starts MCP server)
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.3           (via npm - starts MCP server)
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 setup     (install Claude Code hooks)
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init      (initialize workspace rules and git hooks)
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 ingest    (manually ingest git commits)
 *   scopekeep                                            (if installed globally)
 */

// If running inside Bun (like Qwen's internal runtime), spawn Node.js instead
if (process.versions.bun && !process.env.SCOPEKEEP_RUN_BY_NODE && !process.env.PERSYST_RUN_BY_NODE) {
  const { spawn } = await import('child_process');
  // Prefer NODE env var (set by nvm/fnm/volta), then fall back to 'node' on PATH
  const nodeExec = process.env.NODE || 'node';
  const child = spawn(nodeExec, [
    process.argv[1],
    ...process.argv.slice(2)
  ], {
    stdio: 'inherit',
    env: {
      ...process.env,
      SCOPEKEEP_RUN_BY_NODE: 'true',
      PERSYST_RUN_BY_NODE: 'true'
    }
  });
  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
  // Prevent further execution in Bun
  await new Promise(() => {});
}

// Fix PATH on Windows if running in environments like Qwen Desktop that override PATH
if (process.platform === 'win32') {
  const currentPath = process.env.PATH || '';
  const paths = currentPath.split(';');

  // Dynamically find node and git on PATH using where.exe
  const { execFileSync } = await import('child_process');
  for (const cmd of ['node', 'git']) {
    try {
      const result = execFileSync('where.exe', [cmd], { encoding: 'utf8', timeout: 2000 });
      const binDir = result.trim().split('\r\n')[0].trim();
      if (binDir) {
        const dir = binDir.substring(0, binDir.lastIndexOf('\\'));
        if (dir && !paths.some(p => p.toLowerCase() === dir.toLowerCase())) {
          paths.push(dir);
        }
      }
    } catch {
      // where.exe failed — fall back to common paths
      if (cmd === 'node') {
        for (const p of ['C:\\Program Files\\nodejs', process.env.NVM_SYMLINK, `${process.env.USERPROFILE}\\AppData\\Roaming\\nvm\\v20.11.0`].filter(Boolean)) {
          if (!paths.some(ex => ex.toLowerCase() === p.toLowerCase())) paths.push(p);
        }
      } else if (cmd === 'git') {
        for (const p of ['C:\\Program Files\\Git\\cmd', 'C:\\Program Files\\Git\\bin', `${process.env.LOCALAPPDATA}\\Programs\\Git\\cmd`].filter(Boolean)) {
          if (!paths.some(ex => ex.toLowerCase() === p.toLowerCase())) paths.push(p);
        }
      }
    }
  }

  // Ensure system folders are present done by hot fix
  const systemBin = 'C:\\WINDOWS\\system32;C:\\WINDOWS';
  const sysPaths = systemBin.split(';');
  sysPaths.forEach(p => {
    if (!paths.some(ex => ex.toLowerCase() === p.toLowerCase())) paths.push(p);
  });

  process.env.PATH = paths.join(';');
}

// Handle subcommands before starting the server
const {
  formatCliError,
  isDebugEnabled,
  printCommandHelp,
  printRootHelp,
  stripCliFlags
} = await import('./src/cli-ux.js');

if (process.argv.includes('--debug') || process.argv.includes('--no-color')) {
  process.argv = [process.argv[0], process.argv[1], ...stripCliFlags(process.argv.slice(2))];
}

const subcommand = process.argv[2];

const COMMANDS = {
  init: 'Initialize workspace rules, editor MCP config, and git hook (see: init --help)',
  setup: 'Install Claude Code hooks',
  doctor: 'Check installation, database, and editor MCP config',
  status: 'Show workspace, database, and memory status',
  ingest: 'Ingest recent git commits into memory',
  extract: 'Extract memories from text',
  export: 'Export memories to a JSONL file',
  import: 'Import memories from a JSONL file (or --from=rules)',
  'import-rules': 'Import rules from CLAUDE.md, AGENTS.md, .cursorrules, and .cursor/rules/*',
  'privacy-export': 'Export all records owned by the active workspace (add --include-global in shared mode)',
  'purge-workspace': 'Purge the active workspace (requires --confirm=<workspace-id>; preserves global layer)',
  'purge-global': 'Purge the global user preference layer (requires --confirm=global)',
  savings: 'Show token-savings metrics (aliases: roi, metrics)',
  daemon: 'Run the ScopeKeep daemon',
  monitor: 'Monitor a running ScopeKeep server',
  aider: 'Run the Aider integration',
  worker: 'Run the background extraction worker',
  uninstall: 'Remove workspace integration without deleting memories',
};

function printHelp() {
  printRootHelp(COMMANDS);
}

if (subcommand === '--help' || subcommand === '-h' || subcommand === 'help') {
  printHelp();
  process.exit(0);
}

if (subcommand === '--version' || subcommand === '-v' || subcommand === 'version') {
  const { readFileSync } = await import('fs');
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
  process.exit(0);
}

const KNOWN_SUBCOMMANDS = new Set([
  ...Object.keys(COMMANDS), 'roi', 'metrics',
]);

function isServerStartupFlag(arg) {
  return arg === '--profile' || arg.startsWith('--profile=') || arg === '--compact';
}

function validateServerStartupArgs(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--profile') {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        i++;
      }
      continue;
    }
    if (arg.startsWith('--profile=') || arg === '--compact') {
      continue;
    }
    return arg;
  }
  return null;
}

if (subcommand && !KNOWN_SUBCOMMANDS.has(subcommand) && !isServerStartupFlag(subcommand)) {
  console.error(`Unknown command: ${subcommand}`);
  console.error('Run "scopekeep --help" to see available commands.');
  process.exit(2);
}

if (subcommand && KNOWN_SUBCOMMANDS.has(subcommand) && (process.argv.includes('--help') || process.argv.includes('-h'))) {
  if (subcommand !== 'init') {
    printCommandHelp(subcommand);
    process.exit(0);
  }
}

try {
  if (subcommand === 'daemon') {
    await import('./bin/daemon.js');
  } else if (subcommand === 'monitor') {
    process.argv.splice(2, 1);
    await import('./bin/monitor.js');
  } else if (subcommand === 'setup') {
    // Delegate to the setup CLI
    const { runSetup } = await import('./bin/setup.js');
    runSetup();
  } else if (subcommand === 'aider') {
    // Shift 'aider' from process.argv so aider.js gets the correct arguments
    process.argv.splice(2, 1);
    await import('./bin/aider.js');
  } else if (subcommand === 'init') {
    // Delegate to the rules init CLI
    const { run } = await import('./bin/init.js');
    await run();
  } else if (subcommand === 'ingest') {
    // Shift 'ingest' from process.argv so ingest.js gets the correct arguments
    process.argv.splice(2, 1);
    await import('./bin/ingest.js');
  } else if (subcommand === 'extract') {
    // Shift 'extract' from process.argv so extract.js gets the correct arguments
    process.argv.splice(2, 1);
    await import('./bin/extract.js');
  } else if (subcommand === 'worker') {
    // Run the background extraction worker directly
    const { runWorker } = await import('./bin/extract-worker.js');
    await runWorker();
  } else if (subcommand === 'export') {
    // Export memories to a JSONL file
    process.argv.splice(2, 1);
    await import('./bin/export.js');
  } else if (subcommand === 'import') {
    // Import memories from a JSONL file (or delegate --from=rules to import-rules)
    process.argv.splice(2, 1);
    if (process.argv.some(a => a === '--from=rules')) {
      const { runImportRules } = await import('./bin/import-rules.js');
      await runImportRules(process.argv.slice(2).filter(a => a !== '--from=rules'));
    } else {
      await import('./bin/import.js');
    }
  } else if (subcommand === 'import-rules') {
    const { runImportRules } = await import('./bin/import-rules.js');
    await runImportRules(process.argv.slice(3));
  } else if (subcommand === 'privacy-export' || subcommand === 'purge-workspace' || subcommand === 'purge-global') {
    const { runPrivacyCommand } = await import('./bin/privacy.js');
    await runPrivacyCommand(subcommand);
  } else if (subcommand === 'doctor' || subcommand === 'status') {
    const { runDoctor, runStatus } = await import('./bin/diagnostics.js');
    if (subcommand === 'doctor') await runDoctor();
    else runStatus();
  } else if (subcommand === 'savings' || subcommand === 'roi' || subcommand === 'metrics') {
    const { runSavings } = await import('./bin/savings.js');
    await runSavings(process.argv.slice(3));
  } else if (subcommand === 'uninstall') {
    const { runUninstall } = await import('./bin/uninstall.js');
    runUninstall();
  } else {
    // Default: validate server flags + MCP tool profile BEFORE starting stdio transport
    const badArg = validateServerStartupArgs(process.argv.slice(2));
    if (badArg) {
      console.error(`Unknown option: ${badArg}`);
      console.error('Run "scopekeep --help" to see available options.');
      process.exit(2);
    }
    const { resolveToolsetMode } = await import('./src/tool-profile.js');
    try {
      resolveToolsetMode();
    } catch (err) {
      if (err?.code === 'INVALID_TOOL_PROFILE') {
        console.error(err.message);
        process.exit(2);
      }
      throw err;
    }

    const { startServer } = await import('./src/server.js');
    await startServer().catch(async err => {
      const { formatCliDatabaseError } = await import('./src/sqlite-compat.js');
      console.error('[ERROR] ScopeKeep failed to start:', formatCliDatabaseError(err));
      if (isDebugEnabled() && err?.stack) console.error(err.stack);
      process.exit(1);
    });
  }
} catch (err) {
  const { formatCliDatabaseError } = await import('./src/sqlite-compat.js');
  console.error(formatCliDatabaseError(err) || formatCliError(err));
  process.exit(1);
}
