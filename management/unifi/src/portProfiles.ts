import * as pulumi from '@pulumi/pulumi'
import * as unifi from '@pulumiverse/unifi'
import { networkDefinitions } from './networks'
import { unifiProvider } from './provider'
import type { ControllerSurvey } from './survey'

/**
 * A declared UniFi port profile from REC-93's audited table. The slug is the
 * Pulumi resource name and matches the target controller profile name. Tagged
 * networks list the controller networks a customized trunk forwards beyond its
 * native network; block-all access profiles and the all-VLAN trunk carry none.
 */
export interface PortProfileDefinition {
  /** Pulumi resource name for the profile. */
  slug: string
  /** Target profile name on the UniFi controller. */
  controllerName: string
  /** Pre-rename profile name on the controller; the survey guard accepts either. */
  legacyControllerName?: string
  /** Controller network name used as the native (untagged) network. */
  nativeNetwork: string
  /** Controller network names allowed tagged; empty for block-all and all-VLAN profiles. */
  taggedNetworks: string[]
  /** Controller VLAN tagging policy: `block_all`, `custom` or `auto`. */
  taggedVlanMgmt: 'block_all' | 'custom' | 'auto'
  /**
   * Provider forwarding mode. Access profiles pin `customize`: the controller
   * normalizes an access port's native mode to customize and the provider's
   * `native` default produces a perpetual diff (upstream issue #98). The trunk
   * forwards all VLANs.
   */
  forward: 'customize' | 'all'
  /** PoE mode surveyed from the controller. */
  poeMode: 'auto' | 'off'
}

export const portProfileDefinitions: PortProfileDefinition[] = [
  {
    slug: 'camera',
    controllerName: 'camera',
    nativeNetwork: 'CCTV',
    taggedNetworks: [],
    taggedVlanMgmt: 'block_all',
    forward: 'customize',
    poeMode: 'auto',
  },
  {
    slug: 'control-plane',
    controllerName: 'control-plane',
    legacyControllerName: 'control-plane-node',
    nativeNetwork: 'INFRA',
    taggedNetworks: [],
    taggedVlanMgmt: 'block_all',
    forward: 'customize',
    poeMode: 'auto',
  },
  {
    slug: 'desk-dock',
    controllerName: 'desk-dock',
    nativeNetwork: 'WORK',
    taggedNetworks: ['HOME', 'STORAGE'],
    taggedVlanMgmt: 'custom',
    forward: 'customize',
    poeMode: 'auto',
  },
  {
    slug: 'home-only',
    controllerName: 'home-only',
    nativeNetwork: 'HOME',
    taggedNetworks: [],
    taggedVlanMgmt: 'block_all',
    forward: 'customize',
    poeMode: 'auto',
  },
  {
    slug: 'iot-device',
    controllerName: 'iot-device',
    legacyControllerName: 'iot-device-internet',
    nativeNetwork: 'IOT-INTERNET',
    taggedNetworks: [],
    taggedVlanMgmt: 'block_all',
    forward: 'customize',
    poeMode: 'auto',
  },
  {
    slug: 'mgmt-bridge',
    controllerName: 'mgmt-bridge',
    nativeNetwork: 'MGMT',
    taggedNetworks: ['HOME', 'STORAGE', 'IOT-INTERNET'],
    taggedVlanMgmt: 'custom',
    forward: 'customize',
    poeMode: 'auto',
  },
  {
    slug: 'uplink-downlink',
    controllerName: 'uplink-downlink',
    nativeNetwork: 'Default',
    taggedNetworks: [],
    taggedVlanMgmt: 'auto',
    forward: 'all',
    poeMode: 'auto',
  },
  {
    slug: 'worker',
    controllerName: 'worker',
    legacyControllerName: 'worker-node',
    nativeNetwork: 'INFRA',
    taggedNetworks: ['HOME', 'STORAGE', 'IOT-INTERNET'],
    taggedVlanMgmt: 'custom',
    forward: 'customize',
    poeMode: 'auto',
  },
  {
    slug: 'workstation',
    controllerName: 'workstation',
    nativeNetwork: 'HOME',
    taggedNetworks: ['MGMT', 'STORAGE'],
    taggedVlanMgmt: 'custom',
    forward: 'customize',
    poeMode: 'off',
  },
]

