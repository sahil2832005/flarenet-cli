# Changelog

All notable changes to FlareNet CLI are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [semantic versioning](https://semver.org/spec/v2.0.0.html).
During beta, the `0.x` line may introduce breaking changes between pre-releases.

## [0.1.0-beta.1] - Unreleased

First public beta. Standalone CLI that prepares a Node.js backend for FlareNet.

### Added

- `flarenet scan` checks a project against the FlareNet standard and changes nothing.
- `flarenet normalize` fixes the issues with the user's own Claude Code, asks the
  open questions, and writes `flarenet.json`.
- `flarenet undo` puts back the files that the last `normalize` run changed.
- `flarenet connect` checks that Claude Code is installed and signed in.
- `flarenet setup` adds the FlareNet rules to `CLAUDE.md`.
- Start screen with a menu when `flarenet` runs without a command.
- Managed services with fixed URL variables: PostgreSQL (`DATABASE_URL`),
  MongoDB (`MONGODB_URL`), and Redis (`REDIS_URL`).

### Security

- Claude Code runs with a limited tool set and cannot run commands, install
  packages, or leave the project folder.
- Secret files are hidden from Claude Code by name and content (best-effort).
- `flarenet.json`, lockfiles, and CI, Git hook, and editor settings are restored
  if the agent touches them.
- Risky additions in the agent's edits are reported, and block a non-interactive
  run unless `--allow-risky-edits` is passed.

[0.1.0-beta.1]: https://github.com/sahil2832005/flarenet-cli/releases
