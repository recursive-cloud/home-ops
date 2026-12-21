import * as pulumi from '@pulumi/pulumi'
import * as unifi from '@pulumiverse/unifi'
import { unifiProvider } from './provider'
import type { ControllerSurvey } from './survey'
import {
  restoresManagementAccess,
  validateManagementAccessOrdering,
  validateNoUnmanagedPolicies,
  validatePolicyZoneReferences,
  validateRuledPolicies,
  validateZoneMatrix,
} from './zoneGuards'
import { builtinZoneNames, policyMatrix, zoneMatrix, type PolicyMatrixEntry } from './zoneMatrix'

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

interface DeclaredPolicyResource {
  entry: PolicyMatrixEntry
  resource: unifi.firewall.ZonePolicy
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
