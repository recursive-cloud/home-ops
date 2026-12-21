import * as pulumi from '@pulumi/pulumi'
import * as unifi from '@pulumiverse/unifi'
import { networkDefinitions, type NetworkDefinition } from './networks'
import { unifiProvider } from './provider'
import type { ControllerSurvey } from './survey'

export interface ZoneMatrixEntry {
  zone: string
  /** Slug of the managed network whose controller object joins this zone. */
  networkSlug: string
}

/**
 * The seven ruled firewall zones, derived from the managed network definitions
 * in their declaration order. Each network belongs to exactly one zone; IOT
 * maps only to the IOT-INTERNET network (VLAN 100). Custom zones keep internet
 * (External) and gateway (DNS/DHCP) access by default and are default-deny to
 * every other zone.
 */
export const zoneMatrix: ZoneMatrixEntry[] = networkDefinitions.map((definition) => ({
  zone: definition.zone,
  networkSlug: definition.slug,
}))

/**
 * Builtin controller zones that ruled policies reference without declaring.
 * They are looked up by controller name with the firewall zone data source.
 */
const builtinZoneNames = ['Vpn'] as const

export interface PolicyMatrixEntry {
  /** Policy name on the UniFi controller. */
  name: string
  sourceZone: string
  destinationZone: string
  protocol: 'all' | 'tcp'
  /** Destination port; omitted for an all-ports policy. */
  destinationPort?: number
  temporary?: boolean
  logging?: boolean
}

/**
 * The ruled zone-to-zone allows from the 2026-12-15 reachability ruling. The
 * matrix is exhaustive because custom zones are default-deny to each other.
 * Management-restoring entries (MGMT source and the builtin Vpn to MGMT
 * Teleport fallback) come first so their Pulumi resources land before every
 * other policy that depends on them.
 */
export const policyMatrix: PolicyMatrixEntry[] = [
  { name: 'MGMT to HOME all ports', sourceZone: 'MGMT', destinationZone: 'HOME', protocol: 'all' },
  {
    name: 'MGMT to INFRA all ports',
    sourceZone: 'MGMT',
    destinationZone: 'INFRA',
    protocol: 'all',
  },
  {
    name: 'MGMT to STORAGE all ports',
    sourceZone: 'MGMT',
    destinationZone: 'STORAGE',
    protocol: 'all',
  },
  { name: 'MGMT to IOT all ports', sourceZone: 'MGMT', destinationZone: 'IOT', protocol: 'all' },
  { name: 'MGMT to CCTV all ports', sourceZone: 'MGMT', destinationZone: 'CCTV', protocol: 'all' },
  { name: 'MGMT to WORK all ports', sourceZone: 'MGMT', destinationZone: 'WORK', protocol: 'all' },
  { name: 'Vpn to MGMT all ports', sourceZone: 'Vpn', destinationZone: 'MGMT', protocol: 'all' },
  { name: 'HOME to CCTV all ports', sourceZone: 'HOME', destinationZone: 'CCTV', protocol: 'all' },
  { name: 'HOME to IOT all ports', sourceZone: 'HOME', destinationZone: 'IOT', protocol: 'all' },
  {
    name: 'HOME to WORK TCP 8000',
    sourceZone: 'HOME',
    destinationZone: 'WORK',
    protocol: 'tcp',
    destinationPort: 8000,
  },
  {
    name: 'HOME to WORK TCP 24800',
    sourceZone: 'HOME',
    destinationZone: 'WORK',
    protocol: 'tcp',
    destinationPort: 24800,
  },
  {
    name: 'WORK to HOME TCP 24800',
    sourceZone: 'WORK',
    destinationZone: 'HOME',
    protocol: 'tcp',
    destinationPort: 24800,
  },
  {
    name: 'INFRA to WORK TCP 8000',
    sourceZone: 'INFRA',
    destinationZone: 'WORK',
    protocol: 'tcp',
    destinationPort: 8000,
  },
  {
    name: 'INFRA to HOME TCP 8000',
    sourceZone: 'INFRA',
    destinationZone: 'HOME',
    protocol: 'tcp',
    destinationPort: 8000,
  },
  {
    name: 'HOME to MGMT TCP 22 (temporary)',
    sourceZone: 'HOME',
    destinationZone: 'MGMT',
    protocol: 'tcp',
    destinationPort: 22,
    temporary: true,
    logging: true,
  },
  {
    name: 'HOME to MGMT TCP 443 (temporary)',
    sourceZone: 'HOME',
    destinationZone: 'MGMT',
    protocol: 'tcp',
    destinationPort: 443,
    temporary: true,
    logging: true,
  },
  {
    name: 'HOME to MGMT TCP 2222 (temporary)',
    sourceZone: 'HOME',
    destinationZone: 'MGMT',
    protocol: 'tcp',
    destinationPort: 2222,
    temporary: true,
    logging: true,
  },
]

