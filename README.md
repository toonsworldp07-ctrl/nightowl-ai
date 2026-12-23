# NightOwl AI

**An overnight AI maintenance assistant built for the NIGHT SHIFT - AI Hackathon by WeMakeDevs and SonarFuture AGI.**

## Features

- Read-only Git repository scanning.
- Persistent checkpoints and recovery.
- Offline maintenance checks.
- Consent-gated AI repository analysis.
- Local AI integration using Ollama and Qwen 2.5 3B.
- Six-hour overnight maintenance supervisor.
- Persistent run state and morning report.

## Technology

- TypeScript
- Node.js
- Omega Agent Runtime
- Ollama
- Qwen 2.5 3B

## Requirements

- Node.js and npm
- Git
- Ollama (optional, for local AI analysis)

## Installation

```bash
git clone https://github.com/toonsworldp07-ctrl/nightowl-ai.git
cd nightowl-ai
npm install
```

## Local AI Setup

Download the model:

```bash
ollama pull qwen2.5:3b
```

Configure PowerShell:

```powershell
$env:OMEGA_MODEL_API_KEY = "local-placeholder"
$env:OMEGA_MODEL_BASE_URL = "http://localhost:11434/v1"
$env:OMEGA_MODEL = "qwen2.5:3b"
```

## Run

```bash
npm start
```

Repository scan:

```bash
npm run scan -- --repo .
```

Offline maintenance:

```bash
npm run maintain -- --repo . --checks test,typecheck,scaffold
```

Consent-gated AI analysis:

```bash
npm run maintain -- --repo . --analyze-with-model
```

Overnight supervisor:

```bash
npm run overnight -- --repo .
```

Resume a run:

```bash
npm run overnight -- --run <run-id>
```

## Tests

```bash
npm test
npm run typecheck
npm run check:scaffold
```

On Windows PowerShell, use `npm.cmd` if direct `npm` commands are blocked.

## Security

- Offline maintenance is the default.
- AI analysis requires explicit approval.
- Repository inspection is bounded.
- Secrets are redacted before model analysis.
- Local HTTP is restricted to loopback endpoints.
- Do not commit API keys, `.env`, or private credentials.

## Project Structure

- `src/` - application source code
- `test/` - automated tests
- `scripts/` - project checks
- `runs/` - local execution records
- `omega.agent.json` - agent specification
- `omega.workflow.json` - workflow definition

## Hackathon Submission

- GitHub: https://github.com/toonsworldp07-ctrl/nightowl-ai
- SonarQube: To be added
- Demo video: To be added
- Feedback form: To be completed

## Goal

Help developers automate repetitive overnight maintenance tasks with AI, explicit consent, and recoverable execution.

Built for NIGHT SHIFT – AI.