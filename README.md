# flarenet-cli

FlarNet CLI — normalize your Node.js codebase for FlarNet deployment using your own AI model.

```bash
npx flarenet-cli normalize
```

---

## How it works

```
flarenet normalize
       ↓
Scans your codebase for deployment issues
       ↓
Runs an AI agent loop using your own API key
(Claude · Gemini · OpenAI)
       ↓
Agent reads files, writes fixes, runs npm commands
— live in your terminal —
       ↓
All issues fixed → ready to upload to FlarNet
```

The CLI owns the context and tools. You bring the model. Zero AI cost for FlarNet.

---

## Setup

**1. Install**

```bash
# Run directly with npx (no install needed)
npx flarenet-cli normalize

# Or install globally
npm install -g flarenet-cli
```

**2. Set your AI provider API key**

Pick one provider and export its key:

```bash
# Claude (recommended)
export ANTHROPIC_API_KEY=sk-ant-...

# Gemini
export GEMINI_API_KEY=AIza...

# OpenAI
export OPENAI_API_KEY=sk-...
```

The CLI auto-detects which key is available. If multiple are set, it asks you to pick.

**3. Run from your project root**

```bash
cd your-project
npx flarenet-cli normalize
```

---

## Commands

### `normalize [path]`

Scan and fix a Node.js project.

```bash
# Run in current directory
flarenet normalize

# Run against a specific path
flarenet normalize ./my-backend

# Pick a specific AI model
flarenet normalize --model claude
flarenet normalize --model gemini
flarenet normalize --model openai

# Analyze only — skip the agent
flarenet normalize --skip-agent
```

| Flag | Description |
|---|---|
| `--model <name>` | AI provider: `claude`, `gemini`, `openai` |
| `--skip-agent` | Analyze and report issues only, do not run the agent |

---

## What it checks

| Check | Severity | Why |
|---|---|---|
| Missing `start` script in package.json | Critical | FlarNet needs `npm start` to launch your app |
| Hardcoded port number | Critical | Must use `process.env.PORT` for dynamic assignment |
| No lockfile (`package-lock.json` / `yarn.lock`) | Critical | Reproducible installs required |
| Hardcoded secrets or API keys in source | Critical | Security — must use environment variables |
| No health endpoint (`/health`, `/ping`, `/status`) | Warning | Required for load balancer health checks |
| Node version not specified | Warning | Prevents runtime version mismatches |

---

## Supported AI providers

| Provider | Model used | Key needed |
|---|---|---|
| **Claude** (Anthropic) | `claude-opus-4-5` | `ANTHROPIC_API_KEY` |
| **Gemini** (Google) | `gemini-2.0-flash` | `GEMINI_API_KEY` |
| **OpenAI** | `gpt-4o` | `OPENAI_API_KEY` |

---

## What the agent does

When issues are found, the CLI starts an agent loop:

```
  ◆ FlarNet Agent  ·  Claude  ·  2 issues

  [r] read_file   server.js
      ✓  const app = express()...
  [w] write_file  server.js
      ✓  Written: server.js
  [r] read_file   package.json
      ✓  {"name": "my-app"...
  [w] write_file  package.json
      ✓  Written: package.json
  [$] run_command  npm install
      ✓  added 142 packages

  ✓ All issues fixed — ready to upload to FlarNet
```

The agent:
- Reads your files to understand context
- Makes the smallest surgical change per issue
- Verifies each fix by re-reading the file
- Runs `npm install` to confirm clean dependencies
- Stops when all issues are resolved

---

## Requirements

- Node.js >= 18
- An API key for at least one supported provider

---

## License

MIT
