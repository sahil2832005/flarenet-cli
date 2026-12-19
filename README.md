# FlareNet CLI

Prepares a Node.js backend for FlareNet. The CLI finds deployment problems in a project, and your own Claude Code fixes them.

## How it works

1. `flarenet scan` reads the code. It finds what the app needs, and checks the rules of the FlareNet standard. It does not change or run the code.
2. `flarenet normalize` lets Claude Code fix the issues, then writes `flarenet.json`.
3. `flarenet scan` confirms the result.

## Requirements

- Node.js 22 or later
- For `normalize`: Claude Code 2.1.251 or later, signed in with your own account, such as a Claude Pro or Max plan. Older versions have known security holes.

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

Prepare Claude Code:

1. Install it with the official installer: `irm https://claude.ai/install.ps1 | iex` on Windows, or `curl -fsSL https://claude.ai/install.sh | bash` on macOS and Linux.
2. Open it with `claude` and sign in.
3. Run `flarenet connect` to check that it is ready.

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

Fixes the issues of a project with Claude Code, asks what the code does not answer, and writes `flarenet.json`.

```bash
flarenet normalize [path]
```

1. Scans the project. With syntax errors or a part FlareNet does not host, it stops here and changes no file.
2. When the project has lockfiles of several package managers, asks which one it uses and deletes the others.
3. Claude Code fixes the issues, after you agree. The CLI lists each file it changed, and scans again.
4. Asks the open questions, such as which database the app uses.
5. Claude Code reads the code and checks the answers. When the code shows that an answer is wrong, the CLI shows its answer and reason, and you pick one.
6. Scans again with the answers. Claude Code fixes what the answers show, such as a URL variable to rename. The CLI scans again.
7. Shows what `flarenet.json` contains and asks before it writes the file.

Claude Code works with limits that the CLI sets:

- It can read and edit the files of the project, and nothing outside it. It cannot read files that usually hold secrets: `.env`, `.npmrc`, `.pem`, `.key`, `.p12` and `.pfx`.
- It cannot run commands, so it never installs packages or runs the code. When it changes the dependencies in `package.json`, the CLI tells you to run the install and commit the lockfile. It also names each new package and each script that an install would run.
- It cannot change `flarenet.json`, files with secrets, lockfiles, or files that make an editor, git or CI run code, such as `.vscode/`, `.husky/`, `.claude/` and `.github/`. The CLI puts them back, even when the run fails. `.env.example` can change. When a fix renames a variable, the CLI names the `.env` and `.github/` files that you must update.
- The settings and hooks of the project are not loaded.

Before the first change, the CLI keeps a copy of the project files outside the project, in `~/.flarenet/undo/`. After the run, only the copies of changed files stay there. `flarenet undo` puts back every file that the run changed, also without git.

You can stop a run with Ctrl+C. The CLI stops Claude Code, puts the protected files back, and `flarenet undo` still works.

When the project creates its tables outside the code, Claude Code can write a migration from your queries. Compare it with your real tables before you push.

The file is written only when the project has no critical issues, open questions or unsupported parts. Scaling issues do not stop it. Commit the file and push: FlareNet stops a repository without it.

The answers are saved in `flarenet.json`, so the next run does not ask again. Do not edit the file by hand, because the next run writes it again from the code.

Without a terminal, such as in CI, the CLI cannot ask. It uses the saved answers, and lets Claude Code edit files and writes the file only with `--yes`. The exit code is 1 when the file is not written.

| Option | Description |
|---|---|
| `-y, --yes` | Let Claude Code edit files and write `flarenet.json` without asking |

Before you run it:

- Commit your work, so that `git diff` shows only the changes of the run.
- Remove secrets from other files, such as `docker-compose.yml`. Claude Code can read those, and sends what it reads to Anthropic.
- Use it only on code that you trust. Read the changes with `git diff` before you install or start the app.

### undo

Puts back the files that the last `normalize` run changed: lockfiles it deleted, edits of Claude Code, new files and `flarenet.json`.

```bash
flarenet undo [path]
```

When you changed one of those files after the run, the CLI lists it and asks first, because undo overwrites the change. Files larger than 1 MB have no copy, except lockfiles: put them back with git. Files with secrets are never copied out of the project. When the CLI itself is killed during a run, check them by hand.

| Option | Description |
|---|---|
| `-y, --yes` | Undo without asking |

### connect

Checks that Claude Code is installed and signed in, and shows which account it runs on.

```bash
flarenet connect
```

### setup

Adds the FlareNet rules to `CLAUDE.md`, so that Claude Code keeps to them in later work.

```bash
flarenet setup [path]
```

## Claude Code and your account

- The CLI runs the Claude Code that you installed, unchanged. It does not include a copy.
- You sign in to Claude Code yourself. The CLI never starts a login, and never asks for or stores your Claude password, token or API key.
- Anthropic counts the use on your account, with the limits of your plan. FlareNet does not sell or resell it.
- Claude Code also uses an API key when you set one, such as `ANTHROPIC_API_KEY`. Anthropic bills a key per use, also when you have a plan. The CLI shows which one is in use before a run.
- The code that Claude Code reads goes to Anthropic, or to the cloud provider that you set up. With a Free, Pro, Max or Ultra plan, Anthropic can train models with it when you allow that in your [privacy settings](https://claude.ai/settings/data-privacy-controls). Check the setting before you use company code.
- A personal plan is for your own use. In CI, use an Anthropic API key.
- FlareNet is a separate product. Anthropic did not build it and does not endorse it.

## Security

Do not start the CLI with `npx` inside a project that you do not trust: npm then reads the `.npmrc` of that project. See [SECURITY.md](SECURITY.md) for what the CLI protects against, how that is tested, and how to report a problem.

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
| 8 | A build command creates the files that start needs, and node can run them | Critical |
| 9 | Each service connection comes from one URL variable | Critical |
| 10 | A migrate command creates the database tables | Critical |
| 11 | A worker command runs background jobs | Critical |
| 12 | Sessions are not stored in memory | Scaling |
| 13 | Uploads and other saved files are not stored on local disk | Scaling |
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
src/agent/          Claude Code: fixing issues and checking answers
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
| `agent` | `src/agent/` | `fn-agent-claude-code.ts` |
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
