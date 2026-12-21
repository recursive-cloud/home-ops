import { describe, expect, it } from 'vitest'
import type * as unifi from '@pulumiverse/unifi'
import type { ControllerSurvey } from './survey'
import {
  validateManagementAccessOrdering,
  validateNoUnmanagedPolicies,
  validatePolicyZoneReferences,
  validateRuledPolicies,
  validateZoneMatrix,
} from './zoneGuards'
import {
  policyMatrix,
  zoneMatrix,
  type PolicyMatrixEntry,
  type ZoneMatrixEntry,
} from './zoneMatrix'
import { declareZonesAndPolicies } from './zones'

type SurveyPolicy = ControllerSurvey['policies'][number]

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      deepFreeze(nested)
    }
    Object.freeze(value)
  }
  return value
}

const HOME_WORK_8000: PolicyMatrixEntry = {
  name: 'HOME to WORK TCP 8000',
  sourceZone: 'HOME',
  destinationZone: 'WORK',
  protocol: 'tcp',
  destinationPort: 8000,
}

const HOME_MGMT_22_TEMPORARY: PolicyMatrixEntry = {
  name: 'HOME to MGMT TCP 22 (temporary)',
  sourceZone: 'HOME',
  destinationZone: 'MGMT',
  protocol: 'tcp',
  destinationPort: 22,
  temporary: true,
  logging: true,
}

const MGMT_HOME_ALL: PolicyMatrixEntry = {
  name: 'MGMT to HOME all ports',
  sourceZone: 'MGMT',
  destinationZone: 'HOME',
  protocol: 'all',
}

const SURVEY_FIXTURE: ControllerSurvey = deepFreeze({
  networkVersion: '10.0.0',
  zoneBasedFirewalling: true,
  zones: [],
  networks: [],
  portProfiles: [],
  policies: [],
  dnsRecords: [],
  siteId: 'site-1',
})

const NETWORKS_FIXTURE: Record<string, unifi.Network> = {}
for (const entry of zoneMatrix) {
  NETWORKS_FIXTURE[entry.networkSlug] = {
    id: `network-${entry.networkSlug}`,
  } as unknown as unifi.Network
}
deepFreeze(NETWORKS_FIXTURE)

const NETWORKS_WITHOUT_HOME = deepFreeze(
  Object.fromEntries(
    Object.entries(NETWORKS_FIXTURE).filter(([slug]) => slug !== 'home')
  ) as Record<string, unifi.Network>
)

const POLICY_FIXTURE: SurveyPolicy = deepFreeze({
  name: HOME_WORK_8000.name,
  enabled: true,
  action: 'ALLOW',
  allowReturnTraffic: true,
  sourceZoneName: 'HOME',
  destinationZoneName: 'WORK',
  destinationPorts: [8000],
  loggingEnabled: false,
  protocolName: 'TCP',
  origin: 'USER_DEFINED',
})

