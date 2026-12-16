# UniFi Management

This project contains Pulumi code and documentation for managing UniFi zones, networks and port profiles on the controller (UCG Max at 192.168.1.1). UniFi DNS records stay in [management/portainer](../portainer/README.md) per [ADR 0006](../../docs/adr/0006-unifi-subproject-partition.md).

## Usage

This project manages UniFi resources through infrastructure-as-code using Pulumi. Here's how to get started:

- `mise run //management/unifi:select`: Select the Pulumi stack
- `mise run //management/unifi:preview`: Preview Pulumi changes
- `mise run //management/unifi:up`: Update Pulumi stack
- `mise run //management/unifi:lint`: Lint Pulumi TypeScript code
- `mise run //management/unifi:shell`: Open a sub-shell in the Pulumi project
- `mise run //management/unifi:exec <command>`: Execute an arbitrary command in the project context

## Configuration

The Pulumi ESC environment `homelab/unifi` supplies the credentials and endpoints used by this project:

- `UNIFI_API`: UniFi controller base URL (for example `https://192.168.1.1`, without an `/api` path)
- `UNIFI_API_KEY`: UniFi controller API key
- `NETBOX_URL`: NetBox base URL (for example `https://netbox.gunzy.xyz`)
- `NETBOX_TOKEN`: Read-only NetBox API token

The UniFi provider reads `UNIFI_API` and `UNIFI_API_KEY` from the environment, so no Pulumi config keys are required.

## Controller survey

Recorded from a read-only survey of the controller (UCG Max at 192.168.1.1).

### Network version

### Zones

### Networks

### Port profiles

### DNS records
