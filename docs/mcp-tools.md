# MCP tool reference

**Status: built** (2026-12-10), in `crates/prodometer-app/src/mcp.rs`, served by the desktop
app and by `prodometer-dev-server`. Tested with its own tests and `curl`; not yet with Claude
Code itself.

## Connecting

Prodometer serves MCP over Streamable HTTP at `http://127.0.0.1:7319/mcp` while the desktop
application is running (`PRODOMETER_MCP_PORT` changes the port). Settings → Agent access
shows the address and the configuration to paste. Every POST is answered with JSON; there is
no server stream, so GET and DELETE are refused. `initialize` is answered for clients that
send it (revisions 2024-11-05 to 2026-07-28), and is not required.

1. In Prodometer, open Settings and create an agent credential. Choose the projects it may
   access and whether it is read-only. Copy the token; it is shown once.
2. Put the token in an environment variable, for example `PRODOMETER_TOKEN`.
3. Point your agent at the endpoint.

Claude Code, in the project's `.mcp.json`:

```json
{
  "mcpServers": {
    "prodometer": {
      "type": "http",
      "url": "http://127.0.0.1:7319/mcp",
      "headers": { "Authorization": "Bearer ${PRODOMETER_TOKEN}" }
    }
  }
}
```

Any other client that supports Streamable HTTP with a static `Authorization` header works
the same way. A stdio bridge for clients without HTTP support is not built.

## Conventions

- Every tool that acts for a session takes `session_id`, returned by
  `register_agent_session`. Prodometer checks that the session belongs to the calling credential.
- Errors are tool results with `isError: true` and `structuredContent.error` holding a
  `code` (`forbidden`, `invalid_state`, `invalid_input`, `not_found`, `conflict`) and a
  plain-language `message`. A missing or revoked token is an HTTP 401.
- Results are in `structuredContent` (a list is under `result`) and as JSON text. Field
  names are camelCase, as the interface has them; ids such as `session_id` and
  `proposal_id` that you send back are snake_case.
- `task_id` may be the task's id or its identifier, such as `ATLAS-12`.
- A project outside the credential's scope is reported as `not_found`.
- Timestamps are ISO 8601 UTC. Task ids are shown as `KEY-12`.
- Text that originated outside Prodometer (file contents, commit messages) is returned in a
  field named `untrusted_content` with its `source`.

## Projects

| Tool | Purpose | Changes state |
|---|---|---|
| `list_projects` | Projects this credential can access | No |
| `get_project` | Status, purpose, milestones, repositories | No |
| `get_project_context` | Persistent and working context, plus the list of associated documents | No |
| `list_project_repositories` | Repositories and their local paths | No |

## Tasks

| Tool | Purpose | Changes state |
|---|---|---|
| `list_tasks` | Filter by project, status, priority, assignee, repository; `available_only` lists claimable tasks | No |
| `get_task` | Description, acceptance criteria, checklist, dependencies, links, comments. A comment with an `anchor` is about lines of a linked commit (commit, path, side, lines) | No |
| `create_task` | Create a task in Backlog or To Do | Yes |
| `claim_task` | Take an unassigned task. Atomic: at most one session succeeds. Moves it to In Progress | Yes |
| `release_task` | Give up a task you hold | Yes |
| `update_task_status` | In Progress ↔ In Review for a task you hold. **Never Done** | Yes |
| `report_task_progress` | Add a progress note to a task you hold | Yes |
| `report_blocker` | Mark a task you hold as blocked, with a reason. Raises an Inbox item | Yes |
| `clear_blocker` | Remove the blocked flag from a task you hold | Yes |
| `submit_task_for_review` | Move a task you hold to In Review with a summary, and optionally `look_closely`: up to 50 `{ path, note }` the reviewer should look at closely. Raises an Inbox item | Yes |
| `link_commit` | Attach a commit SHA to a task you hold | Yes |
| `link_pull_request` | Attach a pull-request URL to a task you hold | Yes |

A task becomes Done only when the human approves it in Prodometer. There is no tool for it.

## Agent sessions

| Tool | Purpose | Changes state |
|---|---|---|
| `register_agent_session` | Start a session: agent name, client, project, repository, working directory. Returns `session_id` | Yes |
| `update_agent_session` | Report status (`idle`, `working`, `blocked`, `awaiting_review`, `completed`) and a note. Also serves as a heartbeat | Yes |
| `declare_work_scope` | State the paths you intend to change. Returns any overlap with other sessions as a warning | Yes |
| `list_active_agent_sessions` | Other sessions in the project and their declared scopes | No |
| `end_agent_session` | End the session. Does not release claimed tasks unless asked | Yes |

A session with no call for the configured period (15 minutes by default) is shown to the
human as stale. Any call from the session refreshes it.

## Context

| Tool | Purpose | Changes state |
|---|---|---|
| `get_persistent_context` | Architecture, conventions, requirements | No |
| `get_working_context` | Current objectives, known bugs, coordination notes | No |
| `update_working_context` | Create or update a working-context record. Applied immediately and logged | Yes |
| `list_context_documents` | Associated repository documents such as AGENTS.md | No |
| `get_context_document` | Contents of an associated document (as `untrusted_content`, with its `source`), with its current hash | No |
| `propose_context_change` | Propose a change to persistent context or an associated document. **Not applied until approved** | Yes (creates a proposal) |
| `get_context_proposal_status` | `pending`, `approved`, `rejected`, `conflicted` or `withdrawn`, with the reviewer's note | No |

`propose_context_change` names exactly one target: `record_id` (with `base_hash`, the
record's `contentHash`), `document_id` (with `base_hash`, the document's `hash`) or
`new_record_title`. If the target has changed since, the proposal shows as `conflicted` and
the human must approve a merged text; nothing is overwritten.

`update_working_context` creates a record without `record_id`, or updates one with
`record_id` and the `version` you read.

## Activity

| Tool | Purpose | Changes state |
|---|---|---|
| `get_project_activity` | Recent events for a project, paged | No |
| `record_project_event` | Record a notable event (a decision, a milestone reached). Stored as agent-reported | Yes |

## Not available through MCP

By design there is no tool to: mark a task Done, approve or reject a proposal, edit
persistent context directly, write to a file, run a command, run SQL, read a credential,
create or change agent credentials, or reach another workspace.