/**
 * Policies that restore management access: the six MGMT-source allows and the
 * builtin Vpn to MGMT Teleport fallback. Every other policy depends on them.
 */
function restoresManagementAccess(entry: PolicyMatrixEntry): boolean {
  return (
    entry.sourceZone === 'MGMT' || (entry.sourceZone === 'Vpn' && entry.destinationZone === 'MGMT')
  )
}

function policyTarget(entry: PolicyMatrixEntry): string {
  return entry.destinationPort === undefined
    ? 'all ports'
    : `${entry.protocol.toUpperCase()} ${String(entry.destinationPort)}`
}

function policyDescription(entry: PolicyMatrixEntry): string {
  const target = policyTarget(entry)
  if (entry.temporary) {
    return `Temporary (REC-92): ${entry.sourceZone} to ${entry.destinationZone} on ${target}. Auto-allows return traffic. Remove when the second Tailscale subnet router lands in milestone 03.`
  }
  return `Ruled zone policy (REC-92): ${entry.sourceZone} to ${entry.destinationZone} on ${target}. Auto-allows return traffic.`
}

function policySlug(entry: PolicyMatrixEntry): string {
  const pair = `${entry.sourceZone}-${entry.destinationZone}`.toLowerCase()
  return entry.destinationPort === undefined ? pair : `${pair}-${String(entry.destinationPort)}`
}

function requireNetworkDefinition(slug: string): NetworkDefinition {
  const definition = networkDefinitions.find((candidate) => candidate.slug === slug)
  if (!definition) {
    throw new Error(`Zone matrix references network slug "${slug}" which has no network definition`)
  }
  return definition
}

function normalizeProtocolName(name: unknown): string | null {
  if (typeof name !== 'string') {
    return null
  }
  switch (name.toUpperCase()) {
    case 'ALL':
      return 'all'
    case 'TCP':
      return 'tcp'
    case 'TCP_UDP':
      return 'tcp_udp'
    default:
      return null
  }
}

function portsEqual(actual: unknown, expected: number[]): boolean {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((port, index) => actual[index] === port)
  )
}

interface DeclaredPolicyResource {
  entry: PolicyMatrixEntry
  resource: unifi.firewall.ZonePolicy
}

/**
 * Guard: the controller must serve zone-based firewalling, every zoneMatrix
 * entry must resolve to a network definition and a declared network, and the
 * controller must carry no conflicting zone of the same name. Returns the
 * declared networks keyed by definition slug.
 */
export function validateZoneMatrix(
  survey: ControllerSurvey,
  networks: Record<string, unifi.Network>,
  entries: readonly ZoneMatrixEntry[] = zoneMatrix
): Record<string, unifi.Network> {
  if (!survey.zoneBasedFirewalling) {
    throw new Error(
      'UniFi controller has zone-based firewalling disabled; firewall zone and policy resources require it'
    )
  }

  const zoneNetworks: Record<string, unifi.Network> = {}
  for (const entry of entries) {
    const definition = requireNetworkDefinition(entry.networkSlug)
    const network = networks[entry.networkSlug]
    if (!network) {
      throw new Error(
        `Declared networks are missing slug "${entry.networkSlug}" required by zone "${entry.zone}"`
      )
    }
    zoneNetworks[entry.networkSlug] = network

    const existing = survey.zones.filter((zone) => zone.name === entry.zone)
    if (existing.length > 1) {
      throw new Error(
        `UniFi controller has ${existing.length} firewall zones named "${entry.zone}"; expected at most one`
      )
    }
    if (existing.length === 1) {
      const members = existing[0].networks
      // A zone already carrying our controller network is this declaration
      // after an earlier apply; anything else would collide with it.
      if (members.length !== 1 || members[0] !== definition.controllerName) {
        throw new Error(
          `UniFi controller already has a firewall zone "${entry.zone}" with member networks ${JSON.stringify(members)}; expected exactly [${JSON.stringify(definition.controllerName)}]. Refusing to declare a duplicate zone.`
        )
      }
    }
  }
  return zoneNetworks
}

