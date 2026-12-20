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

const SECRET_KEY = /pass|secret|key|credential/i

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

function getJson<T>(apiUrl: string, apiKey: string, path: string): Promise<T> {
  const url = `${apiUrl}${path}`
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        headers: {
          'X-API-KEY': apiKey,
          Accept: 'application/json',
        },
        rejectUnauthorized: false,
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
            resolve(stripSecrets(parsed) as T)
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

function isDefaultSite(site: Site): boolean {
  return [site.internalReference, site.internal_reference, site.reference, site.name].some(
    (value) => typeof value === 'string' && value.toLowerCase() === 'default'
  )
}

function records(response: ListResponse): Record<string, unknown>[] {
  return response.data ?? []
}

function trimNetwork(network: Record<string, unknown>) {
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

function trimPortProfile(profile: Record<string, unknown>, networkNames: Map<string, unknown>) {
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

function trimPolicy(policy: Record<string, unknown>, zoneNames: Map<string, unknown>) {
  const action = asRecord(policy.action)
  const source = asRecord(policy.source)
  const destination = asRecord(policy.destination)
  const trafficFilter = asRecord(destination.trafficFilter)
  const portFilter = asRecord(trafficFilter.portFilter)
  const portItems = Array.isArray(portFilter.items) ? portFilter.items : []
  const destinationPorts =
    trafficFilter.type === 'PORT'
      ? portItems
          .map((item) => Number(asRecord(item).value))
          .filter((port) => Number.isFinite(port))
      : []
  const metadata = asRecord(policy.metadata)
  const protocolFilter = asRecord(asRecord(policy.ipProtocolScope).protocolFilter)
  let protocolName: unknown = 'ALL'
  if (protocolFilter.type === 'PRESET') {
    protocolName = asRecord(protocolFilter.preset).name ?? 'ALL'
  } else if (protocolFilter.type === 'NAMED_PROTOCOL') {
    protocolName = asRecord(protocolFilter.protocol).name ?? 'ALL'
  }
  return {
    name: policy.name ?? null,
    enabled: policy.enabled ?? null,
    action: action.type ?? null,
    allowReturnTraffic: action.allowReturnTraffic ?? false,
    sourceZoneName: resolveName(zoneNames, source.zoneId),
    destinationZoneName: resolveName(zoneNames, destination.zoneId),
    destinationPorts,
    loggingEnabled: policy.loggingEnabled ?? null,
    protocolName,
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

export async function surveyController(): Promise<ControllerSurvey> {
  const { apiUrl, apiKey } = requireUnifiEnv()

  const sitesResponse = await getJson<{ data?: Site[] }>(
    apiUrl,
    apiKey,
    '/proxy/network/integration/v1/sites'
  )
  const sites = sitesResponse.data ?? []
  const site = sites.find(isDefaultSite) ?? sites[0]
  if (!site?.id) {
    throw new Error('UniFi controller returned no sites')
  }
  const siteId = site.id

  const [
    info,
    zonesResponse,
    policiesResponse,
    portProfilesResponse,
    networksResponse,
    integrationNetworksResponse,
    dnsRecordsResponse,
  ] = await Promise.all([
    getJson<InfoResponse>(apiUrl, apiKey, '/proxy/network/integration/v1/info'),
    getJson<ListResponse>(
      apiUrl,
      apiKey,
      `/proxy/network/integration/v1/sites/${encodeURIComponent(siteId)}/firewall/zones`
    ),
    getJson<ListResponse>(
      apiUrl,
      apiKey,
      `/proxy/network/integration/v1/sites/${encodeURIComponent(siteId)}/firewall/policies?limit=1000`
    ),
    getJson<ListResponse>(apiUrl, apiKey, '/proxy/network/api/s/default/rest/portconf'),
    getJson<ListResponse>(apiUrl, apiKey, '/proxy/network/api/s/default/rest/networkconf'),
    getJson<ListResponse>(
      apiUrl,
      apiKey,
      `/proxy/network/integration/v1/sites/${encodeURIComponent(siteId)}/networks?limit=200`
    ),
    getJson<ListResponse>(
      apiUrl,
      apiKey,
      `/proxy/network/integration/v1/sites/${encodeURIComponent(siteId)}/dns/policies?limit=200`
    ),
  ])

  const networkRecords = records(networksResponse)
  const networkNames = networkNameMap(networkRecords)
  const zoneNetworkNames = networkNameMap(records(integrationNetworksResponse), 'id')
  const zoneRecords = records(zonesResponse)
  const zoneNames = networkNameMap(zoneRecords, 'id')

  return {
    networkVersion: info.applicationVersion ?? null,
    zoneBasedFirewalling: zoneRecords.length > 0,
    zones: zoneRecords.map((zone) => {
      const networkIds = Array.isArray(zone.networkIds) ? zone.networkIds : []
      return {
        id: zone.id ?? null,
        name: zone.name ?? null,
        networks: networkIds.map((id) => resolveName(zoneNetworkNames, id)),
      }
    }),
    networks: networkRecords.map(trimNetwork),
    portProfiles: records(portProfilesResponse).map((profile) =>
      trimPortProfile(profile, networkNames)
    ),
    policies: records(policiesResponse).map((policy) => trimPolicy(policy, zoneNames)),
    dnsRecords: records(dnsRecordsResponse).map(trimDnsRecord),
    siteId,
  }
}
