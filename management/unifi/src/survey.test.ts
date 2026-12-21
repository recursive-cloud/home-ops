import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createJsonGetter,
  fetchPagedList,
  surveyController,
  trimNetwork,
  trimPolicy,
  trimPortProfile,
  type JsonRequest,
} from './survey'

afterEach(() => {
  vi.unstubAllEnvs()
})

const API_URL = 'https://controller.example.test'
const API_KEY = 'test-key'
const POLICIES_PATH = '/proxy/network/integration/v1/sites/site-1/firewall/policies'

interface Page {
  data: Record<string, unknown>[]
  totalCount?: number
}

function clientForPages(pages: Page[]) {
  const requests: { url: string; apiKey: string }[] = []
  const getJson = createJsonGetter(
    async (url, apiKey) => {
      requests.push({ url, apiKey })
      const page = pages[Math.min(requests.length - 1, pages.length - 1)]
      return {
        data: page.data,
        ...(page.totalCount === undefined ? {} : { totalCount: page.totalCount }),
      }
    },
    API_URL,
    API_KEY
  )
  return { requests, getJson }
}

describe('createJsonGetter', () => {
  it('joins the controller URL, passes the API key, and strips secret fields', async () => {
    const calls: string[] = []
    const getJson = createJsonGetter(
      async (url, apiKey) => {
        calls.push(`${url} ${apiKey}`)
        return {
          apiKey: 'leaked',
          data: [{ name: 'ok', password: 'leaked', credential: 'leaked' }],
        }
      },
      API_URL,
      API_KEY
    )

    const response = await getJson<{ data: { name: string }[] }>(
      '/proxy/network/integration/v1/info'
    )

    expect(calls).toEqual([`${API_URL}/proxy/network/integration/v1/info ${API_KEY}`])
    expect(response).toEqual({ data: [{ name: 'ok' }] })
  })
})

