# MCP tool reference

**Status: design contract. The MCP server is not implemented yet.** Names and fields may
change while it is built; this file will be updated to match the code.

## Connecting

Prodometer serves MCP over Streamable HTTP at `http://127.0.0.1:<port>/mcp` while the desktop
application is running. The port is shown in Settings.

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
      "url": "http://127.0.0.1:<port>/mcp",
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
- Errors carry a `code` (`forbidden`, `invalid_state`, `invalid_input`, `not_found`,
  `conflict`) and a plain-language `message`.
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
| `get_task` | Description, acceptance criteria, checklist, dependencies, links, comments | No |
| `create_task` | Create a task in Backlog or To Do | Yes |
| `claim_task` | Take an unassigned task. Atomic: at most one session succeeds. Moves it to In Progress | Yes |
| `release_task` | Give up a task you hold | Yes |
| `update_task_status` | In Progress ↔ In Review for a task you hold. **Never Done** | Yes |
| `report_task_progress` | Add a progress note to a task you hold | Yes |
| `report_blocker` | Mark a task you hold as blocked, with a reason. Raises an Inbox item | Yes |
| `clear_blocker` | Remove the blocked flag from a task you hold | Yes |
| `submit_task_for_review` | Move a task you hold to In Review with a summary. Raises an Inbox item | Yes |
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
| `get_context_document` | Contents of an associated document, with its current hash | No |
| `propose_context_change` | Propose a change to persistent context or an associated document. **Not applied until approved** | Yes (creates a proposal) |
| `get_context_proposal_status` | `pending`, `approved`, `rejected`, `conflicted` or `withdrawn`, with the reviewer's note | No |

`propose_context_change` requires the `base_hash` you read. If the target has changed since,
the proposal is marked `conflicted` at approval time and nothing is overwritten.

## Activity

| Tool | Purpose | Changes state |
|---|---|---|
| `get_project_activity` | Recent events for a project, paged | No |
| `record_project_event` | Record a notable event (a decision, a milestone reached). Stored as agent-reported | Yes |

## Not available through MCP

By design there is no tool to: mark a task Done, approve or reject a proposal, edit
persistent context directly, write to a file, run a command, run SQL, read a credential,
create or change agent credentials, or reach another workspace.
