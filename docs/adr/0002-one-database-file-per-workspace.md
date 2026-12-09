# 2. One database file per workspace

Date: 2026-12-09 · Status: accepted

## Context

A user keeps work and personal projects in the same application. Work data must not leak
into a personal workspace, be reachable with a personal credential, or travel with it.
Filtering rows by a workspace column would make isolation depend on every query being right.

## Decision

Each workspace is its own SQLite file. A small registry database lists the workspaces and
holds nothing else. Files live in the operating system's *local* application data folder
(`%LOCALAPPDATA%` on Windows, `~/Library/Application Support` on macOS).

Credentials are stored in the OS credential store under a name that includes the workspace
id. An agent token encodes its workspace and is valid only there.

## Consequences

- Isolation is structural: a query cannot return another workspace's rows.
- A workspace can be backed up, moved, archived or deleted as one file.
- Cross-workspace views, such as one board over everything, are not possible without
  opening several files. This is intended.
- The local folder is used instead of the roaming one so a Windows roaming profile does not
  copy company data to other machines.
- Migrations run per file, when a workspace is opened.
