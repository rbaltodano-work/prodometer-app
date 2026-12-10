# 3. The desktop application hosts the MCP endpoint

Date: 2026-12-09 · Status: accepted

## Context

Several agents connect at once and must all see the same state. MCP defines two transports:
stdio, where each client starts its own server process, and Streamable HTTP. The current
revision of the specification (2026-07-28) removed protocol-level sessions and the
`initialize` handshake from HTTP; every request stands alone. It requires `Origin`
validation and recommends binding to localhost and authenticating. OAuth is optional.

## Decision

The running desktop application hosts a single Streamable HTTP endpoint on `127.0.0.1`.
Agents authenticate with a bearer token issued in Prodometer's settings. The token identifies
a credential, which fixes the workspace, the reachable projects and whether writes are
allowed.

Because the protocol has no sessions, an agent's identity across calls is carried by a
`session_id` that `register_agent_session` returns and the agent sends back. The core
verifies on every call that the session was created under the calling credential.

## Alternatives

- **A stdio server per agent, sharing the database.** Works while the application is
  closed, and SQLite would keep the data consistent. Rejected because several processes
  would each enforce the rules, the UI would need to poll for changes, and each process
  would need its own access to credentials.
- **A stdio bridge that forwards to the HTTP endpoint.** Compatible with this decision and
  cheap to add. Deferred until a client needs it.

## Consequences

- One process owns all writes; the UI updates the moment an agent acts.
- Agents can reach Prodometer only while it is running. Closing the window keeps it running
  in the system tray by default.
- A static bearer token is not addressed by the MCP authorization specification, which
  covers OAuth. It is a common arrangement for local servers and is documented in the
  security model.
- Prodometer depends on the official SDK to stay compatible with clients on older revisions.
