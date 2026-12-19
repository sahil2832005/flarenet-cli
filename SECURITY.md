# Security

## Report a problem

Use "Report a vulnerability" on the Security tab of this repository. Do not open a public issue. Say which version you use, and how to repeat the problem.

## What the CLI treats as hostile

- Every file of the scanned project, including its name, `package.json`, `.git/config` and links.
- Every answer and every edit of Claude Code, because text in a project can try to mislead it.

The CLI trusts your computer, your `PATH`, your own git and Claude Code settings, and the packages in `package-lock.json`.

## Protections and their tests

| Attack                                                            | Protection                                                                                             | Test                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------ |
| A program in the project is started instead of git or Claude Code | Programs are started by full path, never from the project, `.` or `node_modules/.bin`                  | `fn-util-program.test.ts`      |
| `.git/config` names a command that git runs                       | Those settings are turned off, and `git status` is skipped when the project has filters                | `fn-util-git.test.ts`          |
| Text in the project misleads Claude Code                          | No tool runs commands, files outside the project are refused, and files that can run code are put back | `fn-agent-fix.test.ts`         |
| Secrets are sent to Anthropic                                     | Claude Code cannot read files that usually hold secrets                                                | `fn-agent-claude-code.test.ts` |
| The project changes which account is shown                        | The login is read outside the project, without its settings                                            | `fn-agent-claude-code.test.ts` |
| An old Claude Code with known holes is used                       | Versions before 2.1.251 are refused                                                                    | `fn-agent-claude-code.test.ts` |
| A new package or install script is hidden in a fix                | The CLI names each one before you install                                                              | `fn-agent-fix.test.ts`         |
| A link leads out of the project                                   | Links are never written to, copied or restored                                                         | `fn-util-write.test.ts`        |
| A changed undo record deletes files elsewhere                     | Paths outside the project are refused                                                                  | `fn-util-undo.test.ts`         |
| Control characters rewrite the terminal                           | They are removed from all text of the project and of Claude Code                                       | `fn-scanner-hostile.test.ts`   |
| A crafted file stops the scan or makes it very slow               | Values of the wrong type are left out, and slow text patterns are removed                              | `fn-scanner-hostile.test.ts`   |

## Known limits

- Claude Code can still write wrong or harmful code into your source files. Read the changes with `git diff`, and use `flarenet undo` to put them back.
- Secrets in files with other names, such as `docker-compose.yml` or a JSON key file, can be sent to Anthropic.
- The CLI does not install, build or start the project. Doing that yourself runs the code of the project and of its packages.
