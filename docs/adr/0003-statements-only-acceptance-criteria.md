# 0003. Acceptance Criteria Are Statements Without a Test Harness

- Status: Accepted
- Date: 2026-12-11

## Context

This repository is infrastructure as code: Pulumi TypeScript, Ansible and Docker Compose declarations. Verification is `mise run //management/<project>:preview` for Pulumi stacks, `ansible-lint` for Ansible, and eslint for TypeScript. There are no test suites and no BDD tooling, and most work cannot be verified by runtime tests because the targets are live services on the homelab. This predates this record.

## Decision

Issue acceptance criteria are plain checkable statements. A scenario is written in Gherkin only where behaviour is observable end to end, and no such case exists today. No test harness is added with this decision; one becomes a Chore issue if the repository gains runtime code, such as the webfinger service, where executable tests pay for themselves.

## Consequences

Managers verify work with preview and lint output plus manual checks named in the issue. The `bdd` label in Linear stays reserved for issues whose acceptance is Gherkin. When a harness is added, this record is amended or superseded.