/** Guard: every policy references zones declared by zoneMatrix or builtinZoneNames. */
export function validatePolicyZoneReferences(
  entries: readonly PolicyMatrixEntry[] = policyMatrix
): void {
  const declaredZoneNames = new Set(zoneMatrix.map((entry) => entry.zone))
  const builtinNames = new Set<string>(builtinZoneNames)
  const isKnownZone = (name: string): boolean =>
    declaredZoneNames.has(name) || builtinNames.has(name)
  for (const entry of entries) {
    if (!isKnownZone(entry.sourceZone)) {
      throw new Error(
        `Policy "${entry.name}" references source zone "${entry.sourceZone}" which is not in zoneMatrix or builtinZoneNames`
      )
    }
    if (!isKnownZone(entry.destinationZone)) {
      throw new Error(
        `Policy "${entry.name}" references destination zone "${entry.destinationZone}" which is not in zoneMatrix or builtinZoneNames`
      )
    }
  }
}

/** Guard: every management-restoring policy precedes all other policies. */
export function validateManagementAccessOrdering(
  entries: readonly PolicyMatrixEntry[] = policyMatrix
): void {
  let seenNonManagement = false
  for (const entry of entries) {
    if (restoresManagementAccess(entry)) {
      if (seenNonManagement) {
        throw new Error(
          'policyMatrix must list every management-restoring policy (MGMT source and Vpn to MGMT) before all other policies so dependsOn covers them'
        )
      }
    } else {
      seenNonManagement = true
    }
  }
}

function validatePolicyDrift(
  entry: PolicyMatrixEntry,
  policy: ControllerSurvey['policies'][number]
): void {
  const expectedPorts = entry.destinationPort === undefined ? [] : [entry.destinationPort]
  if (policy.enabled !== true) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected enabled true, survey reports ${String(policy.enabled)}`
    )
  }
  if (policy.action !== 'ALLOW') {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected action ALLOW, survey reports ${String(policy.action)}`
    )
  }
  if (policy.allowReturnTraffic !== true) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected allowReturnTraffic true, survey reports ${String(policy.allowReturnTraffic)}`
    )
  }
  const expectedLogging = entry.logging === true
  if (policy.loggingEnabled !== expectedLogging) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected loggingEnabled ${String(expectedLogging)}, survey reports ${String(policy.loggingEnabled)}`
    )
  }
  if (!portsEqual(policy.destinationPorts, expectedPorts)) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected destination ports ${JSON.stringify(expectedPorts)}, survey reports ${JSON.stringify(policy.destinationPorts)}`
    )
  }
  if (policy.sourceZoneName !== entry.sourceZone) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected source zone "${entry.sourceZone}", survey reports ${JSON.stringify(policy.sourceZoneName)}`
    )
  }
  if (policy.destinationZoneName !== entry.destinationZone) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected destination zone "${entry.destinationZone}", survey reports ${JSON.stringify(policy.destinationZoneName)}`
    )
  }
  const observedProtocol = normalizeProtocolName(policy.protocolName)
  if (observedProtocol === null) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: unrecognized protocol ${JSON.stringify(policy.protocolName)}`
    )
  }
  if (observedProtocol !== entry.protocol) {
    throw new Error(
      `Firewall policy "${entry.name}" drift: expected protocol ${entry.protocol}, survey reports ${JSON.stringify(policy.protocolName)}`
    )
  }
}

/**
 * Guard: each ruled policy on the controller appears once and matches its
 * policyMatrix entry field for field.
 */
export function validateRuledPolicies(
  survey: ControllerSurvey,
  entries: readonly PolicyMatrixEntry[] = policyMatrix
): void {
  for (const entry of entries) {
    const matches = survey.policies.filter((policy) => policy.name === entry.name)
    if (matches.length > 1) {
      throw new Error(
        `UniFi controller has ${matches.length} firewall policies named "${entry.name}"; expected at most one`
      )
    }
    const policy = matches[0]
    if (!policy) {
      continue
    }
    validatePolicyDrift(entry, policy)
  }
}

/** Guard: every user-defined controller policy is one of the ruled policies. */
export function validateNoUnmanagedPolicies(
  survey: ControllerSurvey,
  entries: readonly PolicyMatrixEntry[] = policyMatrix
): void {
  const ruledPolicyNames = new Set(entries.map((entry) => entry.name))
  for (const policy of survey.policies) {
    // DERIVED entries are controller-managed consequences of the ruled
    // autoAllowReturnTraffic setting and are not separately declared.
    if (policy.origin === 'SYSTEM_DEFINED' || policy.origin === 'DERIVED') {
      continue
    }
    if (typeof policy.name !== 'string' || !ruledPolicyNames.has(policy.name)) {
      throw new Error(
        `UniFi controller has an unmanaged firewall policy ${JSON.stringify(policy.name)} (origin ${JSON.stringify(policy.origin)}); only the ruled zone policies are declared`
      )
    }
  }
}