function thrownMessage(action: () => unknown): string {
  try {
    action()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('Expected action to throw')
}

describe('validateZoneMatrix', () => {
  it('accepts the survey and returns networks keyed by slug', () => {
    const networks = NETWORKS_FIXTURE
    const survey = {
      ...SURVEY_FIXTURE,
      zones: [{ id: 'zone-mgmt', name: 'MGMT', networks: ['MGMT'] }],
    }

    expect(validateZoneMatrix(survey, networks)).toEqual(networks)
  })

  it('accepts a survey with no existing controller zones', () => {
    const networks = NETWORKS_FIXTURE
    expect(validateZoneMatrix(SURVEY_FIXTURE, networks)).toEqual(networks)
  })

  it('rejects a controller with zone-based firewalling disabled', () => {
    expect(
      thrownMessage(() =>
        validateZoneMatrix({ ...SURVEY_FIXTURE, zoneBasedFirewalling: false }, NETWORKS_FIXTURE)
      )
    ).toBe(
      'UniFi controller has zone-based firewalling disabled; firewall zone and policy resources require it'
    )
  })

  it('rejects duplicate controller zone names', () => {
    const survey = {
      ...SURVEY_FIXTURE,
      zones: [
        { id: 'zone-home-1', name: 'HOME', networks: ['HOME'] },
        { id: 'zone-home-2', name: 'HOME', networks: ['HOME'] },
      ],
    }

    expect(thrownMessage(() => validateZoneMatrix(survey, NETWORKS_FIXTURE))).toBe(
      'UniFi controller has 2 firewall zones named "HOME"; expected at most one'
    )
  })

  it('rejects an existing zone whose member networks differ from the definition', () => {
    const survey = {
      ...SURVEY_FIXTURE,
      zones: [{ id: 'zone-mgmt', name: 'MGMT', networks: ['other'] }],
    }

    expect(thrownMessage(() => validateZoneMatrix(survey, NETWORKS_FIXTURE))).toBe(
      'UniFi controller already has a firewall zone "MGMT" with member networks ["other"]; expected exactly ["MGMT"]. Refusing to declare a duplicate zone.'
    )
  })

  it('rejects a zone matrix entry whose network is not declared', () => {
    expect(thrownMessage(() => validateZoneMatrix(SURVEY_FIXTURE, NETWORKS_WITHOUT_HOME))).toBe(
      'Declared networks are missing slug "home" required by zone "HOME"'
    )
  })

  it('rejects a zone matrix entry with no network definition', () => {
    const unknownEntry: ZoneMatrixEntry = { zone: 'GUEST', networkSlug: 'guest' }

    expect(
      thrownMessage(() => validateZoneMatrix(SURVEY_FIXTURE, NETWORKS_FIXTURE, [unknownEntry]))
    ).toBe('Zone matrix references network slug "guest" which has no network definition')
  })
})

describe('validatePolicyZoneReferences', () => {
  it('accepts the default policy matrix and the builtin Vpn zone', () => {
    expect(() => validatePolicyZoneReferences()).not.toThrow()
    expect(() =>
      validatePolicyZoneReferences([
        {
          name: 'Vpn to MGMT all ports',
          sourceZone: 'Vpn',
          destinationZone: 'MGMT',
          protocol: 'all',
        },
      ])
    ).not.toThrow()
  })

  it('rejects a policy referencing an unknown source zone', () => {
    const entry: PolicyMatrixEntry = {
      name: 'rogue to HOME',
      sourceZone: 'GUEST',
      destinationZone: 'HOME',
      protocol: 'all',
    }

    expect(thrownMessage(() => validatePolicyZoneReferences([entry]))).toBe(
      'Policy "rogue to HOME" references source zone "GUEST" which is not in zoneMatrix or builtinZoneNames'
    )
  })

  it('rejects a policy referencing an unknown destination zone', () => {
    const entry: PolicyMatrixEntry = {
      name: 'HOME to rogue',
      sourceZone: 'HOME',
      destinationZone: 'GUEST',
      protocol: 'all',
    }

    expect(thrownMessage(() => validatePolicyZoneReferences([entry]))).toBe(
      'Policy "HOME to rogue" references destination zone "GUEST" which is not in zoneMatrix or builtinZoneNames'
    )
  })
})

describe('validateManagementAccessOrdering', () => {
  it('accepts the default policy matrix', () => {
    expect(() => validateManagementAccessOrdering()).not.toThrow()
  })

  it('accepts every management-restoring policy before the non-management policies', () => {
    expect(() =>
      validateManagementAccessOrdering([
        {
          name: 'Vpn to MGMT all ports',
          sourceZone: 'Vpn',
          destinationZone: 'MGMT',
          protocol: 'all',
        },
        {
          name: 'HOME to CCTV all ports',
          sourceZone: 'HOME',
          destinationZone: 'CCTV',
          protocol: 'all',
        },
      ])
    ).not.toThrow()
  })

  it('rejects a management policy listed after a non-management policy', () => {
    const entries: PolicyMatrixEntry[] = [
      {
        name: 'HOME to CCTV all ports',
        sourceZone: 'HOME',
        destinationZone: 'CCTV',
        protocol: 'all',
      },
      MGMT_HOME_ALL,
    ]

    expect(thrownMessage(() => validateManagementAccessOrdering(entries))).toBe(
      'policyMatrix must list every management-restoring policy (MGMT source and Vpn to MGMT) before all other policies so dependsOn covers them'
    )
  })

  it('rejects the Vpn to MGMT fallback listed after a non-management policy', () => {
    const entries: PolicyMatrixEntry[] = [
      {
        name: 'HOME to CCTV all ports',
        sourceZone: 'HOME',
        destinationZone: 'CCTV',
        protocol: 'all',
      },
      {
        name: 'Vpn to MGMT all ports',
        sourceZone: 'Vpn',
        destinationZone: 'MGMT',
        protocol: 'all',
      },
    ]

    expect(thrownMessage(() => validateManagementAccessOrdering(entries))).toBe(
      'policyMatrix must list every management-restoring policy (MGMT source and Vpn to MGMT) before all other policies so dependsOn covers them'
    )
  })
})

describe('validateRuledPolicies', () => {
  function drift(overrides: Partial<SurveyPolicy>): string {
    return thrownMessage(() =>
      validateRuledPolicies(
        { ...SURVEY_FIXTURE, policies: [{ ...POLICY_FIXTURE, ...overrides }] },
        [HOME_WORK_8000]
      )
    )
  }

  it('accepts the default policy matrix with no matching controller policies', () => {
    expect(() => validateRuledPolicies(SURVEY_FIXTURE)).not.toThrow()
    expect(policyMatrix.length).toBeGreaterThan(0)
  })

  it('accepts a matching, non-drifted controller policy', () => {
    expect(() =>
      validateRuledPolicies({ ...SURVEY_FIXTURE, policies: [POLICY_FIXTURE] }, [HOME_WORK_8000])
    ).not.toThrow()
  })

  it('accepts lowercase protocol names on the controller', () => {
    expect(() =>
      validateRuledPolicies(
        { ...SURVEY_FIXTURE, policies: [{ ...POLICY_FIXTURE, protocolName: 'tcp' }] },
        [HOME_WORK_8000]
      )
    ).not.toThrow()
  })

  it('accepts an all-ports policy with no destination ports', () => {
    const policy: SurveyPolicy = {
      ...POLICY_FIXTURE,
      name: MGMT_HOME_ALL.name,
      sourceZoneName: 'MGMT',
      destinationZoneName: 'HOME',
      destinationPorts: [],
      protocolName: 'ALL',
    }

    expect(() =>
      validateRuledPolicies({ ...SURVEY_FIXTURE, policies: [policy] }, [MGMT_HOME_ALL])
    ).not.toThrow()
  })

  it('rejects duplicate controller policy names', () => {
    const survey = { ...SURVEY_FIXTURE, policies: [POLICY_FIXTURE, POLICY_FIXTURE] }

    expect(thrownMessage(() => validateRuledPolicies(survey, [HOME_WORK_8000]))).toBe(
      'UniFi controller has 2 firewall policies named "HOME to WORK TCP 8000"; expected at most one'
    )
  })

  it('rejects a disabled policy', () => {
    expect(drift({ enabled: false })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected enabled true, survey reports false'
    )
  })

  it('rejects a policy whose action is not ALLOW', () => {
    expect(drift({ action: 'BLOCK' })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected action ALLOW, survey reports BLOCK'
    )
  })

  it('rejects a policy without allowReturnTraffic', () => {
    expect(drift({ allowReturnTraffic: false })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected allowReturnTraffic true, survey reports false'
    )
  })

  it('rejects unexpected logging on a policy', () => {
    expect(drift({ loggingEnabled: true })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected loggingEnabled false, survey reports true'
    )
  })

  it('rejects missing logging on a temporary policy', () => {
    const policy: SurveyPolicy = {
      ...POLICY_FIXTURE,
      name: HOME_MGMT_22_TEMPORARY.name,
      destinationZoneName: 'MGMT',
      destinationPorts: [22],
      loggingEnabled: false,
    }

    expect(
      thrownMessage(() =>
        validateRuledPolicies({ ...SURVEY_FIXTURE, policies: [policy] }, [HOME_MGMT_22_TEMPORARY])
      )
    ).toBe(
      'Firewall policy "HOME to MGMT TCP 22 (temporary)" drift: expected loggingEnabled true, survey reports false'
    )
  })

  it('rejects mismatched destination ports', () => {
    expect(drift({ destinationPorts: [8001] })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected destination ports [8000], survey reports [8001]'
    )
    expect(drift({ destinationPorts: [] })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected destination ports [8000], survey reports []'
    )
  })

  it('rejects a mismatched source zone', () => {
    expect(drift({ sourceZoneName: 'CCTV' })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected source zone "HOME", survey reports "CCTV"'
    )
  })

  it('rejects a mismatched destination zone', () => {
    expect(drift({ destinationZoneName: 'CCTV' })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected destination zone "WORK", survey reports "CCTV"'
    )
  })

  it('rejects a recognized protocol that does not match the rule', () => {
    expect(drift({ protocolName: 'ALL' })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected protocol tcp, survey reports "ALL"'
    )
  })

  it('normalizes TCP_UDP and rejects it against a tcp rule', () => {
    expect(drift({ protocolName: 'TCP_UDP' })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: expected protocol tcp, survey reports "TCP_UDP"'
    )
  })

  it('rejects an unrecognized protocol', () => {
    expect(drift({ protocolName: 'SCTP' })).toBe(
      'Firewall policy "HOME to WORK TCP 8000" drift: unrecognized protocol "SCTP"'
    )
  })
})

describe('validateNoUnmanagedPolicies', () => {
  it('accepts ruled policy names', () => {
    const survey = { ...SURVEY_FIXTURE, policies: [POLICY_FIXTURE] }
    expect(() => validateNoUnmanagedPolicies(survey)).not.toThrow()
  })

  it('skips SYSTEM_DEFINED and DERIVED policies outside the ruling', () => {
    const survey = {
      ...SURVEY_FIXTURE,
      policies: [
        { ...POLICY_FIXTURE, name: 'system default allow', origin: 'SYSTEM_DEFINED' },
        { ...POLICY_FIXTURE, name: 'derived return traffic', origin: 'DERIVED' },
      ],
    }

    expect(() => validateNoUnmanagedPolicies(survey, [HOME_WORK_8000])).not.toThrow()
  })

  it('rejects an unmanaged USER_DEFINED policy', () => {
    const survey = {
      ...SURVEY_FIXTURE,
      policies: [{ ...POLICY_FIXTURE, name: 'rogue allow', origin: 'USER_DEFINED' }],
    }

    expect(thrownMessage(() => validateNoUnmanagedPolicies(survey, [HOME_WORK_8000]))).toBe(
      'UniFi controller has an unmanaged firewall policy "rogue allow" (origin "USER_DEFINED"); only the ruled zone policies are declared'
    )
  })
})

describe('declareZonesAndPolicies', () => {
  it('runs the survey guards before declaring resources', () => {
    expect(
      thrownMessage(() =>
        declareZonesAndPolicies({ ...SURVEY_FIXTURE, zoneBasedFirewalling: false }, {})
      )
    ).toBe(
      'UniFi controller has zone-based firewalling disabled; firewall zone and policy resources require it'
    )
    expect(
      thrownMessage(() => declareZonesAndPolicies(SURVEY_FIXTURE, NETWORKS_WITHOUT_HOME))
    ).toBe('Declared networks are missing slug "home" required by zone "HOME"')
  })

  it('runs the policy drift guard before declaring resources', () => {
    const survey = {
      ...SURVEY_FIXTURE,
      policies: [{ ...POLICY_FIXTURE, name: MGMT_HOME_ALL.name, action: 'BLOCK' }],
    }

    expect(thrownMessage(() => declareZonesAndPolicies(survey, NETWORKS_FIXTURE))).toBe(
      'Firewall policy "MGMT to HOME all ports" drift: expected action ALLOW, survey reports BLOCK'
    )
  })
})
