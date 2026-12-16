#!/usr/bin/env node
// Antigravity <-> Claude Code single-chat bridge script.
// Lets Antigravity invoke the local Claude Code CLI (`claude -p`) cleanly on Windows
// with full UTF-8 Korean support, safe permission modes, and optional session resume.
//
// Examples:
//   node scripts/ask-claude.mjs --check
//   node scripts/ask-claude.mjs --mode review --prompt "Review js/game.js rank scroll"
//   node scripts/ask-claude.mjs --mode edit --prompt-file .claude/bridge-prompt.txt
//   node scripts/ask-claude.mjs --mode review --resume --prompt "Follow-up question"

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SESSION_FILE = path.join(ROOT, '.claude', 'bridge-session.json');

const REVIEW_ALLOWED_TOOLS = [
  'Read',
  'Grep',
  'Glob',
  'Bash(git status*)',
  'Bash(git diff*)',
  'Bash(git log*)',
  'Bash(npm run verify)',
  'Bash(node --check *)'
].join(',');

const EDIT_ALLOWED_TOOLS = [
  'Read',
  'Edit',
  'Write',
  'Grep',
  'Glob',
  'Bash(npm run verify)',
  'Bash(node scripts/verify-game.mjs*)',
  'Bash(node --check *)',
  'Bash(git status*)',
  'Bash(git diff*)',
  'Bash(git log*)'
].join(',');

function buildEnrichedPath() {
  const existing = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const extras = [
    'C:\\Program Files\\nodejs',
    path.join(process.env.APPDATA || '', 'npm'),
    path.join(process.env.USERPROFILE || '', '.local', 'bin'),
    path.join(process.env.USERPROFILE || '', '.claude', 'local'),
    path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft',
      'WinGet',
      'Packages',
      'Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'cmd'
    ),
    'C:\\Program Files\\Git\\cmd',
    path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft',
      'WinGet',
      'Packages',
      'GitHub.cli_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'bin'
    )
  ].filter((p) => p && fs.existsSync(p));

  const seen = new Set();
  const merged = [];
  for (const dir of [...extras, ...existing]) {
    const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(dir);
    }
  }
  return merged.join(path.delimiter);
}

function buildChildEnv() {
  const env = { ...process.env };
  const enrichedPath = buildEnrichedPath();
  env.PATH = enrichedPath;
  if (process.platform === 'win32') {
    env.Path = enrichedPath;
  }
  env.FORCE_COLOR = '0';
  env.NO_COLOR = '1';
  env.PYTHONIOENCODING = 'utf-8';
  return env;
}

