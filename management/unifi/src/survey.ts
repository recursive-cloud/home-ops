import * as https from 'node:https'

interface Site {
  id?: string
  name?: string
  internalReference?: string
  internal_reference?: string
  reference?: string
  [key: string]: unknown
}

interface InfoResponse {
  applicationVersion?: string
}

interface ListResponse {
  data?: Record<string, unknown>[]
}

interface ListPageResponse extends ListResponse {
  totalCount?: number
}

export interface ControllerSurvey {
  networkVersion: string | null
  zoneBasedFirewalling: boolean
  zones: { id: unknown; name: unknown; networks: unknown[] }[]
  networks: {
    id: unknown
    name: unknown
    vlan: unknown
    ipSubnet: unknown
    ipv6InterfaceType: unknown
    ipv6StaticSubnet: unknown
    ipv6PdStart: unknown
    ipv6PdStop: unknown
    purpose: unknown
    dhcpdEnabled: unknown
    ipv6Aliases: unknown
  }[]
  portProfiles: {
    id: unknown
    name: unknown
    opMode: unknown
    poeMode: unknown
    isolation: unknown
    nativeNetwork: unknown
    forward: unknown
    taggedVlanMgmt: unknown
    excludedNetworks: unknown[]
    stormctrlUcastRate: unknown
    stormctrlBcastRate: unknown
    stormctrlMcastRate: unknown
    egressRateLimitKbps: unknown
    dot1xCtrl: unknown
  }[]
  policies: {
    name: unknown
    enabled: unknown
    action: unknown
    allowReturnTraffic: unknown
    sourceZoneName: unknown
    destinationZoneName: unknown
    destinationPorts: number[]
    loggingEnabled: unknown
    protocolName: unknown
    origin: unknown
  }[]
  dnsRecords: Record<string, unknown>[]
  siteId: string
}

const SECRET_KEY = /pass|secret|key|credential/i

// The UniFi controller serves a self-signed TLS certificate; clients must skip
// verification (or use ui.direct) to reach it. Insecure TLS is intentional and
// always enabled.
export const INSECURE_CONTROLLER_TLS = { rejectUnauthorized: false } as const

// The integration API caps list pages at 200 entries regardless of limit, so
// list endpoints must be walked with offset pagination.
export const LIST_PAGE_SIZE = 200
// Bound the walk in case a misbehaving controller reports an enormous or
// shifting totalCount.
const MAX_LIST_PAGES = 1000

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSecrets)
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(key)) {
        continue
      }
      out[key] = stripSecrets(nested)
    }
    return out
  }
  return value
}

function requireUnifiEnv(): { apiUrl: string; apiKey: string } {
  const missing = ['UNIFI_API', 'UNIFI_API_KEY'].filter((name) => !process.env[name])
  if (missing.length > 0) {
    throw new Error(
      `Missing required UniFi environment variables: ${missing.join(', ')} (provided by the Pulumi ESC environment homelab/unifi)`
    )
  }
  return {
    apiUrl: (process.env.UNIFI_API as string).replace(/\/+$/, ''),
    apiKey: process.env.UNIFI_API_KEY as string,
  }
}

export type JsonRequest = (url: string, apiKey: string) => Promise<unknown>
export type JsonGetter = <T>(path: string) => Promise<T>

function httpsJsonRequest(url: string, apiKey: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        headers: {
          'X-API-KEY': apiKey,
          Accept: 'application/json',
        },
        ...INSECURE_CONTROLLER_TLS,
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          const status = response.statusCode ?? 0
          if (status < 200 || status >= 300) {
            reject(new Error(`UniFi controller GET ${url} failed with status ${status}`))
            return
          }
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
            resolve(parsed)
          } catch (error) {
            reject(
              new Error(
                `UniFi controller GET ${url} returned invalid JSON: ${(error as Error).message}`
              )
            )
          }
        })
      }
    )
    request.on('error', reject)
  })
}

/**
 * Build a JSON getter bound to a controller URL and API key. The request
 * implementation is injectable so tests can stub the HTTP layer; responses are
 * stripped of secret-like fields before they reach callers.
 */
export function createJsonGetter(request: JsonRequest, apiUrl: string, apiKey: string): JsonGetter {
  return async <T>(path: string): Promise<T> => {
    const body = await request(`${apiUrl}${path}`, apiKey)
    return stripSecrets(body) as T
  }
}

/**
 * Fetch every page of an integration v1 list endpoint using offset pagination.
 * Pages are concatenated in order; the walk stops when totalCount is missing or
 * not finite, or when offset + returned >= totalCount. An empty page while
 * totalCount still reports rows throws so a truncated walk never passes
 * silently.
 */
