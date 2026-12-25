# Security Policy

FlareNet CLI runs on a developer's machine, reads a project's source code, and
starts the user's own Claude Code to change that code. We take reports about this
tool seriously.

## Supported versions

The CLI is in beta. Only the latest published version receives security fixes.

| Version               | Supported |
| --------------------- | --------- |
| Latest `0.1.0-beta.x` | Yes       |
| Older pre-releases    | No        |

## Reporting a vulnerability

Please report security issues privately. Do not open a public issue, pull
request, or discussion for a vulnerability.

Use either channel:

- **GitHub:** open a private report under the repository's **Security** tab,
  "Report a vulnerability" (Private Vulnerability Reporting).
- **Email:** <security@flarenet.in>.

Include what you need to show the problem: affected version, steps to reproduce,
and the impact. A proof of concept helps. Do not include real secrets or other
people's data in the report.

## What to expect

- We aim to acknowledge a report within 5 working days.
- We will confirm the issue, keep you updated, and credit you when a fix ships,
  unless you prefer to stay anonymous.
- Please give us reasonable time to release a fix before any public disclosure.

## Scope

In scope:

- The CLI's own code in this repository (the `flarenet-cli` npm package).
- How the CLI invokes Claude Code, handles files, and hides secret files.

Out of scope:

- Claude Code itself, and the Anthropic platform. Report those to Anthropic.
- Vulnerabilities in a user's own project that the CLI only reports on.
- Findings that require a modified build of the CLI or a compromised machine.
