# 0007. Netbox Is the Runtime Source of Truth for Network Values

- Status: Accepted
- Date: 2026-12-16

## Context

The lab documents networks and IPAM in a self-hosted Netbox. Adopting UniFi networks into Pulumi needs subnet, VLAN ID and IPv6 prefix values. Duplicating those values into Pulumi config invites drift.

## Decision

The `management/unifi` program reads network values (subnets, VLAN IDs, IPv6 prefixes) from Netbox at preview and up time through the Netbox REST API, authenticated with a read-only token. The values arrive via the Pulumi ESC environment `homelab/unifi` as `NETBOX_URL` and `NETBOX_TOKEN`. Network values are not copied into Pulumi stack config.

## Options Considered

- Copy network values into Pulumi stack config: lost because two copies drift when the network changes.
- Snapshot Netbox values into Pulumi config at adoption time: lost because previews would stop catching drift between Netbox and the controller.

## Consequences

UniFi previews and deploys fail when Netbox is unreachable; that dependency is accepted. Netbox must stay authoritative and updated when the network changes. The read-only Netbox token grants only read access to IPAM data.
