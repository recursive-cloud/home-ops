# 0001. Record Architecture Decisions

- Status: Accepted
- Date: 2026-12-11

## Context

The repository manages homelab infrastructure that outlives any one session or agent. Decisions about structure and conventions were previously held in AGENTS.md files, chat sessions and agent memory, so a future contributor could not tell a decision from a habit.

## Decision

We will keep Architecture Decision Records in `docs/adr/`, numbered sequentially in this format. Each record is short, states one decision, and is amended in place rather than rewritten. A decision that reverses an old one is recorded as a new ADR that supersedes it, so the old record stays readable.

## Consequences

Decisions become reviewable in pull requests and citable from issues and AGENTS.md. The onboarding decisions in ADR 0002 through ADR 0005 are recorded retroactively; their Context sections note that they predate this file.