function findClaudeLauncher(env) {
  if (process.env.CLAUDE_BIN && fs.existsSync(process.env.CLAUDE_BIN)) {
    const custom = process.env.CLAUDE_BIN;
    if (custom.endsWith('.js') || custom.endsWith('.mjs')) {
      return { command: process.execPath, prefixArgs: [custom], label: custom, useShell: false };
    }
    return { command: custom, prefixArgs: [], label: custom, useShell: custom.endsWith('.cmd') };
  }

  // 1. Prefer direct native binary or Node entry point inside global npm package (avoids cmd.exe quoting issues)
  const npmRoots = [
    path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code'),
    path.join(process.env.LOCALAPPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code')
  ];
  for (const pkgDir of npmRoots) {
    const nativePkgBin = path.join(pkgDir, 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (fs.existsSync(nativePkgBin)) {
      return { command: nativePkgBin, prefixArgs: [], label: nativePkgBin, useShell: false };
    }
    for (const rel of ['cli.js', path.join('dist', 'cli.js')]) {
      const candidate = path.join(pkgDir, rel);
      if (fs.existsSync(candidate)) {
        return { command: process.execPath, prefixArgs: [candidate], label: candidate, useShell: false };
      }
    }
  }

  // 2. Native Windows/macOS/Linux executable locations
  const nativeCandidates = [
    path.join(process.env.USERPROFILE || '', '.local', 'bin', 'claude.exe'),
    path.join(process.env.USERPROFILE || '', '.claude', 'local', 'claude.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'claude', 'claude.exe'),
    path.join(process.env.HOME || '', '.local', 'bin', 'claude')
  ];
  for (const bin of nativeCandidates) {
    if (bin && fs.existsSync(bin)) {
      return { command: bin, prefixArgs: [], label: bin, useShell: false };
    }
  }

  // 3. Fallback to PATH lookup via where/which
  try {
    const lookupBin = process.platform === 'win32' ? 'where.exe' : 'which';
    const raw = execFileSync(lookupBin, ['claude'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const hits = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const hit of hits) {
      if (hit.toLowerCase().endsWith('.exe')) {
        return { command: hit, prefixArgs: [], label: hit, useShell: false };
      }
      if (hit.toLowerCase().endsWith('.cmd')) {
        const siblingBin = path.join(path.dirname(hit), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
        if (fs.existsSync(siblingBin)) {
          return { command: siblingBin, prefixArgs: [], label: siblingBin, useShell: false };
        }
        const siblingCli = path.join(path.dirname(hit), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
        if (fs.existsSync(siblingCli)) {
          return { command: process.execPath, prefixArgs: [siblingCli], label: siblingCli, useShell: false };
        }
        return { command: hit, prefixArgs: [], label: hit, useShell: true };
      }
      if (process.platform !== 'win32') {
        return { command: hit, prefixArgs: [], label: hit, useShell: false };
      }
    }
  } catch {
    // not found on PATH
  }

  return null;
}

function parseArgs(argv) {
  const opts = {
    check: false,
    mode: 'review',
    prompt: '',
    promptFile: '',
    resume: false,
    session: '',
    model: '',
    maxTurns: '',
    raw: false,
    help: false
  };
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      opts.check = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--raw') {
      opts.raw = true;
    } else if (arg === '--resume' || arg === '-r') {
      opts.resume = true;
    } else if (arg === '--new') {
      opts.resume = false;
      opts.session = '';
    } else if (arg === '--mode' && i + 1 < argv.length) {
      opts.mode = argv[++i];
    } else if (arg === '--prompt' && i + 1 < argv.length) {
      opts.prompt = argv[++i];
    } else if (arg === '--prompt-file' && i + 1 < argv.length) {
      opts.promptFile = argv[++i];
    } else if (arg === '--session' && i + 1 < argv.length) {
      opts.session = argv[++i];
    } else if (arg === '--model' && i + 1 < argv.length) {
      opts.model = argv[++i];
    } else if (arg === '--max-turns' && i + 1 < argv.length) {
      opts.maxTurns = argv[++i];
    } else {
      positional.push(arg);
    }
  }

  if (!opts.prompt && positional.length > 0) {
    opts.prompt = positional.join(' ');
  }
  return opts;
}

function printUsage() {
  console.log(`Usage: node scripts/ask-claude.mjs [options]

Options:
  --check                 Verify Claude Code CLI installation and saved session
  --mode <review|edit>    review (read-only plan, default) or edit (acceptEdits)
  --prompt <text>         Prompt text to send to Claude Code
  --prompt-file <path>    Read UTF-8 prompt text from file (recommended for Korean)
  --resume                Continue the previous Claude Code bridge session
  --session <id>          Resume a specific Claude Code session ID
  --model <alias>         Optional Claude model alias (e.g. sonnet, opus)
  --max-turns <n>         Optional turn limit for headless run
  --raw                   Print raw JSON output from Claude Code
`);
}

function readSavedSession() {
  try {
    if (!fs.existsSync(SESSION_FILE)) return null;
    return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function saveSession(meta) {
  try {
    fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
    fs.writeFileSync(SESSION_FILE, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  } catch {
    // non-fatal
  }
}

function readStdinIfPiped() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve('');
      return;
    }
    const chunks = [];
    process.stdin.on('data', (chunk) => chunks.push(chunk));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => resolve(''));
  });
}

function parseClaudeJsonOutput(rawStdout) {
  const trimmed = rawStdout.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const resultObj = [...parsed].reverse().find((item) => item && item.type === 'result');
      return resultObj || parsed[parsed.length - 1] || null;
    }
    return parsed;
  } catch {
    // Try newline-delimited JSON fallback
    const lines = trimmed.split(/\r?\n/).reverse();
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('{')) continue;
      try {
        const obj = JSON.parse(s);
        if (obj.type === 'result' || typeof obj.result === 'string') {
          return obj;
        }
      } catch {
        // continue
      }
    }
  }
  return null;
}