/** Profiles left undeclared so the merge-triggered apply destroys them. */
const pendingRemovalProfileNames = new Set(['Server', 'iot-device-local'])

/**
 * Live profile outside the audited table that stays unmanaged pending an
 * operator ruling; the fail-closed inventory guard tolerates it by name.
 */
const toleratedUnmanagedProfileNames = new Set(['mgmt-only'])

const ignoredProfileNames = new Set([
  ...pendingRemovalProfileNames,
  ...toleratedUnmanagedProfileNames,
])

type SurveyPortProfile = ControllerSurvey['portProfiles'][number]

function profileNameMatches(
  profile: SurveyPortProfile,
  definition: PortProfileDefinition
): boolean {
  return (
    profile.name === definition.controllerName ||
    (definition.legacyControllerName !== undefined &&
      profile.name === definition.legacyControllerName)
  )
}

function requireSurveyPortProfile(
  survey: ControllerSurvey,
  definition: PortProfileDefinition
): SurveyPortProfile {
  const matches = survey.portProfiles.filter((profile) => profileNameMatches(profile, definition))
  const expectedNames =
    definition.legacyControllerName === undefined
      ? JSON.stringify(definition.controllerName)
      : `${JSON.stringify(definition.controllerName)} or ${JSON.stringify(definition.legacyControllerName)}`
  if (matches.length === 0) {
    throw new Error(`UniFi controller has no port profile named ${expectedNames}`)
  }
  if (matches.length > 1) {
    throw new Error(
      `UniFi controller has ${matches.length} port profiles named ${expectedNames}; expected exactly one`
    )
  }
  return matches[0]
}

function acceptedSurveyForwards(definition: PortProfileDefinition): string[] {
  if (definition.forward === 'all') {
    return ['all']
  }
  if (definition.taggedVlanMgmt === 'custom') {
    return ['customize']
  }
  // The controller normalizes an access port's forward from native to
  // customize, so both values are valid survey states: native before the apply
  // and customize after it. The declaration pins customize to stop upstream
  // issue #98's perpetual native/customize diff.
  return ['native', 'customize']
}

function requireSurveyParity(definition: PortProfileDefinition, profile: SurveyPortProfile): void {
  if (profile.nativeNetwork !== definition.nativeNetwork) {
    throw new Error(
      `Port profile "${definition.controllerName}" drift: expected native network "${definition.nativeNetwork}", survey reports ${JSON.stringify(profile.nativeNetwork)}`
    )
  }
  if (profile.poeMode !== definition.poeMode) {
    throw new Error(
      `Port profile "${definition.controllerName}" drift: expected poeMode ${JSON.stringify(definition.poeMode)}, survey reports ${JSON.stringify(profile.poeMode)}`
    )
  }
  if (profile.taggedVlanMgmt !== definition.taggedVlanMgmt) {
    throw new Error(
      `Port profile "${definition.controllerName}" drift: expected taggedVlanMgmt ${JSON.stringify(definition.taggedVlanMgmt)}, survey reports ${JSON.stringify(profile.taggedVlanMgmt)}`
    )
  }
  const accepted = acceptedSurveyForwards(definition)
  if (typeof profile.forward !== 'string' || !accepted.includes(profile.forward)) {
    throw new Error(
      `Port profile "${definition.controllerName}" drift: expected forward ${accepted.map((value) => JSON.stringify(value)).join(' or ')}, survey reports ${JSON.stringify(profile.forward)}`
    )
  }
}

/**
 * Controller networks a customized trunk chooses from: every surveyed network
 * except WAN interfaces. An excluded list is the complement of a profile's
 * native and tagged networks within this pool.
 */
function trunkPoolNames(survey: ControllerSurvey): string[] {
  const names: string[] = []
  for (const network of survey.networks) {
    if (network.purpose === 'wan') {
      continue
    }
    if (typeof network.name !== 'string') {
      throw new Error(
        `UniFi controller reports a network without a name in the trunk pool: ${JSON.stringify(network)}`
      )
    }
    names.push(network.name)
  }
  return names
}

