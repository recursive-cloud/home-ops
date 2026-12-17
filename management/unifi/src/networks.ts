import * as unifi from '@pulumiverse/unifi'
import { unifiProvider } from './provider'
import type { ControllerSurvey } from './survey'
import { resolveNetboxNetwork, type NetboxNetworks } from './netbox'

/** A managed UniFi network. Zone names are consumed by REC-92; zones are not created here. */
export interface NetworkDefinition {
  zone: string
  /** Pulumi resource name for the network. */
  slug: string
  /** Network name on the UniFi controller. */
  controllerName: string
  /** VLAN name in NetBox IPAM; the source of the VLAN ID, IPv4 prefix and ULA. */
  netboxVlanName: string
  ipv6: 'pd' | 'none'
  /** NetBox has a ULA on this VLAN but the controller has no IPv6 on the network. */
  ipv6KnownMismatch?: boolean
}

export const networkDefinitions: NetworkDefinition[] = [
  { zone: 'MGMT', slug: 'mgmt', controllerName: 'MGMT', netboxVlanName: 'MGMT', ipv6: 'pd' },
  { zone: 'HOME', slug: 'home', controllerName: 'HOME', netboxVlanName: 'HOME', ipv6: 'pd' },
  {
    zone: 'IOT',
    slug: 'iot',
    controllerName: 'IOT-INTERNET',
    netboxVlanName: 'IOT',
    ipv6: 'pd',
  },
  {
    zone: 'CCTV',
    slug: 'cctv',
    controllerName: 'CCTV',
    netboxVlanName: 'CCTV',
    // NetBox assigns a ULA to the CCTV VLAN, but the controller has no IPv6 on
    // CCTV. Declaring the ULA would change the live controller, out of scope
    // here; surfaced in the PR and revisited with REC-92 / an operator decision.
    ipv6: 'none',
    ipv6KnownMismatch: true,
  },
  { zone: 'INFRA', slug: 'infra', controllerName: 'INFRA', netboxVlanName: 'INFRA', ipv6: 'pd' },
  {
    zone: 'STORAGE',
    slug: 'storage',
    controllerName: 'STORAGE',
    netboxVlanName: 'STORAGE',
    ipv6: 'none',
  },
  { zone: 'WORK', slug: 'work', controllerName: 'WORK', netboxVlanName: 'WORK', ipv6: 'pd' },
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

export function declareNetworks(survey: ControllerSurvey, netbox: NetboxNetworks): unifi.Network[] {
  return networkDefinitions.map((definition) => {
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

    if (definition.ipv6KnownMismatch && netboxNetwork.ipv6UlaPrefix === null) {
      throw new Error(
        `NetBox VLAN "${definition.netboxVlanName}" no longer has the ULA expected for the documented IPv6 mismatch on ${definition.controllerName}`
      )
    }
    if (
      definition.ipv6 === 'none' &&
      !definition.ipv6KnownMismatch &&
      netboxNetwork.ipv6UlaPrefix !== null
    ) {
      throw new Error(
        `NetBox VLAN "${definition.netboxVlanName}" gained ULA prefix "${netboxNetwork.ipv6UlaPrefix}" but ${definition.controllerName} is declared without IPv6 and has no documented mismatch`
      )
    }

    if (typeof controllerNetwork.purpose !== 'string') {
      throw new Error(`UniFi controller reports no purpose for ${definition.controllerName}`)
    }
    if (typeof controllerNetwork.dhcpdEnabled !== 'boolean') {
      throw new Error(`UniFi controller reports no dhcpdEnabled for ${definition.controllerName}`)
    }

    const args: unifi.NetworkArgs = {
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

    return new unifi.Network(definition.slug, args, { provider: unifiProvider })
  })
}