function runCheck(launcher, env) {
  console.log('=== Claude Code Bridge Check ===');
  console.log(`Repo Root : ${ROOT}`);
  console.log(`Node.js   : ${process.version}`);

  if (!launcher) {
    console.log('Claude CLI: NOT INSTALLED');
    console.log('');
    console.log('[설치 안내]');
    console.log('1) npm install -g @anthropic-ai/claude-code');
    console.log('2) 클로드_작업시작.bat 실행 (또는 터미널에서 claude 실행 후 로그인)');
    console.log('3) 완료 후 다시 확인: npm run claude:check');
    process.exit(2);
  }

  console.log(`Claude CLI: ${launcher.label}`);
  try {
    const ver = execFileSync(launcher.command, [...launcher.prefixArgs, '--version'], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      shell: launcher.useShell,
      timeout: 15000
    }).trim();
    console.log(`Version   : ${ver}`);
  } catch (err) {
    console.error(`Version   : FAILED (${err.message})`);
    process.exit(1);
  }

  const saved = readSavedSession();
  if (saved?.sessionId) {
    console.log(`Session   : ${saved.sessionId} (mode=${saved.mode || 'unknown'}, updated=${saved.updatedAt || ''})`);
  } else {
    console.log('Session   : (none yet)');
  }
  console.log('Status    : READY');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  const env = buildChildEnv();
  const launcher = findClaudeLauncher(env);

  if (opts.check) {
    runCheck(launcher, env);
    return;
  }

  if (opts.mode !== 'review' && opts.mode !== 'edit') {
    console.error(`[ERROR] Invalid --mode "${opts.mode}". Use "review" or "edit".`);
    process.exit(1);
  }

  if (!launcher) {
    console.error('[ERROR] Claude Code CLI is not installed on this machine.');
    console.error('Install with: npm install -g @anthropic-ai/claude-code');
    console.error('Then run "claude" once to sign in.');
    process.exit(2);
  }

  let promptText = opts.prompt;
  if (opts.promptFile) {
    const resolvedFile = path.isAbsolute(opts.promptFile)
      ? opts.promptFile
      : path.resolve(ROOT, opts.promptFile);
    if (!fs.existsSync(resolvedFile)) {
      console.error(`[ERROR] Prompt file not found: ${resolvedFile}`);
      process.exit(1);
    }
    promptText = fs.readFileSync(resolvedFile, 'utf8');
  } else if (!promptText) {
    promptText = await readStdinIfPiped();
  }

  promptText = promptText.trim();
  if (!promptText) {
    console.error('[ERROR] No prompt provided. Pass --prompt, --prompt-file, or stdin.');
    printUsage();
    process.exit(1);
  }

  let resumeId = opts.session;
  if (!resumeId && opts.resume) {
    const saved = readSavedSession();
    if (saved?.sessionId) {
      resumeId = saved.sessionId;
    } else {
      console.error('[WARN] --resume requested but no previous session exists; starting a new session.');
    }
  }

  const permissionMode = opts.mode === 'edit' ? 'acceptEdits' : 'plan';
  const allowedTools = opts.mode === 'edit' ? EDIT_ALLOWED_TOOLS : REVIEW_ALLOWED_TOOLS;
  const driverPrompt =
    opts.mode === 'edit'
      ? 'Fulfill the task provided on stdin inside this repository. Follow CLAUDE.md strictly (no emojis anywhere). Reply concisely in Korean summarizing edited files and verification status.'
      : 'Fulfill the analysis/review request provided on stdin inside this repository without modifying files. Follow CLAUDE.md strictly (no emojis anywhere). Reply concisely in Korean.';

  const cliArgs = [
    ...launcher.prefixArgs,
    '-p',
    driverPrompt,
    '--output-format',
    'json',
    '--permission-mode',
    permissionMode,
    '--allowedTools',
    allowedTools
  ];

  if (resumeId) {
    cliArgs.push('--resume', resumeId);
  }
  if (opts.model) {
    cliArgs.push('--model', opts.model);
  }
  if (opts.maxTurns) {
    cliArgs.push('--max-turns', String(opts.maxTurns));
  }

  const startedAt = Date.now();
  const child = spawn(launcher.command, cliArgs, {
    cwd: ROOT,
    env,
    shell: launcher.useShell,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  const stdoutChunks = [];
  const stderrChunks = [];
  child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
  child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

  child.stdin.write(promptText, 'utf8');
  child.stdin.end();

  const exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });

  const rawStdout = Buffer.concat(stdoutChunks).toString('utf8');
  const rawStderr = Buffer.concat(stderrChunks).toString('utf8');
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

  if (opts.raw) {
    if (rawStdout) process.stdout.write(rawStdout);
    if (rawStderr) process.stderr.write(rawStderr);
    process.exit(exitCode);
  }

  const parsed = parseClaudeJsonOutput(rawStdout);
  if (parsed) {
    const reply = typeof parsed.result === 'string' ? parsed.result.trim() : '';
    const sessionId = parsed.session_id || resumeId || '';
    const isError = Boolean(parsed.is_error) || exitCode !== 0;

    if (sessionId && !isError) {
      saveSession({
        sessionId,
        mode: opts.mode,
        updatedAt: new Date().toISOString(),
        durationMs: parsed.duration_ms || Date.now() - startedAt,
        costUsd: parsed.total_cost_usd ?? null,
        preview: reply.slice(0, 160)
      });
    }

    if (reply) {
      console.log(reply);
    } else if (rawStderr.trim()) {
      console.error(rawStderr.trim());
    }

    const metaParts = [`mode=${opts.mode}`];
    if (sessionId && !isError) metaParts.push(`session=${sessionId}`);
    metaParts.push(`time=${elapsedSec}s`);
    if (typeof parsed.total_cost_usd === 'number') {
      metaParts.push(`cost=$${parsed.total_cost_usd.toFixed(4)}`);
    }
    console.log(`\n[Claude Code Bridge] ${metaParts.join(' | ')}`);

    if (isError) {
      const lower = `${reply}\n${rawStderr}`.toLowerCase();
      if (lower.includes('not logged in') || lower.includes('/login') || lower.includes('auth') || lower.includes('api key')) {
        console.error('[안내] Claude Code 로그인이 필요합니다. 클로드_작업시작.bat(또는 터미널에서 claude)을 한 번 실행해 로그인해 주세요.');
      } else if (lower.includes('enotfound') || lower.includes('econnrefused') || lower.includes('network') || lower.includes('fetch failed')) {
        console.error('[안내] 외부 네트워크 연결이 차단되었습니다. 네트워크 접근이 허용된 환경에서 실행해 주세요.');
      }
      process.exit(exitCode || 1);
    }
    return;
  }

  if (rawStdout.trim()) {
    console.log(rawStdout.trim());
  }
  if (rawStderr.trim()) {
    console.error(rawStderr.trim());
  }

  if (exitCode !== 0) {
    const combined = `${rawStdout}\n${rawStderr}`.toLowerCase();
    if (combined.includes('login') || combined.includes('auth') || combined.includes('api key')) {
      console.error('\n[안내] Claude Code 로그인이 필요합니다. 클로드_작업시작.bat 또는 터미널에서 `claude`를 실행해 로그인해 주세요.');
    } else if (combined.includes('enotfound') || combined.includes('econnrefused') || combined.includes('network') || combined.includes('fetch failed')) {
      console.error('\n[안내] 외부 네트워크 연결이 차단되었습니다. 네트워크 접근이 허용된 환경에서 실행해 주세요.');
    }
    process.exit(exitCode);
  }
}

main().catch((err) => {
  console.error(`[ERROR] ${err.stack || err.message}`);
  process.exit(1);
});
