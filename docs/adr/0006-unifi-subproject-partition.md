# 0006. UniFi Management Lives in Its Own Subproject

- Status: Accepted
- Date: 2026-12-16

## Context

The UniFi controller (UCG Max at 192.168.1.1) is today touched from `management/portainer`. That subproject creates UniFi DNS records through a locally bridged Pulumi SDK. UniFi zones, networks and port profiles are next to be adopted into IaC and need a home. The new subproject mirrors `management/portainer`'s Pulumi TypeScript setup.

## Decision

`management/unifi` owns UniFi zones, networks and port profiles. `management/portainer` keeps UniFi DNS records. Both subprojects use the `@pulumiverse/unifi` npm package, a bridge of `filipowm/terraform-provider-unifi`, rather than locally bridged SDKs.

## Options Considered

- Keep all UniFi resources in `management/portainer`: lost because network configuration would live in the Docker stack subproject and blur its ownership.
- Give `management/unifi` a locally bridged SDK: lost because the existing npm bridge covers the provider and a local bridge adds maintenance for no gain.
- Move UniFi DNS records into `management/unifi` now: lost because it widens the change, so portainer keeps them.

## Consequences

A second Pulumi stack and CI pair (`unifi-preview` / `unifi-deploy`) exists. Controller access is shared config, but each subproject manages disjoint resource kinds. Controller access uses the API key over HTTPS with TLS verification disabled, because the UCG Max serves a self-signed certificate (`allowInsecure: true` on the provider and the survey's HTTPS client). Portainer switching its import from the local bridge to the npm package is a separate change that must show zero resource replacements in preview.
