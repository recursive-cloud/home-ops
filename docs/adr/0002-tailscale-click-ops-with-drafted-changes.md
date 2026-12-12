# 0002. Tailscale Is Click-Ops Managed With Drafted Changes

- Status: Accepted
- Date: 2026-12-11

## Context

Tailnet configuration is managed by hand in the Tailscale admin console; this predates this record. `management/tailscale/` holds documentation and `policy.hujson`, a mirror of the current policy file. OIDC authentication runs through pocket-id, and GitHub Actions joins the tailnet with `tag:github-actions-<project-name>`. A move of ACLs, DNS and tags into Pulumi was noted in the README, but it is not an immediate priority.

## Decision

The admin console stays the authoritative source for tailnet configuration. `policy.hujson` is the editable draft of the policy: changes are proposed as pull requests against it, and the operator applies approved changes in the console. Agents never script or click the console themselves. Migration to Pulumi is deferred and happens only when a later ADR records it.

## Options Considered

- Migrate Tailscale management to Pulumi now: lost because the value does not justify the effort at the current size of the tailnet.
- Let agents drive the console directly: lost because console changes bypass review and hold credentials.

## Consequences

Tailnet changes follow a pull request and then an operator step, so issues that need them carry hands-on steps. The console and the mirror can drift; when drift is noticed, the mirror is refreshed in the same pull request. When migration to Pulumi happens, a new ADR supersedes this one.
