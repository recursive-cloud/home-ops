<div align="center">

<img src="https://avatars.githubusercontent.com/u/202722099" align="center" width="144px" height="144px"/>

### Home Ops

Bringing my Cloud Ops skills to self-hosting at home.

</div>

## Overview

Welcome to my home infrastructure repository. It is currently the starting point of my next adventure into self-hosting, homelab and home automation. After moving houses, my lab was dismantled so what better time to start fresh and document the journey.

Where possible I will be embracing Infrastructure as Code (IaC) and GitOps principles to manage my home infrastructure. This will include using tools such as [Flux](https://github.com/fluxcd/flux2), [Pulumi](https://github.com/pulumi/pulumi), [Ansible](https://github.com/ansible/ansible), [Renovate](https://github.com/renovatebot/renovate), and [GitHub Actions](https://github.com/features/actions).

## Architecture

While most of the home operations repos will focus primarily on Kubernetes, you need to start somewhere and having a solid management plane is key.

Diagram coming soon...

## Management Plane

### TrueNAS Scale

See the [Truenas README](./management/truenas/README.md) for details on the TrueNAS Scale setup.

### Portainer

[![Portainer Deployment](https://img.shields.io/github/deployments/recursive-cloud/home-ops/portainer-deploy?style=for-the-badge&logo=githubactions&logoColor=white&label=Portainer)](https://github.com/recursive-cloud/home-ops/deployments/portainer-deploy)

Portainer BE is used to manage the management plane services on TrueNAS Scale. See the [Portainer README](./management/portainer/README.md) for details on how Portainer stacks are managed using Pulumi. Home Assistant is reachable directly on the IOT network (`iot-ia`) at `192.168.100.224`.

The netbox stack exposes the inventory to agents through a read-only Netbox MCP server at `netbox-mcp.<base-domain>` with bearer-token authentication. See the [Portainer README](./management/portainer/README.md#netbox-mcp-server-netbox-stack) for client setup and credentials.

### UniFi

[![UniFi Deployment](https://img.shields.io/github/deployments/recursive-cloud/home-ops/unifi-deploy?style=for-the-badge&logo=githubactions&logoColor=white&label=UniFi)](https://github.com/recursive-cloud/home-ops/deployments/unifi-deploy)

UniFi zones, networks and port profiles are managed with Pulumi. See the [UniFi README](./management/unifi/README.md) for details. UniFi DNS records stay in the [Portainer README](./management/portainer/README.md) subproject, which writes them through the UniFi controller API, migrating from a locally bridged SDK to the [`@pulumiverse/unifi`](https://www.npmjs.com/package/@pulumiverse/unifi) npm package ([ADR 0006](./docs/adr/0006-unifi-subproject-partition.md)).

### Cloudflare

[![Cloudflare Deployment](https://img.shields.io/github/deployments/recursive-cloud/home-ops/cloudflare-deploy?style=for-the-badge&logo=githubactions&logoColor=white&label=Cloudflare)](https://github.com/recursive-cloud/home-ops/deployments/cloudflare-deploy)


See the [Cloudflare README](./management/cloudflare/README.md) for details on how Cloudflare resources are managed using Pulumi. Resources include DNS zones, Zero Trust tunnels, and WebFinger services.

### Tailscale

See the [Tailscale README](./management/tailscale/README.md) for details on how I have configured my Tailscale tailnet so far. Currently Tailscale configuration is managed via click-ops in the Tailscale admin console, but eventually Tailscale ACLs, DNS settings, and other configurations will be managed via Pulumi as code.

## Tooling

The toolchain is mise-managed at the repository root; run `mise install` after cloning. `oxfmt` (mise tool) formats TypeScript repo-wide using the root `.oxfmtrc.json`; check with `oxfmt --check` and fix with `oxfmt`.

Git hooks use lefthook (mise tool): run `mise run install-hooks` once after cloning to install the pre-commit hook that formats staged TypeScript files. Pull requests run the lint workflow, which checks formatting with `oxfmt --check` and runs eslint per subproject.

## Plans

- Run Portainer BE on TrueNAS Scale for management services
  - Management only [pocket-id](https://github.com/pocket-id/pocket-id) for OIDC authentication
  - [tailscale](https://github.com/tailscale/tailscale) (management network subnet router)
  - [netbox](https://github.com/netbox-community/netbox) for documenting network and IPAM to IaC
  - [dnsmasq](https://thekelleys.org.uk/dnsmasq/doc.html) as proxy DHCP server for PXE booting
  - [matchbox](https://github.com/poseidon/matchbox) for easier iPXE provisioning
  - [Sidero Omni](https://github.com/siderolabs/omni) for Talos cluster creation and management
  - [Gatus](https://github.com/TwinProduction/gatus) to monitor management plane and Kubernetes control planes later (keep it simple initially)
- On Portainer, deploy small number of services critical for other uses at home (migrate to Kubernetes later)
  - Main [pocket-id](https://github.com/pocket-id/pocket-id) for OIDC authentication
  - [cloudflared](https://github.com/cloudflare/cloudflared) to expose main pocket-id for Tailnet OIDC
  - [tailscale](https://github.com/tailscale/tailscale) (home network subnet router)
  - [tiny-auth](https://github.com/philips-labs/tiny-auth) to protect services that do not support OIDC
  - [home-assistant](https://github.com/home-assistant/core)
  - [code-server](https://github.com/coder/code-server)
  - [seafile](https://github.com/haiwen/seafile)
- Manage network resources with Pulumi
  - [unifi](https://ui.com/) network (UCG Max)
  - [tailscale](https://github.com/tailscale/tailscale) ACLs etc
  - Cloudflare tunnels (maybe)
- Install [incus-os](https://github.com/lxc/incus-os) on Dell Optiplex 7040 SFF for staging environment
  - Testing PXE booting
  - Testing Talos cluster formation
  - Testing kubernetes changes via Flux
  - WoL and power down when not needed
- Production Kubernetes cluster
  - Mix of Intel NUCs, Raspberry Pi 4s and other physical hosts and VMs
  - [Talos Linux](https://github.com/siderolabs/talos) deployed via PXE booting using [Sidero Omni](https://github.com/siderolabs/omni) and [matchbox](https://github.com/poseidon/matchbox)
  - GitOps management via [flux](https://github.com/fluxcd/flux2)
  - [cilium](https://github.com/cilium/cilium) and [multus](https://github.com/k8snetworkplumbingwg/multus-cni) for CNI and load balancing
  - [tailscale](https://github.com/tailscale/tailscale) operator for cluster access
  - [traefik](https://github.com/traefik/traefik) for ingress
  - [cert-manager](https://github.com/cert-manager/cert-manager) for TLS certificates
  - [external-dns](https://github.com/kubernetes-sigs/external-dns) for DNS management
  - [external-secrets](https://github.com/external-secrets/external-secrets) for secrets
  - [topolvm](https://github.com/topolvm/topolvm) for local storage
  - [rook](https://github.com/rook/rook) for volumes and S3 compatible object storage
  - [democratic-csi](https://github.com/democratic-csi/democratic-csi) for bulk storage on the NAS (NFS)
  - [grafana](https://github.com/grafana) stack (Mimir, Loki, Alloy) for monitoring and logging, VictoriaMetrics/Logs will also be assessed
  - [spegel](https://github.com/spegel-org/spegel) for image cache
  - All the applications (including those above marked for later migration)
- Experiments
  - OCI flux source
  - CDK8s to build sources to put in an OCI

## Hardware

TBC

## Cloud Services

TBC

## DNS

TBC
