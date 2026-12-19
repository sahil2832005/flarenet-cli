# Security

## Report a problem

Use "Report a vulnerability" on the Security tab of this repository. Do not open a public issue. Say which version you use, and how to repeat the problem.

## What the CLI treats as hostile

- Every file of the scanned project, including its name, `package.json`, `.git/config` and links.
- Every answer and every edit of Claude Code, because text in a project can try to mislead it.

The CLI trusts your computer, your `PATH`, your own git and Claude Code settings, and the packages in `package-lock.json`.

## Protections and their tests

| Attack                                                                          | Protection                                                                                                                               | Test                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| A program in the project is started instead of git or Claude Code               | Programs are started by full path, never from the project, `.` or `node_modules/.bin`                                                    | `fn-util-program.test.ts`      |
| `.git/config` names a command that git runs                                     | Those settings are turned off, git cannot fetch anything, and `git status` is skipped when the project has filters or Git LFS extensions | `fn-util-git.test.ts`          |
| Text in the project misleads Claude Code                                        | No tool runs commands, files outside the project are refused, and files that can run code are put back                                   | `fn-agent-fix.test.ts`         |
| Claude Code changes a folder that git ignores, such as `node_modules` or `dist` | Claude Code cannot edit these folders                                                                                                    | `fn-agent-claude-code.test.ts` |
| Secrets are sent to Anthropic                                                   | Claude Code cannot read files that usually hold secrets, and the run stops when there are too many to deny each one                      | `fn-agent-claude-code.test.ts` |
| The project changes which account is shown                                      | The login is read outside the project, without its settings                                                                              | `fn-agent-claude-code.test.ts` |
| An old Claude Code with known holes is used                                     | Versions before 2.1.251 are refused                                                                                                      | `fn-agent-claude-code.test.ts` |
| A new package, another source of a package, or an install script is hidden      | The CLI names each one before you install                                                                                                | `fn-agent-fix.test.ts`         |
| A link leads to a private file, a device or a network share                     | The scanner reads no links and nothing behind one, also when `.git/index` lists it, and links are never written to                       | `fn-util-safe-file.test.ts`    |
| A changed undo record, or a folder that became a link, leads out of the project | Paths outside the project or behind a link are refused                                                                                   | `fn-util-undo.test.ts`         |
| Control or invisible characters change what the terminal shows                  | They are removed from all text of the project and of Claude Code                                                                         | `fn-scanner-hostile.test.ts`   |
| A crafted file stops the scan or makes it very slow                             | Values of the wrong type are left out, and size, depth, steps and slow text patterns are limited                                         | `fn-scanner-hostile.test.ts`   |

## Known limits

- Claude Code can still write wrong or harmful code into your source files. Read the changes with `git diff`, and use `flarenet undo` to put them back.
- Only the rules of Claude Code protect `node_modules`, `.git`, `dist` and similar folders. The CLI does not compare them after a run.
- Secrets in files with other names, such as `docker-compose.yml`, can be sent to Anthropic.
- Git opens the paths that `.git/config` names. Do not run any git command, or this CLI, in a `.git` folder that you got from someone else. A fresh `git clone` is safe from this.
- `npx` in a project uses the `.npmrc` of that project, which can name another registry. Install the CLI with `npm install -g` and start it as `flarenet`.
- The CLI does not install, build or start the project. Doing that yourself runs the code of the project and of its packages.