export async function fetchPagedList(
  getJson: JsonGetter,
  path: string,
  pageSize: number = LIST_PAGE_SIZE
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = []
  let offset = 0
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const separator = path.includes('?') ? '&' : '?'
    const response = await getJson<ListPageResponse>(
      `${path}${separator}offset=${offset}&limit=${pageSize}`
    )
    const data = Array.isArray(response.data) ? response.data : []
    const totalCount = response.totalCount
    if (data.length === 0) {
      if (typeof totalCount === 'number' && Number.isFinite(totalCount) && offset < totalCount) {
        throw new Error(
          `UniFi controller list walk for ${path} returned an empty page at offset ${offset} with totalCount ${totalCount} remaining; aborting to avoid silent truncation`
        )
      }
      return items
    }
    items.push(...data)
    if (typeof totalCount !== 'number' || !Number.isFinite(totalCount)) {
      return items
    }
    offset += data.length
    if (offset >= totalCount) {
      return items
    }
  }
  throw new Error(
    `UniFi controller list walk for ${path} exceeded MAX_LIST_PAGES (${MAX_LIST_PAGES}) pages; aborting to avoid silent truncation`
  )
}

function isDefaultSite(site: Site): boolean {
  return [site.internalReference, site.internal_reference, site.reference, site.name].some(
    (value) => typeof value === 'string' && value.toLowerCase() === 'default'
  )
}

function records(response: ListResponse): Record<string, unknown>[] {
  return response.data ?? []
}

export function trimNetwork(network: Record<string, unknown>) {
  return {
    id: network._id ?? null,
    name: network.name ?? null,
    vlan: network.vlan ?? null,
    ipSubnet: network.ip_subnet ?? null,
    ipv6InterfaceType: network.ipv6_interface_type ?? null,
    ipv6StaticSubnet: network.ipv6_static_subnet ?? null,
    ipv6PdStart: network.ipv6_pd_start ?? null,
    ipv6PdStop: network.ipv6_pd_stop ?? null,
    purpose: network.purpose ?? null,
    dhcpdEnabled: network.dhcpd_enabled ?? null,
    ipv6Aliases: network.ipv6_aliases ?? null,
  }
}

function networkNameMap(
  networks: Record<string, unknown>[],
  idKey: string = '_id'
): Map<string, unknown> {
  const map = new Map<string, unknown>()
  for (const network of networks) {
    const id = network[idKey]
    if (typeof id === 'string') {
      map.set(id, network.name ?? null)
    }
  }
  return map
}

function resolveName(names: Map<string, unknown>, id: unknown): unknown {
  if (typeof id !== 'string') {
    return null
  }
  return names.get(id) ?? null
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function trimPortProfile(
  profile: Record<string, unknown>,
  networkNames: Map<string, unknown>
) {
  const excluded = Array.isArray(profile.excluded_networkconf_ids)
    ? profile.excluded_networkconf_ids
    : []
  return {
    id: profile._id ?? null,
    name: profile.name ?? null,
    opMode: profile.op_mode ?? null,
    poeMode: profile.poe_mode ?? null,
    isolation: profile.isolation ?? null,
    nativeNetwork: resolveName(networkNames, profile.native_networkconf_id),
    forward: profile.forward ?? null,
    taggedVlanMgmt: profile.tagged_vlan_mgmt ?? null,
    excludedNetworks: excluded.map((id) => resolveName(networkNames, id)),
    stormctrlUcastRate: profile.stormctrl_ucast_rate ?? null,
    stormctrlBcastRate: profile.stormctrl_bcast_rate ?? null,
    stormctrlMcastRate: profile.stormctrl_mcast_rate ?? null,
    egressRateLimitKbps: profile.egress_rate_limit_kbps ?? null,
    dot1xCtrl: profile.dot1x_ctrl ?? null,
  }
}

function destinationPorts(policy: Record<string, unknown>): number[] {
  const trafficFilter = asRecord(asRecord(policy.destination).trafficFilter)
  if (trafficFilter.type !== 'PORT') {
    return []
  }
  const portFilter = asRecord(trafficFilter.portFilter)
  const portItems = Array.isArray(portFilter.items) ? portFilter.items : []
  return portItems
    .map((item) => Number(asRecord(item).value))
    .filter((port) => Number.isFinite(port))
}

function protocolName(policy: Record<string, unknown>): unknown {
  const protocolFilter = asRecord(asRecord(policy.ipProtocolScope).protocolFilter)
  if (protocolFilter.type === 'PRESET') {
    return asRecord(protocolFilter.preset).name ?? 'ALL'
  }
  if (protocolFilter.type === 'NAMED_PROTOCOL') {
    return asRecord(protocolFilter.protocol).name ?? 'ALL'
  }
  return 'ALL'
}

export function trimPolicy(policy: Record<string, unknown>, zoneNames: Map<string, unknown>) {
  const action = asRecord(policy.action)
  const source = asRecord(policy.source)
  const destination = asRecord(policy.destination)
  const metadata = asRecord(policy.metadata)
  return {
    name: policy.name ?? null,
    enabled: policy.enabled ?? null,
    action: action.type ?? null,
    allowReturnTraffic: action.allowReturnTraffic ?? false,
    sourceZoneName: resolveName(zoneNames, source.zoneId),
    destinationZoneName: resolveName(zoneNames, destination.zoneId),
    destinationPorts: destinationPorts(policy),
    loggingEnabled: policy.loggingEnabled ?? null,
    protocolName: protocolName(policy),
    origin: metadata.origin ?? null,
  }
}

function trimDnsRecord(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (key !== 'metadata') {
      out[key] = value
    }
  }
  return out
}

