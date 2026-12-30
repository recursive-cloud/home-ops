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

The UniFi provider reads `UNIFI_API` and `UNIFI_API_KEY` from the environment, so no Pulumi config keys are required. The provider and the survey skip TLS certificate verification (self-signed controller certificate).

## Adopted networks

The seven networks MGMT, HOME, IOT-INTERNET, CCTV, INFRA, STORAGE and WORK are declared in `src/networks.ts` from a seven-entry config list driving a loop. REC-91's 2026-12-15 ruling keeps networks as data, not hand-written blocks.

VLAN IDs, IPv4 prefixes and IPv6 ULAs resolve from NetBox at preview/up time (ADR 0007). The program cross-checks them against the controller survey at preview for gateway-first subnet form, VLAN ID, IPv6 mode and ULA alias, and fails the preview on any mismatch. The repository holds no hand-copied subnet, VLAN or ULA value. DHCP ranges, DNS and router-advertisement lifetimes are live-controller parity values recorded from the imported state. The zone and policy declarations live in `src/zones.ts`; see [Zone-based firewalling](#zone-based-firewalling).

### Adoption method

Each network was adopted with `pulumi import` into state on 2026-12-17 with zero-diff parity: `pulumi preview` and `pulumi preview --refresh` show no changes. The imported resources are protected (`protect: true`); changing them later needs `pulumi state unprotect` first.

### Parity corrections

These values were recorded from the live controller at import as parity inputs. Do not copy them to new networks.

| Network | Recorded values |
| --- | --- |
| MGMT, HOME, INFRA | DHCP range `.192` to `.223` of the subnet; domain names `mgmt.gunzy.xyz`, `home.gunzy.xyz`, `services.gunzy.xyz`; `ipv6RaEnable: true`; `ipv6RaValidLifetime: 0` |
| IOT-INTERNET | DHCP range `.192` to `.223` of the subnet; `ipv6RaEnable: true`; `ipv6RaValidLifetime: 0` |
| WORK | DHCP range `.192` to `.223` of the subnet; domain name `work.gunzy.xyz`; `dhcpDns` `9.9.9.9`, `149.112.112.112`; `dhcpV6Dns` `2620:fe::fe`, `2620:fe::9`; `dhcpV6DnsAuto: false`; `dhcpV6Lease: 0`; `ipv6RaEnable: true`; `ipv6RaPreferredLifetime: 0`; `ipv6RaValidLifetime: 0` |
| CCTV | DHCP range `.192` to `.223` of the subnet; `dhcpV6DnsAuto: false`; `dhcpV6Lease: 0`; `ipv6RaPreferredLifetime: 0`; `ipv6RaValidLifetime: 0` |
| STORAGE | DHCP range `.6` to `.254`; `internetAccessEnabled: false`; `networkIsolationEnabled: true`; `dhcpV6DnsAuto: false`; `dhcpV6Lease: 0`; `ipv6RaEnable: true`; `ipv6RaPreferredLifetime: 0`; `ipv6RaValidLifetime: 0` |

STORAGE has no per-network `dhcpEnabled` field in the config list. The loop sets `dhcpEnabled` from the survey's `dhcpdEnabled` for every network, so STORAGE is declared with `dhcpEnabled: false`.

NetBox prefixes are network-first, such as `192.168.10.0/24`. The code derives the controller's gateway-first form `192.168.10.1/24` and fails the preview unless it matches the survey's `ipSubnet`.

The DHCP endpoints and DNS values in the parity table are absolute addresses copied from the live controller. Renumbering a VLAN in NetBox and the controller requires editing the matching `liveParity` entry in `src/networks.ts` in the same change. The NetBox/controller cross-checks still pass after a renumber; the preview is what exposes the stale range.

### NetBox versus controller mismatch

NetBox deleted the CCTV ULA `fd00:0:0:120::/64` on 2026-12-17 and re-created it on 2026-12-18 (01:21 UTC); the controller has never had IPv6 on CCTV. The declaration tolerates both NetBox states through `ipv6KnownMismatch` on CCTV, and the survey still fails if the controller gains IPv6 without a matching declaration change. The operator ruled on 2026-12-27 (REC-113) that CCTV stays IPv4-only and the ULA is deleted from NetBox and not restored.

### Naming and unmanaged objects

- The REC-91 issue table called MGMT "native"; NetBox has prefix `192.168.10.0/24` and the controller `ipSubnet` is `192.168.10.1/24`, both at VLAN 10. MGMT is adopted at VLAN 10.
- The controller network object on VLAN 100 is named IOT-INTERNET. The Pulumi resource slug is `iot`, so a later controller-object rename does not rename the resource. The VLAN 110 network (IOT-LOCAL) was retired from the controller by REC-94 on 2026-12-21.
- UniFi Network 11 auto-created six built-in SYSTEM_DEFINED zones, listed in the Controller survey's Zones table; this program does not manage them. REC-92 declares seven additional zones and their policies in [Zone-based firewalling](#zone-based-firewalling).
- The provider has no field for the controller's `ipv6_aliases`, so the NetBox ULA is resolved and asserted against the controller survey instead of declared. That assertion is the NetBox-to-controller ULA drift check.

### Retirement record

REC-94 retired the VLAN 110 network (IOT-LOCAL) from the controller on 2026-12-21: a temporary state import of the networkconf object, a preview showing exactly one deletion, and an apply that deleted it. The controller refused the delete twice (`api.err.ResourceReferredBy`) until the four custom-trunk excluded lists were cleared by a one-time `excludedNetworkIds`-only apply and the one private-PSK key mapped to the network was removed from the "ASIO Surveillance Van 4" WLAN. That key was unused: across all known clients only the Home Assistant macvlan (retired by REC-90) ever held an address on the retired subnet. The preview on the then-committed code — before the operator's 2026-12-21 CCTV amendment recorded under [Port profiles](#port-profiles) — was zero-diff, and the merged tree previews exactly one update: mgmt-bridge's excludedNetworkIds. The built-in Internal zone now holds only Default.

## Zone-based firewalling

Firewall zones and zone policies are declared in `src/zones.ts` from a zone matrix derived from the network definitions and a 17-entry policy matrix in `src/zoneMatrix.ts` that drives the declaration loops; the 2026-12-15 ruling keeps both as data, not hand-written blocks. Every listed policy allows its traffic and auto-allows return traffic; all other traffic between zones is denied. Each zone pair's custom allows are pinned before the pair's predefined catch-all policy with `unifi.firewall.ZonePolicyOrder`. UniFi keeps custom zones reachable to the internet through the External pair and to the Gateway zone's DNS and DHCP services by default; every other pair is default-deny in both directions.

### Zones

| Zone | Member network (controller name) | VLAN |
| --- | --- | --- |
| MGMT | MGMT | 10 |
| HOME | HOME | 20 |
| INFRA | INFRA | 40 |
| STORAGE | STORAGE | 50 |
| IOT | IOT-INTERNET | 100 |
| CCTV | CCTV | 120 |
| WORK | WORK | 210 |

### Ruled policies

| Source zone | Destination zone | Protocol | Port | Notes |
| --- | --- | --- | --- | --- |
| MGMT | HOME | all | any | |
| MGMT | INFRA | all | any | |
| MGMT | STORAGE | all | any | |
| MGMT | IOT | all | any | |
| MGMT | CCTV | all | any | |
| MGMT | WORK | all | any | |
| Vpn | MGMT | all | any | Permanent, Teleport fallback |
| HOME | CCTV | all | any | |
| HOME | IOT | all | any | |
| HOME | WORK | TCP | 8000 | |
| HOME | WORK | TCP | 24800 | |
| WORK | HOME | TCP | 24800 | |
| INFRA | WORK | TCP | 8000 | |
| INFRA | HOME | TCP | 8000 | |
| HOME | MGMT | TCP | 22 | Temporary, logged |
| HOME | MGMT | TCP | 443 | Temporary, logged |
| HOME | MGMT | TCP | 2222 | Temporary, logged |

The HOME to MGMT policies on TCP 22, TCP 443 and TCP 2222 are temporary and logged. TCP 2222 carries config-file uploads to the openssh-server on management-plane hosts, which listens on port 2222 at 192.168.10.64 (`management/truenas/docker-compose.tmpl.yaml`). They are removed when the second Tailscale subnet router lands in milestone 03, which tracks that work; they stay in this change.

### Deploy behaviour

Merging deploys the stack non-interactively through CI. In one apply the seven zones are created first, so inter-zone traffic follows default-deny and is progressively restored as the 17 policies create; expect up to a few minutes of partial deny. The controller UI at 192.168.1.1 (Gateway zone) and DNS at each network's gateway stay reachable throughout. Devices on the main LAN (Default) stay in the built-in Internal zone and are default-deny to the seven zones and vice versa. The built-in Vpn zone keeps access to MGMT on all ports as the Teleport fallback and stays default-deny toward the other six zones; MGMT to Vpn, Hotspot and Dmz stays default-deny.

The `controllerSurvey` stack output lists the zones and policies, so a post-deploy preview verifies the controller holds the ruled set; the guards in `src/zoneGuards.ts` fail the preview otherwise.

The preview fails when the controller holds a firewall policy outside the ruled matrix; the guard fails closed, so an off-matrix policy cannot persist silently. To recover, delete the policy in the controller UI or declare it in `policyMatrix` in `src/zoneMatrix.ts`.

## Port profiles

The ten declared profiles (the nine audited on 2026-12-15 plus `mgmt-only`, adopted by the operator's PR-258 review ruling on 2026-12-20) live in `src/portProfiles.ts` as a ten-entry table driving a loop; REC-93's 2026-12-15 ruling keeps them as data, not hand-written blocks. The preview cross-checks the table against the controller survey and fails closed on a missing or duplicate profile, a PoE, native-network, VLAN-management or forwarding-mode mismatch, an off-table profile, or a native or tagged network outside the trunk pool. Storm-control rates (100 packets per second on each profile) and the workstation egress limit (100 kbps) come from the survey so the imported state previews without drift.

| Profile | Native network | Tagged networks | PoE | Purpose |
| --- | --- | --- | --- | --- |
| camera | CCTV | block all | auto | CCTV camera access ports |
| control-plane | INFRA | block all | auto | Control-plane cluster nodes |
| desk-dock | WORK | HOME, STORAGE | auto | Work dock with HOME and STORAGE trunks |
| home-only | HOME | block all | auto | HOME-only access ports (TV) |
| iot-device | IOT-INTERNET | block all | auto | IOT internet-device access ports |
| mgmt-bridge | MGMT | HOME, STORAGE, IOT-INTERNET, INFRA, CCTV | auto | MGMT bridge for the hypervisor and Tailscale subnet router |
| mgmt-only | MGMT | block all | auto | MGMT-only access ports (IPMI, JetKVM) |
| uplink-downlink | Default (VLAN 1) | allow all (trunk) | auto | Switch uplink and downlink trunk |
| worker | INFRA | HOME, STORAGE, IOT-INTERNET | auto | Compute (worker) nodes |
| workstation | HOME | MGMT, STORAGE | off | GPU node, imported as-is; revisit when it moves to INFRA |

The declaration renames three profiles in place: `control-plane-node` to `control-plane`, `worker-node` to `worker`, and `iot-device-internet` to `iot-device`. Controller ports reference profiles by id, so the renames do not touch port assignments; the survey guard accepts either the target or the legacy name.

The apply destroys `Server` and `iot-device-local` by leaving them undeclared. The operator moved the only port references (switch-study ports 21-22, previously on `Server`) to `mgmt-only` on 2026-12-20; neither profile is referenced by any port at merge time.

`mgmt-bridge` keeps its native MGMT network and its tagged set is HOME, STORAGE, IOT-INTERNET, INFRA and CCTV; the operator added CCTV on 2026-12-21, so CCTV joins the forwarded set at merge-deploy. Its excluded list is the complement of that set over the controller trunk pool. The REC-93 apply had grown the live excluded list to five entries (Default, WORK, GUEST and the ids of IOT-LOCAL and CCTV); REC-94's run cleared IOT-LOCAL's entry before deleting that network, because the controller refuses to delete a network still listed in port-profile excluded lists, and this PR's merge-deploy apply drops CCTV's entry to leave {Default, GUEST, WORK}.

The access profiles declare `forward: native`. On Network 11.1.61 the controller stores and reports `native` for block-all access profiles even when the provider writes `customize`, so a declared `customize` produced a perpetual `native => customize` diff after the first apply, the inverse of upstream issue #98's direction. `native` is stable, and the survey guard accepts only `native` for access profiles: this read-back lifecycle is observed on this controller, a fresh create's `native` write acceptance is unobserved, and the guard fails closed if a future survey disagrees.

## Controller survey

This baseline comes from a read-only survey of the controller (UCG Max at 192.168.1.1), recorded 2026-12-17 against site `default` (integration site id `88f7af54-98f8-306a-a1c7-c9349722b1f6`). The survey regenerates on every `mise run //management/unifi:preview` as the `controllerSurvey` stack output. The recorded baseline predates REC-92's zone declaration; a preview after the zones apply also lists the seven declared zones in the output. The `netboxNetworks` stack output carries the Netbox IPAM read (ADR 0007). The preview therefore fails when the controller is unreachable, in addition to the accepted Netbox dependency from ADR 0007.

### Network version

UniFi Network 11.1.61. Zone-based firewalling is enabled: six zones are present (Dmz, Gateway, Vpn, External, Internal, Hotspot).

### Zones

| Zone | Member networks |
| --- | --- |
| Dmz | (none) |
| Gateway | (none) |
| Vpn | (none) |
| External | 2 WAN networks (member ids do not resolve through the integration network list) |
| Internal | Default |
| Hotspot | GUEST |

REC-92's zone declarations moved the seven declared networks out of the built-in Internal zone, and REC-94's 2026-12-21 retirement removed the VLAN 110 network, so the built-in Internal zone now holds only Default.

### Networks

| Network | VLAN | Subnet | DHCP server | IPv6 |
| --- | --- | --- | --- | --- |
| Default | — | 192.168.1.1/24 | enabled | none |
| MGMT | 10 | 192.168.10.1/24 | enabled | pd, fd00:0:0:10::/64, PD ::2–::7d1 |
| HOME | 20 | 192.168.20.1/24 | enabled | pd, fd00:0:0:20::/64, PD ::2–::7d1 |
| STORAGE | 50 | 192.168.50.1/24 | disabled | none |
| IOT-LOCAL | 110 | retired 2026-12-21 by REC-94 | — | — |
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

This port-profile table is the 2026-12-17 baseline; `Server` and `iot-device-local` were destroyed and the VLAN 110 network was retired on 2026-12-21 (REC-94) — current declarations are in [Port profiles](#port-profiles).
