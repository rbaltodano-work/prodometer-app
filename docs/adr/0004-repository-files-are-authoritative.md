# 4. Repository documents stay authoritative on disk

Date: 2026-12-09 · Status: accepted

## Context

`AGENTS.md` and similar files are read by coding agents directly from the repository and
are versioned with the code. Prodometer needs to show them, edit them and route agent changes
to them through approval. Keeping an editable copy in the database would create two sources
that drift apart.

## Decision

The file on disk is the only editable copy. For each associated document Prodometer stores its
repository, its relative path, the hash it last saw and a history of snapshots. Editing in
Prodometer writes the file. Prodometer never regenerates a whole file from its own context and
never injects database context into it.

Every read compares the current hash with the last one seen. A difference that Prodometer did
not cause is recorded as an external change with a snapshot.

Every write, whether a human edit or an approved proposal, first compares the file's
current hash with the hash the edit was based on. On a mismatch nothing is written and the
user is shown both versions. Writes go to a temporary file in the same directory and are
renamed into place.

## Consequences

- No divergence between Prodometer and the repository.
- Git remains the system of record for these files; Prodometer's snapshots are a convenience.
- Prodometer can detect edits made outside it but cannot prevent them or require approval for
  them. The security model says so.
- Database-backed context (persistent, working, historical records) is separate and reaches
  agents through MCP, not through the file.
