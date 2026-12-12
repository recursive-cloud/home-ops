# 0005. home-ops Holds Deployment Declarations Only

- Status: Accepted
- Date: 2026-12-11

## Context

home-ops is the primary repository of the homelab initiative: Pulumi, Ansible and Compose declarations for what is deployed. Supporting programs, such as custom iPXE builds and applications, are developed separately so this repository stays focused on deployment.

## Decision

This repository holds infrastructure as code and the documentation of what is deployed. A supporting program gets its own repository under recursive-cloud and attaches to the same Linear initiative as a new project. The repository consumes such programs by digest or reference, and it never contains application source.

## Options Considered

- Keep all code in one repository: lost because deployment declarations and program source change at different speeds and would crowd each other in review.

## Consequences

The repository stays small and reviewable. New repositories bring onboarding overhead: each one joins the initiative through this workflow and carries its own AGENTS.md and CI.