interface SurveySections {
  info: InfoResponse
  zones: Record<string, unknown>[]
  policies: Record<string, unknown>[]
  portProfiles: Record<string, unknown>[]
  networks: Record<string, unknown>[]
  integrationNetworks: Record<string, unknown>[]
  dnsRecords: Record<string, unknown>[]
}

async function resolveSiteId(getJson: JsonGetter): Promise<string> {
  const sitesResponse = await getJson<{ data?: Site[] }>('/proxy/network/integration/v1/sites')
  const sites = sitesResponse.data ?? []
  const site = sites.find(isDefaultSite) ?? sites[0]
  if (!site?.id) {
    throw new Error('UniFi controller returned no sites')
  }
  return site.id
}

async function fetchSurveySections(getJson: JsonGetter, siteId: string): Promise<SurveySections> {
  const sitePath = `/proxy/network/integration/v1/sites/${encodeURIComponent(siteId)}`
  const [
    info,
    zones,
    policies,
    portProfilesResponse,
    networksResponse,
    integrationNetworks,
    dnsRecords,
  ] = await Promise.all([
    getJson<InfoResponse>('/proxy/network/integration/v1/info'),
    fetchPagedList(getJson, `${sitePath}/firewall/zones`),
    fetchPagedList(getJson, `${sitePath}/firewall/policies`),
    getJson<ListResponse>('/proxy/network/api/s/default/rest/portconf'),
    getJson<ListResponse>('/proxy/network/api/s/default/rest/networkconf'),
    fetchPagedList(getJson, `${sitePath}/networks`),
    fetchPagedList(getJson, `${sitePath}/dns/policies`),
  ])
  return {
    info,
    zones,
    policies,
    portProfiles: records(portProfilesResponse),
    networks: records(networksResponse),
    integrationNetworks,
    dnsRecords,
  }
}

function trimZone(zone: Record<string, unknown>, networkNames: Map<string, unknown>) {
  const networkIds = Array.isArray(zone.networkIds) ? zone.networkIds : []
  return {
    id: zone.id ?? null,
    name: zone.name ?? null,
    networks: networkIds.map((id) => resolveName(networkNames, id)),
  }
}

function buildSurvey(sections: SurveySections, siteId: string): ControllerSurvey {
  const networkNames = networkNameMap(sections.networks)
  const zoneNetworkNames = networkNameMap(sections.integrationNetworks, 'id')
  const zoneNames = networkNameMap(sections.zones, 'id')
  return {
    networkVersion: sections.info.applicationVersion ?? null,
    zoneBasedFirewalling: sections.zones.length > 0,
    zones: sections.zones.map((zone) => trimZone(zone, zoneNetworkNames)),
    networks: sections.networks.map(trimNetwork),
    portProfiles: sections.portProfiles.map((profile) => trimPortProfile(profile, networkNames)),
    policies: sections.policies.map((policy) => trimPolicy(policy, zoneNames)),
    dnsRecords: sections.dnsRecords.map(trimDnsRecord),
    siteId,
  }
}

export async function surveyController(
  request: JsonRequest = httpsJsonRequest
): Promise<ControllerSurvey> {
  const { apiUrl, apiKey } = requireUnifiEnv()
  const getJson = createJsonGetter(request, apiUrl, apiKey)
  const siteId = await resolveSiteId(getJson)
  const sections = await fetchSurveySections(getJson, siteId)
  return buildSurvey(sections, siteId)
}
