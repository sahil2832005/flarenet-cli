# FlareNet CLI

Prepares a Node.js backend for FlareNet. The CLI finds deployment problems in a project, and an AI agent fixes them with your own API key.

## How it works

1. `flarenet normalize` runs 12 checks on the project.
2. The AI agent fixes the issues. It reads and writes files, and runs commands such as `npm install`.
3. `flarenet normalize --skip-agent` confirms the result.

## Requirements

- Node.js 20 or later
- An API key for one AI provider, unless you only analyze

## Setup

The package is not published to npm yet. Run it from source:

```bash
git clone https://github.com/sahil2832005/flarenet-cli.git
cd flarenet-cli
npm install
npm run build
npm link
```

`npm link` makes the `flarenet` command available in every folder.

Set the key of one provider:

| Provider | Variable | Model |
|---|---|---|
| Claude | `ANTHROPIC_API_KEY` | `claude-sonnet-5-5` |
| Gemini | `GEMINI_API_KEY` | `gemini-2.0-flash` |
| OpenAI | `OPENAI_API_KEY` | `gpt-4o` |

If more than one key is set, the CLI asks which provider to use.

## Commands

### normalize

Analyzes a project and fixes its issues.

```bash
flarenet normalize [path]
```

| Option | Description |
|---|---|
| `--model <name>` | Provider to use: `claude`, `gemini`, or `openai` |
| `--skip-agent` | Analyze only. Needs no API key |
| `--watch` | Analyze again on every file change. Does not run the agent |

Example output:

```
Project: simple-node (Express)

  pass      Package name: "simple-node"
  pass      Entry point "index.js" exists
  critical  Hardcoded port number (index.js:3)
  warning   No health endpoint found (index.js)

1 critical, 1 warning
```

Before you run the agent:

- Commit your work, so that you can undo the changes.
- Move secrets out of the project folder. The agent can read every file, including `.env`, and sends what it reads to the AI provider.

### setup

Adds the FlareNet rules to the instruction files of your IDE.

```bash
flarenet setup [path] --all
```

| Option | File |
|---|---|
| `--cursor` | `.cursor/rules/flarenet.mdc` |
| `--claude` | `CLAUDE.md` |
| `--copilot` | `.github/copilot-instructions.md` |
| `--windsurf` | `.windsurfrules` |

## Checks

| Check | Severity |
|---|---|
| `package.json` has a name | Critical |
| Entry point exists | Critical |
| `start` script exists and uses no dev tool | Critical |
| Port comes from `process.env.PORT` | Critical |
| Lockfile exists | Critical |
| No secrets in code | Critical |
| No `.env` file with real values | Critical |
| No malware signatures | Critical |
| No dangerous code patterns | Critical |
| No source files in other languages | Critical |
| Health route exists | Warning |
| Node.js version is set | Warning |

## Development

| Command | Purpose |
|---|---|
| `npm run build` | Build to `dist/` |
| `npm run dev` | Build on every change |
| `npm run typecheck` | Check types |
| `npm run lint` | Check code rules and formatting |
| `npm run lint:fix` | Fix code rules and formatting |
| `npm test` | Run the tests |

## Repository

```
bin/                CLI entry
src/agent/          AI agent, its tools, and the providers
src/analyzers/      Project checks
src/commands/       CLI commands
src/types/          Shared types
src/ui/             Terminal output
src/utils/          Shared helpers
tests/              Tests
```

## Engineering standards

These rules match the FlareNet backend.

### File names

Every source file is `fn-<layer>-<descriptor>.ts`.

| Layer | Folder | Example |
|---|---|---|
| `agent` | `src/agent/` | `fn-agent-tools.ts` |
| `provider` | `src/agent/providers/` | `fn-provider-claude.ts` |
| `analyzer` | `src/analyzers/` | `fn-analyzer-port.ts` |
| `command` | `src/commands/` | `fn-command-normalize.ts` |
| `type` | `src/types/` | `fn-type-analyzer.ts` |
| `ui` | `src/ui/` | `fn-ui-results.ts` |
| `util` | `src/utils/` | `fn-util-files.ts` |

- The descriptor is kebab-case.
- `index.ts` keeps its name.
- Tests are in `tests/` and end in `.test.ts`.
- A folder with a single file is not allowed.

### Code

- Indent: 4 spaces. Line length: 100 characters. Prettier applies both.
- Named exports only.
- JSDoc on exported functions. One line is enough.
- Comment a constraint or a workaround. Do not restate the code.
- No commented-out code.
- Plain ASCII text in code and output. No icons or emoji.

### Commits and branches

- Commit: `<type>(<scope>): <description>`, such as `fix(analyzer): skip lockfiles in the secret scan`.
- Branch: `<type>/<short-description>`, such as `fix/secret-scan`.
- Types: `feat`, `fix`, `refactor`, `style`, `docs`, `chore`, `test`, `perf`.

## License

MIT
