---
name: claude-code-collab
description: >-
  Invoke the local Claude Code CLI from inside an Antigravity chat so the user
  can collaborate with both Antigravity and Claude Code in a single chat thread.
  Use when the user asks to ask Claude Code, get a second opinion or code review
  from Claude Code, or delegate a coding/debugging task to Claude Code.
---

# Claude Code Single-Chat Collaboration

Use `scripts/ask-claude.mjs` to call the user's local `Claude Code` CLI (`claude -p`) cleanly on Windows with full UTF-8 Korean support and optional session continuity.

## Prerequisites Check

Check whether the local `claude` CLI is installed:

```powershell
node scripts/ask-claude.mjs --check
```

If exit code is `2` (`NOT INSTALLED`) or Claude returns an auth/login error, ask the user to run `클로드_작업시작.bat` (or `claude` in a terminal) once to finish login.

## Workflow

1. **Write the UTF-8 task prompt** into `.claude/bridge-prompt.txt` (gitignored) using `write_file`.
   - Include concrete file paths, line references, or goals so Claude Code can start immediately.
   - Remind Claude Code to follow `CLAUDE.md` (zero Unicode emojis, Color Liquid styling, responsive landscape rules).
2. **Choose the right mode**:
   - **Read-only review / diagnosis / second opinion (default)**:
     ```powershell
     node scripts/ask-claude.mjs --mode review --prompt-file .claude/bridge-prompt.txt
     ```
   - **Direct code edits by Claude Code** (only when the user asks Claude Code to edit/implement):
     ```powershell
     node scripts/ask-claude.mjs --mode edit --prompt-file .claude/bridge-prompt.txt
     ```
   - **Follow-up on the same Claude Code context**: add `--resume`:
     ```powershell
     node scripts/ask-claude.mjs --mode review --resume --prompt-file .claude/bridge-prompt.txt
     ```
3. **Sandbox / Network Handling**:
   - Always try the command inside the sandbox first (`BypassSandbox: false`).
   - Because Claude Code connects to Anthropic's API, if it fails due to network restriction, retry only the `node scripts/ask-claude.mjs ...` command with `BypassSandbox: true` and the identical `toolSummary`.
   - Keep the command literal and prefix-matchable (no shell variables or command substitutions) so approvals stay smooth.
4. **Integrate Results Back into Antigravity Chat**:
   - Present Claude Code's response clearly in Korean inside the current chat.
   - If `--mode edit` modified files:
     - Inspect `git status` and `git diff`.
     - Run `npm run verify`.
     - If game files (`index.html`, `style.css`, `js/*`, `assets/*`) changed, verify cache versions in `index.html` and `sw.js` are bumped and synced, update `HANDOFF.md`, commit, and push to `origin/main` when ready.