function deriveExcludedNetworkNames(
  definition: PortProfileDefinition,
  poolNames: string[]
): string[] {
  if (!poolNames.includes(definition.nativeNetwork)) {
    throw new Error(
      `Port profile "${definition.controllerName}" native network "${definition.nativeNetwork}" is not in the controller trunk pool ${JSON.stringify(poolNames)}`
    )
  }
  const tagged = new Set(definition.taggedNetworks)
  for (const name of definition.taggedNetworks) {
    if (!poolNames.includes(name)) {
      throw new Error(
        `Port profile "${definition.controllerName}" tagged network "${name}" is not in the controller trunk pool ${JSON.stringify(poolNames)}`
      )
    }
  }
  const excluded = poolNames.filter(
    (name) => name !== definition.nativeNetwork && !tagged.has(name)
  )
  if (excluded.length === 0) {
    throw new Error(
      `Port profile "${definition.controllerName}" derives an empty excluded-network list; expected at least one network outside its native and tagged set`
    )
  }
  return excluded
}

/** Resolve a controller network name to its managed resource id or surveyed id. */
function resolveNetworkId(
  survey: ControllerSurvey,
  networks: Record<string, unifi.Network>,
  controllerName: string
): pulumi.Input<string> {
  const managedDefinition = networkDefinitions.find(
    (definition) => definition.controllerName === controllerName
  )
  if (managedDefinition) {
    const network = networks[managedDefinition.slug]
    if (!network) {
      throw new Error(
        `Declared networks are missing slug "${managedDefinition.slug}" required by port profile network "${controllerName}"`
      )
    }
    return network.id
  }
  const matches = survey.networks.filter((network) => network.name === controllerName)
  if (matches.length !== 1) {
    throw new Error(
      `UniFi controller has ${matches.length} networks named "${controllerName}"; expected exactly one`
    )
  }
  const id = matches[0].id
  if (typeof id !== 'string') {
    throw new Error(
      `UniFi controller reports no id for network "${controllerName}"; cannot reference it from a port profile`
    )
  }
  return id
}

function requireStormctrlRate(
  profile: SurveyPortProfile,
  field: 'stormctrlUcastRate' | 'stormctrlBcastRate' | 'stormctrlMcastRate',
  controllerName: string
): number {
  const value = profile[field]
  if (typeof value !== 'number') {
    throw new Error(
      `UniFi controller reports no ${field} for port profile "${controllerName}"; expected a number`
    )
  }
  return value
}

function optionalEgressRate(
  profile: SurveyPortProfile,
  controllerName: string
): number | undefined {
  const value = profile.egressRateLimitKbps
  if (value === null || value === undefined) {
    return undefined
  }
  if (typeof value !== 'number') {
    throw new Error(
      `UniFi controller reports a non-numeric egressRateLimitKbps for port profile "${controllerName}": ${JSON.stringify(value)}`
    )
  }
  return value
}

/** Fail closed when the controller holds a profile outside the audited set. */
function requireDeclaredProfileInventory(survey: ControllerSurvey): void {
  const declaredNames = new Set<string>()
  for (const definition of portProfileDefinitions) {
    declaredNames.add(definition.controllerName)
    if (definition.legacyControllerName !== undefined) {
      declaredNames.add(definition.legacyControllerName)
    }
  }
  for (const profile of survey.portProfiles) {
    if (typeof profile.name !== 'string') {
      throw new Error(
        `UniFi controller reports a port profile without a name: ${JSON.stringify(profile)}`
      )
    }
    if (declaredNames.has(profile.name) || ignoredProfileNames.has(profile.name)) {
      continue
    }
    throw new Error(
      `UniFi controller has an unmanaged port profile ${JSON.stringify(profile.name)}; only the audited REC-93 profiles are declared (Server and iot-device-local are pending removal; mgmt-only is tolerated pending an operator ruling)`
    )
  }
}

/**
 * REC-93 deletes the VLAN 110 profiles (Server, iot-device-local) and expects
 * no remaining profile to reference VLAN 110 (IOT-LOCAL). The pending removals
 * and tolerated mgmt-only profile are exempt; every other surveyed profile must
 * use another native network, and no declared profile may tag VLAN 110.
 */
