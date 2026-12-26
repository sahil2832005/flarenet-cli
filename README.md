# FlareNet CLI

Command line tool that prepares a Node.js backend for FlareNet. It checks the code against the FlareNet standard, lets the Claude Code on your machine fix the issues, and writes `flarenet.json`, the file that FlareNet deploys from.

> **Beta.** This is pre-release software under active development. Commands, rules, and the shape of `flarenet.json` may change between versions. Run it only on projects you can review and revert: every `normalize` run shows a `git diff` first and can be undone with `flarenet undo`. Hosting on FlareNet is not live yet; this beta prepares your code and writes `flarenet.json`. Please report problems at <https://github.com/sahil2832005/flarenet-cli/issues>.

This document is the operating guide for the CLI. Changes to the CLI itself follow the [Engineering standards](#engineering-standards).

## Status and limitations

What works now:

- `scan` checks a Node.js backend against the FlareNet standard.
- `normalize` fixes the issues with your Claude Code and writes `flarenet.json`.
- `undo` takes back the last run.

Not built yet:

- Hosting. FlareNet does not deploy the app from `flarenet.json` yet; this beta only prepares the code.

Not supported in this beta (the CLI stops before it changes a file):

- Databases other than one PostgreSQL or one MongoDB, with Redis beside it.
- MySQL, SQLite, MongoDB Atlas search, and Firebase or Supabase used as the main database.
- A separate worker process, and apps that need more than one running copy (rules 11 to 16 are noted, not fixed).

The target is a single small monolith backend (the Starter shape). Larger setups come in later releases.

## Runtime

| Component | Version | Responsibility |
|---|---|---|
| Node.js | 22 or later | Runs the CLI |
| Claude Code | 2.1.251 or later | Fixes the issues and checks your answers (`normalize` only) |
| Git | Any recent version | Lists the project files and shows the changes |

`scan` works without Claude Code. The CLI supports no other AI provider.

## Requirements

- Node.js 22 or later
- Git
- Claude Code, signed in with your own account, such as a Claude Pro or Max plan

## Setup

Install the beta from npm:

```bash
npm install -g flarenet-cli@beta
```

This makes the `flarenet` command available in every folder. To run it once without
installing, use `npx flarenet-cli@beta <command>`.

To work on the CLI itself, install from source instead:

```bash
git clone https://github.com/sahil2832005/flarenet-cli.git
cd flarenet-cli
npm install
npm run build
npm link
```

Install Claude Code on Windows, in PowerShell:

```powershell
irm https://claude.ai/install.ps1 | iex
```

On macOS and Linux:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

Open it once with `claude` and sign in. Then check the connection:

```bash
flarenet connect
```

The CLI answers `Claude Code is ready` and names the account that it runs on.

## Usage

From the root of your backend, with your work committed:

```bash
flarenet scan
flarenet normalize
git diff
```

1. `scan` shows what the app needs and which rules it breaks. It changes nothing.
2. `normalize` fixes the issues, asks what the code does not answer, and writes `flarenet.json`.
3. Read the changes with `git diff`. Then commit them with `flarenet.json` and push.

To take back the last run, use `flarenet undo`.

`flarenet` without a command opens the start screen. It shows the state of the current folder and a menu of all commands. Choose with the arrow keys and Enter.

## Commands

| Command | Action |
|---|---|
| `flarenet` | Open the start screen with the menu |
| `flarenet scan [path]` | Check a project without changing it |
| `flarenet verify [path]` | Check a project is ready to host: `flarenet.json` exists and every rule passes |
| `flarenet normalize [path]` | Fix a project with Claude Code and write `flarenet.json` |
| `flarenet undo [path]` | Put back the files that the last `normalize` run changed |
| `flarenet connect` | Check that Claude Code is installed and signed in |
| `flarenet setup [path]` | Add the FlareNet rules to `CLAUDE.md` for later work with Claude Code |

`[path]` is the project folder. The default is the current folder.

| Option | Command | Effect |
|---|---|---|
| `--json` | `scan`, `verify` | Print the result as JSON |
| `--watch` | `scan` | Scan again on every file change |
| `-y`, `--yes` | `normalize` | Edit files and write `flarenet.json` without asking |
| `-y`, `--yes` | `undo` | Undo without asking, also over files that you changed after the run |
| `-h`, `--help` | All | Show the help with examples |
| `-v`, `--version` | `flarenet` | Print the version |
| `--no-color` | All | Print without colors |

The CLI also prints without colors when `NO_COLOR` is set, and when the output goes to a file or a pipe.

### scan

```
FlareNet CLI v0.1.0  scan

Project
  name       my-api
  framework  Express

Your app needs
  database   PostgreSQL found in prisma/schema.prisma
  cache      Redis found in src/cache.js
  tables     npx prisma migrate deploy

Connections
  FlareNet   DATABASE_URL, REDIS_URL
  generated  JWT_SECRET
  from you   STRIPE_SECRET_KEY
  optional   LOG_LEVEL

Rules
  pass       Lockfile found (npm)
  pass       Health route: /health
  critical   Rule 3: Server only accepts local connections
             src/server.js:17
             Fix: Set the host to '0.0.0.0', also as the default of a host variable.

  Result     2 passed, 1 critical
  Status     Fix 1 critical issue.
  Next       flarenet normalize
             Fixes the issues with Claude Code, then writes flarenet.json.
```

`Connections` shows who sets each variable: `FlareNet` creates the service and sets its URL, `generated` is a random secret, and you enter the values of `from you`.

| Label | Meaning |
|---|---|
| `critical` | FlareNet does not host the app until this is fixed |
| `note` | The app works on FlareNet, but not with more than one copy of it |
| `question` | The code does not give a clear answer, so you decide |
| `syntax` | The file has a syntax error |
| `blocked` | FlareNet does not support this part yet |

The exit code is 1 when the project has critical issues, syntax errors, or unsupported parts. A scan stops with an error after 2 minutes. Most projects take a few seconds.

### verify

`verify` answers one question: is this project ready to host? It is the gate FlareNet runs on the server, so you can run the same check before you push. Like `scan`, it needs no Claude Code.

It passes only when `flarenet.json` is present and valid, and a fresh scan finds no critical issues, open questions, syntax errors, or unsupported parts. A missing `flarenet.json` fails on its own: run `flarenet normalize` first to write it.

```
flarenet verify
flarenet verify --json
```

With `--json` it prints a result the server reads:

```json
{
  "ok": true,
  "reason": null,
  "message": "The project is ready to host.",
  "flarenetJson": { "exists": true, "valid": true },
  "scan": { "...": "the full scan result, or null when there is no flarenet.json" }
}
```

`reason` is `no-config` when `flarenet.json` is missing, `invalid-config` when it does not parse, `not-ready` when the scan finds blockers, and `null` when the project passes. The exit code is 0 when `ok` is true and 1 otherwise.

### normalize

1. Scans the project. Syntax errors or an unsupported part stop the run before any change.
2. Asks which package manager to keep when the project has several lockfiles. Offers to save a Prisma migration as UTF-8 when Prisma cannot read it.
3. Claude Code fixes the issues, after you agree. The CLI lists the changed files and scans again.
4. Asks the open questions, such as which database the app uses.
5. Claude Code checks your answers against the code. You decide when it disagrees.
6. Shows the content of `flarenet.json` and asks before it writes the file.

The CLI writes `flarenet.json` only when no critical issue and no question is open. It contains your answers, so the next run does not ask again. Do not edit it by hand.

Without a terminal, such as in CI, the CLI uses the saved answers and needs `--yes`. The exit code is 1 when the file is not written.

### undo

Puts back edited files, deleted lockfiles, and `flarenet.json`, and removes new files. It works without Git. The copies are in `~/.flarenet/undo/`, outside the project.

Files with secrets and files larger than 1 MB have no copy, except lockfiles. The CLI names them.

## Claude Code

`normalize` starts the Claude Code on your machine with these limits:

| Claude Code | Limit |
|---|---|
| Can read | Project files, except `.env` files, key files, and settings files with a password, key, or token in them |
| Can edit | Source code, `package.json`, and other settings that the app needs |
| Cannot edit | `flarenet.json`, lockfiles, files with secrets, and CI, Git hook, and editor settings |
| Cannot do | Run commands, install packages, start the app, or leave the project folder |

- The CLI puts back every file that Claude Code must not change.
- After new dependencies, the CLI tells you to run the install. Check the new package names first.
- Claude Code sends the code that it reads to Anthropic, or to the cloud provider that you set up. It can read secrets that are written in the source code. Remove them before a run.
- The CLI hides secret files from Claude Code by their name and content, but this is a best-effort check, not a guarantee. Treat it as a safety net, not a substitute for keeping secrets out of the code and in `.env` files.
- Anthropic can train models with code from a personal plan when your [privacy settings](https://claude.ai/settings/data-privacy-controls) allow it. Check them before you use company code.
- Usage counts on your own Claude account. When `ANTHROPIC_API_KEY` is set, Claude Code uses that key, and Anthropic bills it per use.
- A personal plan is for your own use. In CI, use an Anthropic API key.
- The CLI never asks for your Claude password, token, or API key, and never stores them.

FlareNet is a separate product. Anthropic did not build it and does not endorse it.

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
| 8 | A build command creates the files that start needs, and Node can run them | Critical |
| 9 | Each service connection comes from its standard URL variable | Critical |
| 10 | Migrations create every database table | Critical |
| 11 | Background jobs run outside the web server | Note |
| 12 | Sessions are not stored in memory | Note |
| 13 | Uploads and other saved files are not stored on local disk | Note |
| 14 | Scheduled jobs do not run in the web server | Note |
| 15 | Socket.IO uses a shared adapter | Note |
| 16 | The database connection pool has a limit | Note |

Rules 11 to 16 matter only with more than one copy of the app. FlareNet runs one copy, so `normalize` does not change this code.

### Services

FlareNet creates these services and sets their URL. The code reads exactly these names.

| Service | Variable |
|---|---|
| PostgreSQL | `DATABASE_URL` |
| MongoDB | `MONGODB_URL` |
| Redis | `REDIS_URL` |

- A project has one database, PostgreSQL or MongoDB. Redis can be next to it.
- `normalize` changes other names, separate host and password settings, and fixed `ssl` or `tls` options in the code.
- Products such as Stripe, or Firebase and Supabase for login and push messages, stay your own. You enter their keys.
- Not supported yet: MySQL, SQLite, MongoDB Atlas search, Firebase or Supabase as the database, and a separate worker process. The CLI stops before it changes a file.

## Troubleshooting

| Symptom | Action |
|---|---|
| `flarenet` is not recognized | Run `npm link` in the CLI folder, then open a new terminal. |
| `No package.json found` | Run the command in the root of the backend, or pass its path. |
| `Claude Code is not installed` | Install it with the command in [Setup](#setup), then open a new terminal. |
| `Claude Code is too old` | Run `claude update`. |
| `You are not signed in to Claude Code` | Run `claude` and sign in. Then run `flarenet connect`. |
| The run uses an API key, not your plan | Remove `ANTHROPIC_API_KEY` from the environment. |
| `Fix the syntax errors first` | Fix the files under `Could not read`, then scan again. |
| `FlareNet cannot host this project yet` | Read `Not supported yet`. Replace that part, or wait for support. |
| `flarenet.json was not written` | Issues or questions are still open. Run `flarenet normalize` again. |
| `package.json changed` | Run the install command that the CLI shows, then commit the lockfile. |
| `is a link to another file` | Replace the link with a real file. The CLI does not follow links. |
| A fix is wrong | Run `flarenet undo`. |

## Repository

```
bin/                CLI entry
src/agent/          Claude Code: fixes and the check of answers
src/analyzers/      One check for each rule
src/commands/       CLI commands
src/detectors/      Finds commands, services, and variables
src/scanner/        Reads the project and runs the scan
src/types/          Shared types
src/ui/             Terminal output
src/utils/          Shared helpers
```

## Verification

From the repository root, after `npm install`:

```bash
npm run lint
npm run typecheck
npm run build
```

`npm run lint:fix` corrects formatting. `npm run dev` builds again on every change. CI runs the same checks on Linux and Windows.

## Engineering standards

These rules match the FlareNet backend and are mandatory for every change.

### File names

Every source file is `fn-<layer>-<descriptor>.ts`.

| Layer | Folder | Example |
|---|---|---|
| `agent` | `src/agent/` | `fn-agent-claude-code.ts` |
| `analyzer` | `src/analyzers/` | `fn-analyzer-secrets.ts` |
| `command` | `src/commands/` | `fn-command-normalize.ts` |
| `detector` | `src/detectors/` | `fn-detector-services.ts` |
| `scanner` | `src/scanner/` | `fn-scanner-project.ts` |
| `type` | `src/types/` | `fn-type-scan.ts` |
| `ui` | `src/ui/` | `fn-ui-results.ts` |
| `util` | `src/utils/` | `fn-util-ast.ts` |

- Prefix: `fn-`.
- Layer: one word from the table.
- Descriptor: kebab-case. Lowercase, hyphens only.
- `index.ts` keeps its name.

### Folders

- Folder names are kebab-case.
- A folder that contains one source file and no subfolders is not allowed. `bin/` is the exception.
- Test projects, benchmarks, and reports stay outside the repository.

### Commits

Format: `<type>(<scope>): <description>`

```
feat(detector): find the Redis connection of BullMQ
fix(analyzer): skip lockfiles in the secret scan
docs(readme): document the undo command
```

| Type | Use |
|---|---|
| `feat` | New capability |
| `fix` | Defect |
| `refactor` | Restructure with the same behaviour |
| `style` | Formatting, naming, or whitespace |
| `docs` | Documentation |
| `chore` | Build, tooling, or dependencies |
| `test` | Tests |
| `perf` | Performance |

Scopes: `agent`, `analyzer`, `command`, `detector`, `scanner`, `type`, `ui`, `util`, `security`, `structure`, `readme`, `deps`, `ci`.

- Description starts with a lowercase verb.
- No trailing period.
- Subject line under 72 characters.
- Add a body after a blank line when the subject does not state the reason.

### Branches

```
<type>/<short-description>
```

```
feat/undo-command
fix/secret-scan
chore/repo-cleanup
```

Lowercase. Hyphens only. The type matches the commit type.

### Code

- `const` by default. `let` when the binding changes. No `var`.
- Named exports only. Tool config files are the exception.
- Throw `Error` objects: `throw new Error('message')`.
- Read project files through `fn-util-safe-file.ts`, which does not follow links out of the project.
- Plain ASCII text in code and output. No icons or emoji. Only the logo and the lines draw with block characters.
- Print through `src/ui/`, and take colors from `fn-util-terminal.ts`. A color never carries a meaning without a word.
- No unused variables. Delete them.
- Line length: 100 characters.
- Indent: 4 spaces.

### Comments

- Comment a constraint, an invariant, or a workaround. Do not restate the code.
- JSDoc on exported functions. One line is enough for a simple function.
- `// TODO(<name>): <what needs doing>`. Include an owner.
- Do not commit commented-out code.

### Change process

1. Update `main`.

    ```bash
    git checkout main
    git pull
    ```

2. Create the branch: `git checkout -b <type>/<short-description>`.
3. Make the change. File names and commits follow this section.
4. Run the commands in [Verification](#verification), then scan a real project and confirm the change.
5. Open a pull request against `main`. State what changed and why.
6. Merge after one approval.

## License

Apache License 2.0. See [LICENSE](LICENSE). The license does not cover the FlareNet name and logo.
