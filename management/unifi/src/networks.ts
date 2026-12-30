import * as unifi from '@pulumiverse/unifi'
import { unifiProvider } from './provider'
import type { ControllerSurvey } from './survey'
import { resolveNetboxNetwork, type NetboxNetworks } from './netbox'

/**
 * Live controller values for the adopted networks that NetBox does not carry.
 * They mirror the controller's DHCP, DNS, lease and IPv6 RA settings so the
 * imported networks preview with zero changes. Optional+Computed sticky fields
 * (firewall zone, IPv6 PD interface/range, RA priority, DHCPv6 range, site) are
 * deliberately omitted: the provider preserves their live values when unset.
 * The DHCP and DNS endpoints are absolute addresses copied from the live
 * controller; update them in the same change as a VLAN renumber.
 */
interface NetworkLiveParity {
  dhcpStart: string
  dhcpStop: string
  dhcpDns?: string[]
  dhcpV6Dns?: string[]
  dhcpV6DnsAuto?: boolean
  dhcpV6Lease?: number
  domainName?: string
  internetAccessEnabled?: boolean
  ipv6RaEnable?: boolean
  ipv6RaPreferredLifetime?: number
  ipv6RaValidLifetime?: number
  networkIsolationEnabled?: boolean
}

/** A managed UniFi network. zones.ts declares the firewall zones from this list. */
export interface NetworkDefinition {
  /** Firewall zone name; zones.ts derives its zone declarations from this list. */
  zone: string
  /** Pulumi resource name for the network. */
  slug: string
  /** Network name on the UniFi controller. */
  controllerName: string
  /** VLAN name in NetBox IPAM; the source of the VLAN ID, IPv4 prefix and ULA. */
  netboxVlanName: string
  ipv6: 'pd' | 'none'
  /**
   * NetBox may or may not carry a ULA on this VLAN while the controller has
   * none: a documented mismatch (see README "NetBox versus controller
   * mismatch") resolved by the operator's 2026-12-27 ruling (REC-113): CCTV
   * remains IPv4-only and the NetBox ULA is deleted (REC-113 step 3) and is
   * not restored. Both NetBox states remain accepted; the survey IPv6 mode
   * check still pins the controller side.
   */
  ipv6KnownMismatch?: boolean
  liveParity: NetworkLiveParity
}

export const networkDefinitions: NetworkDefinition[] = [
  {
    zone: 'MGMT',
    slug: 'mgmt',
    controllerName: 'MGMT',
    netboxVlanName: 'MGMT',
    ipv6: 'pd',
    liveParity: {
      dhcpStart: '192.168.10.192',
      dhcpStop: '192.168.10.223',
      domainName: 'mgmt.gunzy.xyz',
      ipv6RaEnable: true,
      ipv6RaValidLifetime: 0,
    },
  },
  {
    zone: 'HOME',
    slug: 'home',
    controllerName: 'HOME',
    netboxVlanName: 'HOME',
    ipv6: 'pd',
    liveParity: {
      dhcpStart: '192.168.20.192',
      dhcpStop: '192.168.20.223',
      domainName: 'home.gunzy.xyz',
      ipv6RaEnable: true,
      ipv6RaValidLifetime: 0,
    },
  },
  {
    zone: 'IOT',
    slug: 'iot',
    controllerName: 'IOT-INTERNET',
    netboxVlanName: 'IOT',
    ipv6: 'pd',
    liveParity: {
      dhcpStart: '192.168.100.192',
      dhcpStop: '192.168.100.223',
      ipv6RaEnable: true,
      ipv6RaValidLifetime: 0,
    },
  },
  {
    zone: 'CCTV',
    slug: 'cctv',
    controllerName: 'CCTV',
    netboxVlanName: 'CCTV',
    // Mismatch resolved by the operator's 2026-12-27 ruling (REC-113): CCTV
    // remains IPv4-only and the NetBox ULA is deleted (REC-113 step 3) and is
    // not restored. Both NetBox states remain accepted; the survey IPv6 mode
    // check still pins the controller side.
    ipv6: 'none',
    ipv6KnownMismatch: true,
    liveParity: {
      dhcpStart: '192.168.120.192',
      dhcpStop: '192.168.120.223',
      dhcpV6DnsAuto: false,
      dhcpV6Lease: 0,
      ipv6RaPreferredLifetime: 0,
      ipv6RaValidLifetime: 0,
    },
  },
  {
    zone: 'INFRA',
    slug: 'infra',
    controllerName: 'INFRA',
    netboxVlanName: 'INFRA',
    ipv6: 'pd',
    liveParity: {
      dhcpStart: '192.168.40.192',
      dhcpStop: '192.168.40.223',
      domainName: 'services.gunzy.xyz',
      ipv6RaEnable: true,
      ipv6RaValidLifetime: 0,
    },
  },
  {
    zone: 'STORAGE',
    slug: 'storage',
    controllerName: 'STORAGE',
    netboxVlanName: 'STORAGE',
    ipv6: 'none',
    liveParity: {
      dhcpStart: '192.168.50.6',
      dhcpStop: '192.168.50.254',
      dhcpV6DnsAuto: false,
      dhcpV6Lease: 0,
      internetAccessEnabled: false,
      ipv6RaEnable: true,
      ipv6RaPreferredLifetime: 0,
      ipv6RaValidLifetime: 0,
      networkIsolationEnabled: true,
    },
  },
  {
    zone: 'WORK',
    slug: 'work',
    controllerName: 'WORK',
    netboxVlanName: 'WORK',
    ipv6: 'pd',
    liveParity: {
      dhcpDns: ['9.9.9.9', '149.112.112.112'],
      dhcpStart: '192.168.210.192',
      dhcpStop: '192.168.210.223',
      dhcpV6Dns: ['2620:fe::fe', '2620:fe::9'],
      dhcpV6DnsAuto: false,
      dhcpV6Lease: 0,
      domainName: 'work.gunzy.xyz',
      ipv6RaEnable: true,
      ipv6RaPreferredLifetime: 0,
      ipv6RaValidLifetime: 0,
    },
  },
]

