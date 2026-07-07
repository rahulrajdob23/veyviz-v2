# Caveman Plugin

This repo-local plugin packages the manual `caveman` skill for the Veyviz Hub
workspace.

## What it does

- adds a bundled `caveman` skill under `plugins/caveman/skills/`
- gives this repo a local plugin manifest at `plugins/caveman/.codex-plugin/plugin.json`
- is listed in the repo-local marketplace so Codex can discover it here

## What it does not do

- it does not replace repo instructions in `AGENTS.md`
- it does not replace repo auto-start hooks in `.codex/config.toml` and `.codex/hooks.json`

## Repo split

- `AGENTS.md`: stable repo instructions
- `.codex/config.toml` and `.codex/hooks.json`: repo-local Caveman auto-start
- `plugins/caveman/`: manual plugin fallback for Caveman mode
