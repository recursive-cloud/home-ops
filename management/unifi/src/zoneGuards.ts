import type * as unifi from '@pulumiverse/unifi'
import { networkDefinitions, type NetworkDefinition } from './networks'
import type { ControllerSurvey } from './survey'
import {
  builtinZoneNames,
  policyMatrix,
  zoneMatrix,
  type PolicyMatrixEntry,
  type ZoneMatrixEntry,
} from './zoneMatrix'

/**
 * Policies that restore management access: the six MGMT-source allows and the
 * builtin Vpn to MGMT Teleport fallback. Every other policy depends on them.
 */
export function restoresManagementAccess(entry: PolicyMatrixEntry): boolean {
  return (
    entry.sourceZone === 'MGMT' || (entry.sourceZone === 'Vpn' && entry.destinationZone === 'MGMT')
  )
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
