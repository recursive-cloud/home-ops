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

This baseline comes from a read-only survey of the controller (UCG Max at 192.168.1.1), recorded 2026-12-17 against site `default` (integration site id `88f7af54-98f8-306a-a1c7-c9349722b1f6`). The survey regenerates on every `mise run //management/unifi:preview` as the `controllerSurvey` stack output. The `netboxNetworks` stack output carries the Netbox IPAM read (ADR 0007).

### Network version

UniFi Network 11.1.61. Zone-based firewalling is enabled: six zones are present (Dmz, Gateway, Vpn, External, Internal, Hotspot).

### Zones

| Zone | Member networks |
| --- | --- |
| Dmz | (none) |
| Gateway | (none) |
| Vpn | (none) |
| External | 2 WAN networks (member ids do not resolve through the integration network list) |
| Internal | CCTV, STORAGE, MGMT, INFRA, IOT-INTERNET, WORK, IOT-LOCAL, Default, HOME |
| Hotspot | GUEST |

### Networks

| Network | VLAN | Subnet | DHCP server | IPv6 |
| --- | --- | --- | --- | --- |
| Default | — | 192.168.1.1/24 | enabled | none |
| MGMT | 10 | 192.168.10.1/24 | enabled | pd, fd00:0:0:10::/64, PD ::2–::7d1 |
| HOME | 20 | 192.168.20.1/24 | enabled | pd, fd00:0:0:20::/64, PD ::2–::7d1 |
| STORAGE | 50 | 192.168.50.1/24 | disabled | none |
| IOT-LOCAL | 110 | 192.168.110.1/24 | enabled | pd, fd00:0:0:110::/64, PD ::2–::7d1 |
| IOT-INTERNET | 100 | 192.168.100.1/24 | enabled | pd, fd00:0:0:100::/64, PD ::2–::7d1 |
| CCTV | 120 | 192.168.120.1/24 | enabled | none |
| WORK | 210 | 192.168.210.1/24 | enabled | pd, fd00:0:0:210::/64, PD ::2–::7d1 |
| INFRA | 40 | 192.168.40.1/24 | enabled | pd, fd00:0:0:40::/64, PD ::2–::7d1 |
| GUEST | 200 | 192.168.200.1/26 | enabled | none |
| Internet 1 | — | — | — | — |
| Internet 2 | — | — | — | — |

### Port profiles

| Profile | Native network | Tagged networks | Op mode | PoE | Isolation | 802.1X |
| --- | --- | --- | --- | --- | --- | --- |
| uplink-downlink | Default | — | switch | auto | false | force_authorized |
| mgmt-only | MGMT | — | switch | auto | false | force_authorized |
| home-only | HOME | — | switch | auto | false | force_authorized |
| iot-device-local | IOT-LOCAL | — | switch | auto | false | force_authorized |
| workstation | HOME | — | switch | off | false | force_authorized |
| Server | MGMT | — | switch | auto | false | force_authorized |
| control-plane-node | INFRA | — | switch | auto | false | force_authorized |
| iot-device-internet | IOT-INTERNET | — | switch | auto | false | force_authorized |
| camera | CCTV | — | switch | auto | false | force_authorized |
| desk-dock | WORK | — | switch | auto | false | force_authorized |
| mgmt-bridge | MGMT | — | switch | auto | false | force_authorized |
| worker-node | INFRA | — | switch | auto | false | force_authorized |

### DNS records

| Type | Domain | Value | TTL |
| --- | --- | --- | --- |
| A_RECORD | unifi.local | 192.168.1.1 | 0 |
| A_RECORD | portainer.gunzy.xyz | 192.168.10.64 | 0 |
| A_RECORD | traefik-museum.home.gunzy.xyz | 192.168.20.225 | 300 |
| A_RECORD | traefik-museum.mgmt.gunzy.xyz | 192.168.10.65 | 300 |
| CNAME_RECORD | plex.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | reaparr.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | netbox.gunzy.xyz | traefik-museum.mgmt.gunzy.xyz | 0 |
| CNAME_RECORD | auth.mgmt.gunzy.xyz | traefik-museum.mgmt.gunzy.xyz | 0 |
| CNAME_RECORD | auth.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | hass-code.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | hass-code-auth.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | hass.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | matterbridge.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | matterbridge-auth.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | seafile.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | truenas.gunzy.xyz | museum.mgmt.gunzy.xyz | 0 |
| CNAME_RECORD | status.mgmt.gunzy.xyz | traefik-museum.mgmt.gunzy.xyz | 0 |
| CNAME_RECORD | scrypted.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | frigate.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | jet.gunzy.xyz | jet.mgmt.gunzy.xyz | 0 |
| CNAME_RECORD | beszel.gunzy.xyz | traefik-museum.mgmt.gunzy.xyz | 0 |
| CNAME_RECORD | grocy.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | grocy-auth.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | grocy-api.gunzy.xyz | traefik-museum.home.gunzy.xyz | 0 |
| CNAME_RECORD | netbox-mcp.gunzy.xyz | traefik-museum.mgmt.gunzy.xyz | 0 |
