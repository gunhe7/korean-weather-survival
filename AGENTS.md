# AGENTS.md - Shared Cross-Agent Instructions

This project is co-developed by **Antigravity** and **Claude Code** on the same repository (`main` branch).

- Read `CLAUDE.md` for the complete architecture guide, non-negotiable product/design rules, and CSS pitfalls.
- Read `.claude/rules/button-design.md` before creating or modifying ANY button so every button follows the 9-layer Luminous Candy-Gloss (David Raskin) button design system.
- Read `HANDOFF.md` before starting any task to check the latest synced commit, active cache version, and open items from the previous agent session.
- To collaborate with Claude Code from inside a single Antigravity chat, follow `.agents/skills/claude-code-collab/SKILL.md` and use `node scripts/ask-claude.mjs` (`npm run claude:check`, `npm run claude:ask`, `npm run claude:edit`).
- Run `npm run verify` before committing and pushing to `origin/main`.
- Always update `HANDOFF.md` after pushing meaningful changes so the next agent picks up seamlessly.