describe('fetchPagedList', () => {
  it('stops after one page when totalCount equals the returned count', async () => {
    const items = [{ id: 'policy-0' }, { id: 'policy-1' }]
    const { requests, getJson } = clientForPages([{ data: items, totalCount: items.length }])

    const result = await fetchPagedList(getJson, POLICIES_PATH)

    expect(result).toEqual(items)
    expect(requests).toEqual([
      { url: `${API_URL}${POLICIES_PATH}?offset=0&limit=200`, apiKey: API_KEY },
    ])
  })

  it('follows offset pagination until totalCount and preserves order', async () => {
    const pageOne = Array.from({ length: 200 }, (_, index) => ({ id: `policy-${index}` }))
    const pageTwo = Array.from({ length: 86 }, (_, index) => ({ id: `policy-${200 + index}` }))
    const { requests, getJson } = clientForPages([
      { data: pageOne, totalCount: 286 },
      { data: pageTwo, totalCount: 286 },
    ])

    const result = await fetchPagedList(getJson, POLICIES_PATH)

    expect(requests.map((request) => request.url)).toEqual([
      `${API_URL}${POLICIES_PATH}?offset=0&limit=200`,
      `${API_URL}${POLICIES_PATH}?offset=200&limit=200`,
    ])
    expect(result).toHaveLength(286)
    expect(result.map((item) => item.id)).toEqual([...pageOne, ...pageTwo].map((item) => item.id))
  })

  it('stops after the first page when totalCount is missing', async () => {
    const items = [{ id: 'policy-0' }]
    const { requests, getJson } = clientForPages([{ data: items }])

    const result = await fetchPagedList(getJson, POLICIES_PATH)

    expect(result).toEqual(items)
    expect(requests).toHaveLength(1)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'stops after the first page when totalCount is not finite (%s)',
    async (totalCount) => {
      const items = [{ id: 'policy-0' }]
      const { requests, getJson } = clientForPages([{ data: items, totalCount }])

      const result = await fetchPagedList(getJson, POLICIES_PATH)

      expect(result).toEqual(items)
      expect(requests).toHaveLength(1)
    }
  )

  it('throws when the first page is empty despite totalCount reporting rows', async () => {
    const { requests, getJson } = clientForPages([{ data: [], totalCount: 286 }])

    await expect(fetchPagedList(getJson, POLICIES_PATH)).rejects.toThrow(
      `UniFi controller list walk for ${POLICIES_PATH} returned an empty page at offset 0 with totalCount 286 remaining; aborting to avoid silent truncation`
    )
    expect(requests).toHaveLength(1)
  })

  it('returns no items when the first page is empty and totalCount is zero', async () => {
    const { requests, getJson } = clientForPages([{ data: [], totalCount: 0 }])

    const result = await fetchPagedList(getJson, POLICIES_PATH)

    expect(result).toEqual([])
    expect(requests).toHaveLength(1)
  })

  it('returns no items when the first page is empty and totalCount is absent', async () => {
    const { requests, getJson } = clientForPages([{ data: [] }])

    const result = await fetchPagedList(getJson, POLICIES_PATH)

    expect(result).toEqual([])
    expect(requests).toHaveLength(1)
  })

  it('throws when a later page returns no items despite a larger totalCount', async () => {
    const pageOne = Array.from({ length: 200 }, (_, index) => ({ id: `policy-${index}` }))
    const { requests, getJson } = clientForPages([
      { data: pageOne, totalCount: 400 },
      { data: [], totalCount: 400 },
    ])

    await expect(fetchPagedList(getJson, POLICIES_PATH)).rejects.toThrow(
      `UniFi controller list walk for ${POLICIES_PATH} returned an empty page at offset 200 with totalCount 400 remaining; aborting to avoid silent truncation`
    )
    expect(requests.map((request) => request.url)).toEqual([
      `${API_URL}${POLICIES_PATH}?offset=0&limit=200`,
      `${API_URL}${POLICIES_PATH}?offset=200&limit=200`,
    ])
  })

  it('returns collected items when a later page is empty and totalCount no longer reports rows', async () => {
    const pageOne = Array.from({ length: 200 }, (_, index) => ({ id: `policy-${index}` }))
    const { getJson } = clientForPages([
      { data: pageOne, totalCount: 400 },
      { data: [], totalCount: 200 },
    ])

    const result = await fetchPagedList(getJson, POLICIES_PATH)

    expect(result).toEqual(pageOne)
  })

  it('advances the offset by the number of items returned for short pages', async () => {
    const pageOne = Array.from({ length: 50 }, (_, index) => ({ id: `policy-${index}` }))
    const pageTwo = Array.from({ length: 70 }, (_, index) => ({ id: `policy-${50 + index}` }))
    const { requests, getJson } = clientForPages([
      { data: pageOne, totalCount: 120 },
      { data: pageTwo, totalCount: 120 },
    ])

    const result = await fetchPagedList(getJson, POLICIES_PATH)

    expect(requests.map((request) => request.url)).toEqual([
      `${API_URL}${POLICIES_PATH}?offset=0&limit=200`,
      `${API_URL}${POLICIES_PATH}?offset=50&limit=200`,
    ])
    expect(result.map((item) => item.id)).toEqual([...pageOne, ...pageTwo].map((item) => item.id))
  })

  it('appends pagination parameters to a path that already has a query string', async () => {
    const { requests, getJson } = clientForPages([{ data: [], totalCount: 0 }])

    await fetchPagedList(getJson, '/proxy/network/integration/v1/sites/site-1/networks?foo=bar')

    expect(requests.map((request) => request.url)).toEqual([
      `${API_URL}/proxy/network/integration/v1/sites/site-1/networks?foo=bar&offset=0&limit=200`,
    ])
  })

  it('throws when the walk exhausts MAX_LIST_PAGES without finishing', async () => {
    const requests: string[] = []
    const getJson = createJsonGetter(
      async (url) => {
        requests.push(url)
        return {
          data: [{ id: `policy-${requests.length}` }],
          totalCount: Number.MAX_SAFE_INTEGER,
        }
      },
      API_URL,
      API_KEY
    )

    await expect(fetchPagedList(getJson, POLICIES_PATH, 1)).rejects.toThrow(
      `UniFi controller list walk for ${POLICIES_PATH} exceeded MAX_LIST_PAGES (1000) pages; aborting to avoid silent truncation`
    )
    expect(requests).toHaveLength(1000)
  })
})

describe('trimNetwork', () => {
  it('maps networkconf fields', () => {
    const network = {
      _id: 'net-mgmt',
      name: 'MGMT',
      vlan: 10,
      ip_subnet: '192.168.10.1/24',
      ipv6_interface_type: 'pd',
      ipv6_static_subnet: '',
      ipv6_pd_start: '::2',
      ipv6_pd_stop: '::7d1',
      purpose: 'corporate',
      dhcpd_enabled: true,
      ipv6_aliases: ['fd00:0:0:10::/64'],
    }

    expect(trimNetwork(network)).toEqual({
      id: 'net-mgmt',
      name: 'MGMT',
      vlan: 10,
      ipSubnet: '192.168.10.1/24',
      ipv6InterfaceType: 'pd',
      ipv6StaticSubnet: '',
      ipv6PdStart: '::2',
      ipv6PdStop: '::7d1',
      purpose: 'corporate',
      dhcpdEnabled: true,
      ipv6Aliases: ['fd00:0:0:10::/64'],
    })
  })

  it('falls back to null for missing fields', () => {
    expect(trimNetwork({})).toEqual({
      id: null,
      name: null,
      vlan: null,
      ipSubnet: null,
      ipv6InterfaceType: null,
      ipv6StaticSubnet: null,
      ipv6PdStart: null,
      ipv6PdStop: null,
      purpose: null,
      dhcpdEnabled: null,
      ipv6Aliases: null,
    })
  })
})

describe('trimPortProfile', () => {
  const networkNames = new Map<string, unknown>([
    ['net-default', 'Default'],
    ['net-mgmt', 'MGMT'],
    ['net-cctv', 'CCTV'],
  ])

  it('maps profile fields and resolves network ids', () => {
    const profile = {
      _id: 'profile-mgmt-bridge',
      name: 'mgmt-bridge',
      op_mode: 'switch',
      poe_mode: 'auto',
      isolation: false,
      native_networkconf_id: 'net-mgmt',
      forward: 'native',
      tagged_vlan_mgmt: 'auto',
      excluded_networkconf_ids: ['net-default', 'net-cctv', 'net-unknown'],
      stormctrl_ucast_rate: 100,
      stormctrl_bcast_rate: 100,
      stormctrl_mcast_rate: 100,
      egress_rate_limit_kbps: 100,
      dot1x_ctrl: 'force_authorized',
    }

    expect(trimPortProfile(profile, networkNames)).toEqual({
      id: 'profile-mgmt-bridge',
      name: 'mgmt-bridge',
      opMode: 'switch',
      poeMode: 'auto',
      isolation: false,
      nativeNetwork: 'MGMT',
      forward: 'native',
      taggedVlanMgmt: 'auto',
      excludedNetworks: ['Default', 'CCTV', null],
      stormctrlUcastRate: 100,
      stormctrlBcastRate: 100,
      stormctrlMcastRate: 100,
      egressRateLimitKbps: 100,
      dot1xCtrl: 'force_authorized',
    })
  })

  it('defaults missing fields and non-array excluded ids', () => {
    expect(trimPortProfile({ excluded_networkconf_ids: 'net-mgmt' }, networkNames)).toEqual({
      id: null,
      name: null,
      opMode: null,
      poeMode: null,
      isolation: null,
      nativeNetwork: null,
      forward: null,
      taggedVlanMgmt: null,
      excludedNetworks: [],
      stormctrlUcastRate: null,
      stormctrlBcastRate: null,
      stormctrlMcastRate: null,
      egressRateLimitKbps: null,
      dot1xCtrl: null,
    })
  })
})

describe('trimPolicy', () => {
  const zoneNames = new Map<string, unknown>([
    ['zone-home', 'HOME'],
    ['zone-work', 'WORK'],
  ])

  it('extracts PORT traffic filter ports and a PRESET protocol', () => {
    const policy = {
      name: 'HOME to WORK 8000',
      enabled: true,
      action: { type: 'ALLOW', allowReturnTraffic: true },
      source: { zoneId: 'zone-home' },
      destination: {
        zoneId: 'zone-work',
        trafficFilter: {
          type: 'PORT',
          portFilter: {
            items: [{ value: '8000' }, { value: 24800 }, { value: 'not-a-port' }],
          },
        },
      },
      loggingEnabled: true,
      ipProtocolScope: {
        protocolFilter: { type: 'PRESET', preset: { name: 'HTTP' } },
      },
      metadata: { origin: 'USER_DEFINED' },
    }

    expect(trimPolicy(policy, zoneNames)).toEqual({
      name: 'HOME to WORK 8000',
      enabled: true,
      action: 'ALLOW',
      allowReturnTraffic: true,
      sourceZoneName: 'HOME',
      destinationZoneName: 'WORK',
      destinationPorts: [8000, 24800],
      loggingEnabled: true,
      protocolName: 'HTTP',
      origin: 'USER_DEFINED',
    })
  })

  it('resolves a NAMED_PROTOCOL protocol name', () => {
    const policy = {
      ipProtocolScope: {
        protocolFilter: { type: 'NAMED_PROTOCOL', protocol: { name: 'HTTPS' } },
      },
    }

    expect(trimPolicy(policy, zoneNames).protocolName).toBe('HTTPS')
  })

  it('defaults PRESET and NAMED_PROTOCOL names to ALL when absent', () => {
    expect(
      trimPolicy({ ipProtocolScope: { protocolFilter: { type: 'PRESET' } } }, zoneNames)
        .protocolName
    ).toBe('ALL')
    expect(
      trimPolicy({ ipProtocolScope: { protocolFilter: { type: 'NAMED_PROTOCOL' } } }, zoneNames)
        .protocolName
    ).toBe('ALL')
  })

  it('ignores port filter items unless trafficFilter type is PORT', () => {
    const policy = {
      destination: {
        trafficFilter: {
          type: 'IP',
          portFilter: { items: [{ value: 443 }] },
        },
      },
    }

    expect(trimPolicy(policy, zoneNames).destinationPorts).toEqual([])
  })

  it('defaults missing fields', () => {
    expect(trimPolicy({}, zoneNames)).toEqual({
      name: null,
      enabled: null,
      action: null,
      allowReturnTraffic: false,
      sourceZoneName: null,
      destinationZoneName: null,
      destinationPorts: [],
      loggingEnabled: null,
      protocolName: 'ALL',
      origin: null,
    })
  })
})

describe('surveyController', () => {
  it('paginates integration v1 lists and leaves REST list endpoints unpaged', async () => {
    vi.stubEnv('UNIFI_API', API_URL)
    vi.stubEnv('UNIFI_API_KEY', API_KEY)

    const integrationTotalCount = 286
    const requests: string[] = []
    const request: JsonRequest = (url, apiKey) => {
      if (apiKey !== API_KEY) {
        throw new Error(`Unexpected API key: ${apiKey}`)
      }
      requests.push(url)
      const parsed = new URL(url)
      const path = parsed.pathname
      if (path === '/proxy/network/integration/v1/sites') {
        return Promise.resolve({ data: [{ id: 'site-1', name: 'default' }] })
      }
      if (path === '/proxy/network/integration/v1/info') {
        return Promise.resolve({ applicationVersion: '11.1.61' })
      }
      if (path === '/proxy/network/api/s/default/rest/portconf') {
        return Promise.resolve({ data: [{ _id: 'portconf-1', name: 'All' }] })
      }
      if (path === '/proxy/network/api/s/default/rest/networkconf') {
        return Promise.resolve({ data: [{ _id: 'network-1', name: 'Default' }] })
      }
      if (path.startsWith('/proxy/network/integration/v1/sites/site-1/')) {
        const offset = Number(parsed.searchParams.get('offset'))
        const limit = Number(parsed.searchParams.get('limit'))
        const count = Math.max(0, Math.min(limit, integrationTotalCount - offset))
        const data = Array.from({ length: count }, (_, index) => ({
          id: `${path}-${offset + index}`,
          name: `item-${offset + index}`,
        }))
        return Promise.resolve({ data, totalCount: integrationTotalCount })
      }
      throw new Error(`Unexpected request URL: ${url}`)
    }

    const survey = await surveyController(request)

    const sitePath = `${API_URL}/proxy/network/integration/v1/sites/site-1`
    expect(requests).toEqual([
      `${API_URL}/proxy/network/integration/v1/sites`,
      `${API_URL}/proxy/network/integration/v1/info`,
      `${sitePath}/firewall/zones?offset=0&limit=200`,
      `${sitePath}/firewall/policies?offset=0&limit=200`,
      `${API_URL}/proxy/network/api/s/default/rest/portconf`,
      `${API_URL}/proxy/network/api/s/default/rest/networkconf`,
      `${sitePath}/networks?offset=0&limit=200`,
      `${sitePath}/dns/policies?offset=0&limit=200`,
      `${sitePath}/firewall/zones?offset=200&limit=200`,
      `${sitePath}/firewall/policies?offset=200&limit=200`,
      `${sitePath}/networks?offset=200&limit=200`,
      `${sitePath}/dns/policies?offset=200&limit=200`,
    ])
    expect(survey.siteId).toBe('site-1')
    expect(survey.networkVersion).toBe('11.1.61')
    expect(survey.zones).toHaveLength(integrationTotalCount)
    expect(survey.policies).toHaveLength(integrationTotalCount)
    expect(survey.dnsRecords).toHaveLength(integrationTotalCount)
    expect(survey.networks).toHaveLength(1)
    expect(survey.portProfiles).toHaveLength(1)
  })
})