function requireNoVlan110References(survey: ControllerSurvey): void {
  const vlan110 = survey.networks.filter((network) => network.vlan === 110)
  if (vlan110.length > 1) {
    throw new Error(
      `UniFi controller has ${vlan110.length} networks on VLAN 110; expected at most one`
    )
  }
  if (vlan110.length === 0) {
    return
  }
  const name = vlan110[0].name
  if (typeof name !== 'string') {
    throw new Error(
      `UniFi controller reports no name for its VLAN 110 network: ${JSON.stringify(vlan110[0])}`
    )
  }
  for (const profile of survey.portProfiles) {
    if (typeof profile.name !== 'string' || ignoredProfileNames.has(profile.name)) {
      continue
    }
    if (profile.nativeNetwork === name) {
      throw new Error(
        `Port profile "${profile.name}" uses VLAN 110 network "${name}" as its native network; REC-93 requires no remaining profile to reference VLAN 110`
      )
    }
  }
  for (const definition of portProfileDefinitions) {
    if (definition.nativeNetwork === name) {
      throw new Error(
        `Port profile "${definition.controllerName}" declares VLAN 110 network "${name}" as its native network; REC-93 requires no declared profile to reference VLAN 110`
      )
    }
    if (definition.taggedNetworks.includes(name)) {
      throw new Error(
        `Port profile "${definition.controllerName}" lists VLAN 110 network "${name}" as tagged; REC-93 requires no declared profile to tag VLAN 110`
      )
    }
  }
}

/**
 * Validate the survey against the REC-93 port-profile table, then declare the
 * nine profiles. Guards run before any resource is declared so a mismatch fails
 * the preview without partial state.
 */
export function declarePortProfiles(
  survey: ControllerSurvey,
  networks: Record<string, unifi.Network>
): unifi.port.Profile[] {
  requireDeclaredProfileInventory(survey)

  const poolNames = trunkPoolNames(survey)
  const prepared = portProfileDefinitions.map((definition) => {
    const profile = requireSurveyPortProfile(survey, definition)
    requireSurveyParity(definition, profile)
    const nativeNetworkconfId = resolveNetworkId(survey, networks, definition.nativeNetwork)
    const excludedNetworkIds =
      definition.taggedVlanMgmt === 'custom'
        ? deriveExcludedNetworkNames(definition, poolNames).map((name) =>
            resolveNetworkId(survey, networks, name)
          )
        : undefined
    return {
      definition,
      nativeNetworkconfId,
      excludedNetworkIds,
      stormctrlUcastRate: requireStormctrlRate(
        profile,
        'stormctrlUcastRate',
        definition.controllerName
      ),
      stormctrlBcastRate: requireStormctrlRate(
        profile,
        'stormctrlBcastRate',
        definition.controllerName
      ),
      stormctrlMcastRate: requireStormctrlRate(
        profile,
        'stormctrlMcastRate',
        definition.controllerName
      ),
      egressRateLimitKbps: optionalEgressRate(profile, definition.controllerName),
    }
  })

  requireNoVlan110References(survey)

  // No protect flag, matching the zones: this declaration renames three
  // imported profiles and trims mgmt-bridge's excluded list in place, so the
  // declaration stays the source of truth and parity fixes remain ordinary
  // preview updates rather than blocked state edits.
  return prepared.map((entry) => {
    const definition = entry.definition
    const args: unifi.port.ProfileArgs = {
      name: definition.controllerName,
      nativeNetworkconfId: entry.nativeNetworkconfId,
      forward: definition.forward,
      taggedVlanMgmt: definition.taggedVlanMgmt,
      poeMode: definition.poeMode,
      stormctrlUcastRate: entry.stormctrlUcastRate,
      stormctrlBcastRate: entry.stormctrlBcastRate,
      stormctrlMcastRate: entry.stormctrlMcastRate,
    }
    if (entry.excludedNetworkIds !== undefined) {
      args.excludedNetworkIds = entry.excludedNetworkIds
    }
    if (entry.egressRateLimitKbps !== undefined) {
      args.egressRateLimitKbps = entry.egressRateLimitKbps
    }
    return new unifi.port.Profile(definition.slug, args, { provider: unifiProvider })
  })
}
