# 5. GitHub authentication

Date: 2026-12-09 · Status: accepted, with one question open

## Context

Houston reads repository metadata, pull requests, reviews and CI status. It must use the
least permission that works, support private repositories, and store nothing in plain text.

GitHub's fine-grained personal access tokens can be limited to chosen repositories and to
read-only permissions. They cannot call the Notifications API, and they cannot call the
Checks API. A device-flow sign-in would need a registered OAuth or GitHub App that Houston
does not have.

## Decision

The first supported method is a **fine-grained personal access token** with read-only
repository permissions (metadata, contents, pull requests, issues, commit statuses,
Actions), stored in the OS credential store under the workspace.

Because of the token's limits:

- CI status is taken from commit statuses and Actions workflow runs. Check runs created by
  third-party apps will not appear.
- Houston's "notifications" are derived from pull-request data it can read, such as a
  review being requested, not from the user's GitHub notification inbox.

The API base URL is configurable so GitHub Enterprise Server can be used.

A second, optional method reads a token from an installed GitHub CLI session at the moment
of each refresh and stores nothing. It sees check runs but carries whatever scopes the CLI
session has, which is usually broader than Houston needs. It is off unless the user turns
it on.

## Open

Whether the primary deployment is github.com or GitHub Enterprise Server has not been
confirmed. An organization may also require administrator approval before a fine-grained
token can reach its repositories.

## Consequences

- Least privilege by default, at the cost of incomplete CI information.
- No dependency on a Houston-owned OAuth application.
- Device-flow sign-in can be added later if the project registers a GitHub App.