function requireSurveyNetwork(
  survey: ControllerSurvey,
  controllerName: string
): ControllerSurvey['networks'][number] {
  const matches = survey.networks.filter((network) => network.name === controllerName)
  if (matches.length === 0) {
    throw new Error(`UniFi controller has no network named "${controllerName}"`)
  }
  if (matches.length > 1) {
    throw new Error(
      `UniFi controller has ${matches.length} networks named "${controllerName}"; expected exactly one`
    )
  }
  return matches[0]
}

/** Convert a NetBox IPv4 prefix to the controller's gateway-first subnet form. */
function gatewayFirstSubnet(prefix: string): string {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(prefix)
  if (!match) {
    throw new Error(`NetBox IPv4 prefix "${prefix}" is not in dotted-quad CIDR form`)
  }
  const octets = match.slice(1, 5).map(Number)
  const bits = Number(match[5])
  if (octets.some((octet) => octet > 255) || bits > 30) {
    throw new Error(`NetBox IPv4 prefix "${prefix}" cannot have a gateway-first first host`)
  }
  const address = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  const network = (address & mask) >>> 0
  if (address !== network) {
    throw new Error(
      `NetBox IPv4 prefix "${prefix}" has host bits set; expected the network address with host bits clear`
    )
  }
  const firstHost = (network + 1) >>> 0
  const gateway = [
    (firstHost >>> 24) & 255,
    (firstHost >>> 16) & 255,
    (firstHost >>> 8) & 255,
    firstHost & 255,
  ].join('.')
  return `${gateway}/${bits}`
}

/** Declare the managed networks, keyed by their definition slug so zones can look them up. */
export function declareNetworks(
  survey: ControllerSurvey,
  netbox: NetboxNetworks
): Record<string, unifi.Network> {
  const declared = networkDefinitions.map((definition) => {
    const netboxNetwork = resolveNetboxNetwork(netbox, definition.netboxVlanName)
    const controllerNetwork = requireSurveyNetwork(survey, definition.controllerName)

    if (controllerNetwork.vlan !== netboxNetwork.vlanId) {
      throw new Error(
        `VLAN ID mismatch for ${definition.controllerName}: NetBox VLAN "${definition.netboxVlanName}" has vid ${netboxNetwork.vlanId}, controller reports ${String(controllerNetwork.vlan)}`
      )
    }

    const subnet = gatewayFirstSubnet(netboxNetwork.ipv4Prefix)
    if (controllerNetwork.ipSubnet !== subnet) {
      throw new Error(
        `Subnet mismatch for ${definition.controllerName}: NetBox prefix "${netboxNetwork.ipv4Prefix}" gives ${subnet}, controller reports ${String(controllerNetwork.ipSubnet)}`
      )
    }

    if (controllerNetwork.ipv6InterfaceType !== definition.ipv6) {
      throw new Error(
        `IPv6 mode mismatch for ${definition.controllerName}: expected "${definition.ipv6}", controller reports ${String(controllerNetwork.ipv6InterfaceType)}`
      )
    }

    if (
      definition.ipv6 === 'none' &&
      !definition.ipv6KnownMismatch &&
      netboxNetwork.ipv6UlaPrefix !== null
    ) {
      throw new Error(
        `NetBox VLAN "${definition.netboxVlanName}" gained ULA prefix "${netboxNetwork.ipv6UlaPrefix}" but ${definition.controllerName} is declared without IPv6`
      )
    }

    if (typeof controllerNetwork.purpose !== 'string') {
      throw new Error(`UniFi controller reports no purpose for ${definition.controllerName}`)
    }
    if (typeof controllerNetwork.dhcpdEnabled !== 'boolean') {
      throw new Error(`UniFi controller reports no dhcpdEnabled for ${definition.controllerName}`)
    }

    const args: unifi.NetworkArgs = {
      ...definition.liveParity,
      name: definition.controllerName,
      purpose: controllerNetwork.purpose,
      subnet,
      vlanId: netboxNetwork.vlanId,
      dhcpEnabled: controllerNetwork.dhcpdEnabled,
    }

    if (definition.ipv6 === 'pd') {
      if (netboxNetwork.ipv6UlaPrefix === null) {
        throw new Error(
          `NetBox VLAN "${definition.netboxVlanName}" has no ULA prefix; ${definition.controllerName} uses IPv6 Prefix Delegation`
        )
      }
      const aliases = Array.isArray(controllerNetwork.ipv6Aliases)
        ? controllerNetwork.ipv6Aliases
        : []
      if (!aliases.includes(netboxNetwork.ipv6UlaPrefix)) {
        throw new Error(
          `ULA mismatch for ${definition.controllerName}: NetBox has "${netboxNetwork.ipv6UlaPrefix}", controller ipv6Aliases are ${JSON.stringify(aliases)}`
        )
      }
      args.ipv6InterfaceType = 'pd'
    }

    const network = new unifi.Network(definition.slug, args, {
      provider: unifiProvider,
      protect: true,
    })
    return [definition.slug, network] as const
  })
  return Object.fromEntries(declared)
}