function declareZones(
  zoneNetworks: Record<string, unifi.Network>
): Record<string, unifi.firewall.Zone> {
  const zones: Record<string, unifi.firewall.Zone> = {}
  for (const entry of zoneMatrix) {
    const network = zoneNetworks[entry.networkSlug]
    zones[entry.zone] = new unifi.firewall.Zone(
      `zone-${entry.networkSlug}`,
      { name: entry.zone, networks: [network.id] },
      { provider: unifiProvider }
    )
  }
  return zones
}

function declareZoneIds(
  zones: Record<string, unifi.firewall.Zone>
): Record<string, pulumi.Input<string>> {
  const usedZoneNames = new Set<string>()
  for (const entry of policyMatrix) {
    usedZoneNames.add(entry.sourceZone)
    usedZoneNames.add(entry.destinationZone)
  }
  const zoneIds: Record<string, pulumi.Input<string>> = {}
  for (const [zoneName, zone] of Object.entries(zones)) {
    zoneIds[zoneName] = zone.id
  }
  for (const name of builtinZoneNames) {
    if (usedZoneNames.has(name)) {
      zoneIds[name] = unifi.firewall.getZoneOutput({ name }, { provider: unifiProvider }).id
    }
  }
  return zoneIds
}

function declareZonePolicies(
  zoneIds: Record<string, pulumi.Input<string>>
): DeclaredPolicyResource[] {
  const managementAccessPolicies: unifi.firewall.ZonePolicy[] = []
  const policyResources: DeclaredPolicyResource[] = []
  for (const entry of policyMatrix) {
    const source = { zoneId: zoneIds[entry.sourceZone] }
    const destination = {
      zoneId: zoneIds[entry.destinationZone],
      ...(entry.destinationPort === undefined ? {} : { port: entry.destinationPort }),
    }
    const opts: pulumi.CustomResourceOptions = { provider: unifiProvider }
    // Every other allow waits for the management-access policies so management
    // access is established before any other policy is evaluated.
    if (!restoresManagementAccess(entry)) {
      opts.dependsOn = managementAccessPolicies
    }
    const resource = new unifi.firewall.ZonePolicy(
      `allow-${policySlug(entry)}`,
      {
        name: entry.name,
        description: policyDescription(entry),
        action: 'ALLOW',
        protocol: entry.protocol,
        autoAllowReturnTraffic: true,
        logging: entry.logging === true,
        enabled: true,
        ipVersion: 'BOTH',
        connectionStateType: 'ALL',
        matchOppositeProtocol: false,
        schedule: { mode: 'ALWAYS', timeAllDay: false },
        source,
        destination,
      },
      opts
    )
    if (restoresManagementAccess(entry)) {
      managementAccessPolicies.push(resource)
    }
    policyResources.push({ entry, resource })
  }
  return policyResources
}

function declareZonePolicyOrders(
  policyResources: DeclaredPolicyResource[],
  zoneIds: Record<string, pulumi.Input<string>>
): void {
  const pairs = new Map<
    string,
    { sourceZone: string; destinationZone: string; policies: unifi.firewall.ZonePolicy[] }
  >()
  for (const { entry, resource } of policyResources) {
    const key = `${entry.sourceZone}->${entry.destinationZone}`
    const pair = pairs.get(key)
    if (pair) {
      pair.policies.push(resource)
    } else {
      pairs.set(key, {
        sourceZone: entry.sourceZone,
        destinationZone: entry.destinationZone,
        policies: [resource],
      })
    }
  }
  for (const pair of pairs.values()) {
    const pairSlug = `${pair.sourceZone}-${pair.destinationZone}`.toLowerCase()
    new unifi.firewall.ZonePolicyOrder(
      `order-${pairSlug}`,
      {
        sourceZoneId: zoneIds[pair.sourceZone],
        destinationZoneId: zoneIds[pair.destinationZone],
        beforePredefinedIds: pair.policies.map((policy) => policy.id),
      },
      { provider: unifiProvider, dependsOn: pair.policies }
    )
  }
}

/**
 * Validate the survey against zoneMatrix and policyMatrix, then declare the
 * seven zones, the ruled policies and one ordering resource per zone pair.
 * Guards run before any resource is declared so a mismatch fails the preview
 * without partial state.
 */
export function declareZonesAndPolicies(
  survey: ControllerSurvey,
  networks: Record<string, unifi.Network>
): Record<string, unifi.firewall.Zone> {
  const zoneNetworks = validateZoneMatrix(survey, networks)
  validatePolicyZoneReferences()
  validateManagementAccessOrdering()
  validateRuledPolicies(survey)
  validateNoUnmanagedPolicies(survey)

  const zones = declareZones(zoneNetworks)
  const zoneIds = declareZoneIds(zones)
  const policyResources = declareZonePolicies(zoneIds)
  declareZonePolicyOrders(policyResources, zoneIds)
  return zones
}
