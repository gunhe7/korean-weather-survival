#!/usr/bin/env node
// Shared pre-commit verification script for Antigravity & Claude Code.
// Run via: npm run verify

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let failed = false;

function pass(msg) {
  console.log(`[PASS] ${msg}`);
}

function warn(msg) {
  console.log(`[WARN] ${msg}`);
}

function fail(msg) {
  failed = true;
  console.error(`[FAIL] ${msg}`);
}

function findGit() {
  const candidates = [
    'git',
    path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft/WinGet/Packages/Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe/cmd/git.exe'
    ),
    'C:/Program Files/Git/cmd/git.exe'
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

// 1. JS syntax check on all js/*.js and sw.js
const jsDir = path.join(ROOT, 'js');
const jsFiles = fs
  .readdirSync(jsDir)
  .filter((f) => f.endsWith('.js'))
  .sort()
  .map((f) => path.join(jsDir, f));
jsFiles.push(path.join(ROOT, 'sw.js'));

for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    fail(`JS syntax error in ${path.relative(ROOT, file)}:\n${err.stderr?.toString() || err.message}`);
  }
}
if (!failed) {
  pass(`JS syntax valid (${jsFiles.length} files checked)`);
}

// 2. CSS brace balance check
const cssPath = path.join(ROOT, 'style.css');
const cssText = fs.readFileSync(cssPath, 'utf8');
const openBraces = (cssText.match(/\{/g) || []).length;
const closeBraces = (cssText.match(/\}/g) || []).length;
if (openBraces === closeBraces) {
  pass(`style.css braces balanced (${openBraces} pairs)`);
} else {
  fail(`style.css brace mismatch: open=${openBraces}, close=${closeBraces}, diff=${openBraces - closeBraces}`);
}

// 3. Cache version consistency check across index.html and sw.js
const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

const cssVer = htmlText.match(/href="style\.css\?v=([^"]+)"/)?.[1] || '';
const gameVer = htmlText.match(/src="js\/game\.js\?v=([^"]+)"/)?.[1] || '';
const swKey = htmlText.match(/kws_sw_ver'\)\s*===\s*'([^']+)'/)?.[1] || '';
const swCache = swText.match(/CACHE_NAME\s*=\s*'k-weather-survival-v([^']+)'/)?.[1] || '';

const expectedSwSuffix = swCache.match(/(hd\d+)$/)?.[1] || '';
if (cssVer && cssVer === gameVer && cssVer === swCache && swKey === expectedSwSuffix) {
  pass(`Cache versions synced (v${swCache}, kws_sw_ver=${swKey})`);
} else {
  fail(
    `Cache version mismatch: style.css?v=${cssVer}, js/game.js?v=${gameVer}, sw.js=v${swCache}, kws_sw_ver=${swKey}`
  );
}

// 4. Zero Unicode emojis in uncommitted/staged git diff (added lines)
const gitBin = findGit();
if (gitBin) {
  try {
    const unstaged = execFileSync(gitBin, ['-C', ROOT, 'diff', '--unified=0'], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024
    });
    const staged = execFileSync(gitBin, ['-C', ROOT, 'diff', '--cached', '--unified=0'], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024
    });
    const addedLines = `${unstaged}\n${staged}`
      .split(/\r?\n/)
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .join('\n');
    const emojis = addedLines.match(/\p{Extended_Pictographic}/gu) || [];
    if (emojis.length === 0) {
      pass('Zero Unicode emojis in working/staged diff');
    } else {
      fail(`Found ${emojis.length} Unicode emoji(s) in added diff lines (project forbids emojis in code/UI)`);
    }
  } catch (err) {
    warn(`Skipped git diff emoji check: ${err.message}`);
  }
} else {
  warn('Git not found on PATH; skipped diff emoji check');
}

if (failed) {
  console.error('\nVerification FAILED. Fix the issues above before committing.');
  process.exit(1);
}
console.log('\nAll checks PASSED.');
