# Security model

Prodometer may hold information about enterprise systems. This document states what Prodometer
protects, how, and where its protection ends.

## What Prodometer enforces

These hold for every request that goes through Prodometer's own interfaces: the desktop
application and the MCP endpoint.

| Protection | How |
|---|---|
| Workspace isolation | Separate database file and separate credential-store entries per workspace. An agent token belongs to exactly one workspace. |
| Project scoping | Each agent credential lists the projects it may reach. Out-of-scope projects are reported as "not found or not accessible", so an agent cannot enumerate them. |
| Read-only credentials | A credential marked read-only is refused for every operation that changes state. |
| Human-only completion | Only the human can mark a task Done. Enforced in the domain rules and by a database constraint. |
| Human-only approval | Agent changes to persistent context and to repository documents are stored as proposals and applied only when the human approves. |
| No silent overwrite | A proposal carries the hash of its target. If the target changed, approval produces a conflict instead of writing. |
| Confined file access | Prodometer reads and writes only files the user has associated, inside repositories the user has added. Paths are canonicalized and checked against the repository root on every access; symbolic links that leave the root are refused. |
| Credentials | Prodometer holds no GitHub token: pull requests are read with the GitHub CLI, which keeps its own credential in the OS credential store. Agent tokens are shown once and stored only as hashes. No secret is written to the database, a log or a configuration file. |
| Local MCP only | The endpoint binds to 127.0.0.1, validates the `Origin` header and requires a bearer token. |
| Narrow MCP surface | No tool runs SQL, runs a shell command, accepts an arbitrary file path or returns a secret. |
| Restricted webview | The UI can call Prodometer's own commands only. No filesystem or shell plugin is exposed to it, and a strict content security policy applies. |
| Read-only Git and GitHub | Prodometer never stages, commits, fetches, pushes or merges. Only `gh pr view` runs, and only after the person turns it on. |
| No program started through a repository | Diffs run only Git's built-in diff (no external diff tool or text converter). Reading the working tree switches off every filter driver the repository's config names, and reading history never checks signatures, so a repository's config cannot make a read start another program. |
| Audit trail | Every agent mutation is recorded in the activity log with its session. Activity events cannot be edited. |
| No outbound data | No telemetry. No project content is sent to any model provider. The only network calls are to an integration the user configured. |

## What Prodometer cannot enforce

**A coding agent normally runs as you, with your operating-system permissions.** Prodometer's
rules apply to what goes through Prodometer. They do not sandbox the agent. Specifically:

- An agent with filesystem access can edit `AGENTS.md` or any other file directly. Prodometer
  will detect the change the next time it checks the file and will record it as an external
  modification, but it cannot prevent it and cannot require approval for it.
- An agent with filesystem access can read or modify Prodometer's database files.
- An agent can read other processes' environment variables on some systems, including the
  variable that holds its own or another agent's Prodometer token.
- On Windows, any process running as you can read your entries in Credential Manager. On
  macOS the Keychain may prompt, depending on how the entry was created.
- Prodometer cannot verify that an agent did what it reported. A progress note, a "completed"
  status or a linked commit is a claim. This is why completion needs human review.
- Scope-overlap warnings compare declared intentions. They do not observe edits and do not
  prevent conflicts.

If you need hard isolation between an agent and Prodometer's data, run the agent under a
different OS account or in a container. That is outside Prodometer.

## Data at rest

Database files are not encrypted by Prodometer. Protect them with full-disk encryption
(BitLocker, FileVault). They are stored in the local application data folder, which Windows
does not roam between machines, and Prodometer does not sync them anywhere.

## Untrusted content

Text that arrives from outside is data, not instruction: repository files, commit messages,
pull-request titles, GitHub responses and, later, email. Prodometer stores and displays it and
labels where it came from. When Prodometer passes such text to an agent through MCP it is
marked with its source so the agent's operator can treat it accordingly. Prodometer cannot
stop an agent from acting on instructions embedded in content it reads.

## Token handling

- Agent tokens are random, at least 256 bits, and prefixed so they can be recognized by
  secret scanners.
- Put the token in an environment variable and reference it from the agent's MCP
  configuration. Do not commit it.
- Revoking a credential ends its sessions and refuses further calls immediately.

## Before any remote or hosted feature

Sync, remote access or a hosted backend would change this model. Authentication,
authorization, transport and at-rest encryption, organizational policy and data isolation
must be designed and reviewed before any such feature is added. None exists today.
