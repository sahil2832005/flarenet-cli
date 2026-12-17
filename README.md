# FlareNet CLI

Prepares a Node.js backend for FlareNet. The CLI finds deployment problems in a project, and an AI agent fixes them with your own API key.

## How it works

1. `flarenet scan` reads the code. It finds what the app needs, and checks the rules of the FlareNet standard. It does not change or run the code.
2. `flarenet normalize` lets the AI agent fix the issues.
3. `flarenet scan` confirms the result.

## Requirements

- Node.js 20 or later
- An API key for one AI provider, only for `normalize`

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

### scan

Checks a project without changing it.

```bash
flarenet scan [path]
```

| Option | Description |
|---|---|
| `--json` | Print the result as JSON |
| `--watch` | Scan again on every file change |

Example output:

```
Project: my-api (Express)

Needs
  services  postgres (DATABASE_URL), redis (REDIS_URL)
  generated JWT_SECRET
  from you  STRIPE_SECRET_KEY, LOG_LEVEL (optional)

Rules
  pass      Lockfile found (npm)
  pass      Health route: /health
  critical  Rule 7: App does not handle SIGTERM (src/server.js)
  scaling   Rule 12: Sessions are stored in memory (src/app.js:14)

Fix 1 critical issue.
```

| Label | Meaning |
|---|---|
| `critical` | FlareNet does not host the app until this is fixed |
| `scaling` | The app runs, but only as a single copy |
| `question` | The code does not give a clear answer, so you decide |
| `blocked` | FlareNet does not support this part yet |

The exit code is 1 when the app has critical issues or unsupported parts.

### normalize

Fixes the issues of a project with an AI agent, asks what the code does not answer, and writes `flarenet.json`.

```bash
flarenet normalize [path]
```

1. Scans the project.
2. The agent fixes the issues. The CLI scans again.
3. Asks the open questions, such as which database the app uses, then scans again with the answers.
4. The agent fixes what the answers show, such as a URL variable to rename. The CLI scans again.
5. Shows what `flarenet.json` contains and asks before it writes the file.

The file is written only when the project has no critical issues, open questions or unsupported parts. Scaling issues do not stop it. Commit the file and push: FlareNet stops a repository without it.

The answers are saved in `flarenet.json`, so the next run does not ask again. Do not edit the file by hand, because the next run writes it again from the code. The agent cannot write it either.

Without a terminal, such as in CI, the CLI cannot ask. It uses the saved answers, and writes the file only with `--yes`. The exit code is 1 when the file is not written.

| Option | Description |
|---|---|
| `--model <name>` | Provider to use: `claude`, `gemini`, or `openai` |
| `-y, --yes` | Write `flarenet.json` without asking |

Before you run it:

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

## Rules

| # | Rule | Severity |
|---|---|---|
| 1 | Exactly one lockfile | Critical |
| 2 | The start command runs plain `node` | Critical |
| 3 | The server listens on `PORT` and accepts outside connections | Critical |
| 4 | The app has a health route | Critical |
| 5 | The code contains no secrets | Critical |
| 6 | The app starts without a `.env` file | Critical |
| 7 | The app handles `SIGTERM` | Critical |
| 8 | A build command creates the files that start needs | Critical |
| 9 | Each service connection comes from one URL variable | Critical |
| 10 | A migrate command creates the database tables | Critical |
| 11 | A worker command runs background jobs | Critical |
| 12 | Sessions are not stored in memory | Scaling |
| 13 | Uploads are not stored on local disk | Scaling |
| 14 | Scheduled jobs do not run in the web server | Scaling |
| 15 | Socket.IO uses a shared adapter | Scaling |
| 16 | The database connection pool has a limit | Scaling |

## Development

| Command | Purpose |
|---|---|
| `npm run build` | Build to `dist/` |
| `npm run dev` | Build on every change |
| `npm run typecheck` | Check types |
| `npm run lint` | Check code rules and formatting |
| `npm run lint:fix` | Fix code rules and formatting |
| `npm test` | Run the tests |
| `npm run benchmark` | Scan 80 public repositories and compare the result with known answers |

## Benchmark

`benchmark/answers.json` contains public repositories at fixed commits, with the right answers. The answers were written by reading the code, not by running the scanner.

```bash
npm run benchmark
npm run benchmark -- owner/name
```

| Result | Meaning |
|---|---|
| `right` | The scanner found the right answer |
| `asked` | The scanner was not sure and asked the user |
| `missed` | The scanner did not find something |
| `wrong` | The scanner gave a wrong answer. This is the worst result |

Some answers also list the variables: `required`, `optional`, `generated`, and `ignore` for names that are not scored. The `env` row has two more results: `kind` means required and optional are swapped, and `extra` means the scanner lists a name that the answer does not.

The command fails when a service is wrong, a scan crashes, a needed variable is missed, or a variable that the user must give is generated. It downloads the repositories to `../flarenet-benchmark`, about 200 MB. Keep them outside this project, and never install or run their code.

When the scanner is wrong about a project, add that project to `answers.json` first. Then fix the scanner.

## Repository

```
bin/                CLI entry
src/agent/          AI agent, its tools, and the providers
src/analyzers/      One check for each rule
src/commands/       CLI commands
src/detectors/      Finds commands, services and variables
src/scanner/        Reads the project and runs the scan
src/types/          Shared types
src/ui/             Terminal output
src/utils/          Shared helpers
tests/              Tests
benchmark/          Public repositories with known answers
```

## Engineering standards

These rules match the FlareNet backend.

### File names

Every source file is `fn-<layer>-<descriptor>.ts`.

| Layer | Folder | Example |
|---|---|---|
| `agent` | `src/agent/` | `fn-agent-tools.ts` |
| `provider` | `src/agent/providers/` | `fn-provider-claude.ts` |
| `analyzer` | `src/analyzers/` | `fn-analyzer-secrets.ts` |
| `detector` | `src/detectors/` | `fn-detector-services.ts` |
| `scanner` | `src/scanner/` | `fn-scanner-project.ts` |
| `command` | `src/commands/` | `fn-command-normalize.ts` |
| `type` | `src/types/` | `fn-type-scan.ts` |
| `ui` | `src/ui/` | `fn-ui-results.ts` |
| `util` | `src/utils/` | `fn-util-ast.ts` |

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
