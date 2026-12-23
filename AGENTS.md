# NightOwl AI - Agent Instructions

## Project Overview

NightOwl AI is an overnight AI maintenance assistant built with TypeScript, Node.js, and the Omega Agent Runtime.

Its purpose is to help developers inspect repositories, run maintenance checks, analyze findings with explicit consent, and recover interrupted work.

## Core Features

- Read-only Git repository scanning.
- Persistent checkpoints and recovery.
- Offline maintenance reports.
- Consent-gated AI maintenance analysis.
- Local Ollama model integration.
- Overnight maintenance supervisor with configurable cycles.
- Persistent run state and morning reports.

## Operating Rules

- Keep `omega.agent.json` as the portable agent specification.
- Prefer offline execution by default.
- Require explicit approval before model analysis.
- Never expose API keys, credentials, or private tokens.
- Keep repository inspection bounded and read-only.
- Do not perform destructive repository changes without approval.
- Preserve checkpoint and recovery data.
- Keep sensitive local files out of version control.

## AI Model Configuration

The project supports an OpenAI-compatible local endpoint through Ollama.

Example configuration:

- Provider: `nightowl`
- Base URL: `http://localhost:11434/v1`
- Model: `qwen2.5:3b`

Local model analysis must remain consent-gated.

## Maintenance Commands

- `npm run scan -- --repo .`
- `npm run maintain -- --repo . --checks test,typecheck,scaffold`
- `npm run maintain -- --repo . --analyze-with-model`
- `npm run overnight -- --repo .`

## Recovery

Overnight execution stores state and logs under `runs/`.

Use the recorded run ID to resume an interrupted execution:

`npm run overnight -- --run <run-id>`

## Development Checks

Before release, run:

- `npm.cmd test`
- `npm.cmd run typecheck`
- `npm.cmd run check:scaffold`

## Security Boundaries

- `.env` and local secret files must not be committed.
- Never place real credentials in documentation or test fixtures.
- External model endpoints must use HTTPS.
- HTTP is permitted only for loopback endpoints used for local development.
- Review all files before committing or publishing.

## Documentation

Keep `README.md` accurate and aligned with the implemented features. Do not claim tests, integrations, or overnight runs succeeded unless verified.