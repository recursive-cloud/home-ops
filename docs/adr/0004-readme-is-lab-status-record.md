# 0004. The README Records the Current State of the Lab

- Status: Accepted
- Date: 2026-12-11

## Context

The operator wants the repository README to reflect the current status of the lab at all times. Planning detail lives outside the repository: the roadmap is private, and TODO lists or plans in the README are a reference, not the source of truth.

## Decision

Every pull request that changes what is deployed, or how it is verified, updates the root README and the affected subproject README in the same pull request. A milestone-end sweep is used only when one milestone moves many things at once. The Plans section of the README stays a summary of direction, and detailed planning lives in Linear and Capacities.

## Consequences

Reviewers can check README accuracy as part of normal review, so most work needs no separate documentation pass. README updates add review surface to every change, so issue specs name them where they apply.
