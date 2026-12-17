interface NetboxListResponse {
  count?: number
  results?: Record<string, unknown>[]
}

export interface NetboxPrefixVlan {
  id?: number
  vid?: number
  name?: string
}

interface NetboxPrefix {
  id?: number
  prefix?: string
  site?: unknown
  vlan?: NetboxPrefixVlan | number | null
  status?: unknown
  description?: string
}

interface NetboxVlan {
  id?: number
  vid?: number
  name?: string
  site?: unknown
  status?: unknown
  description?: string
}

export interface NetboxTrimmedPrefix {
  id: number | null
  prefix: string | null
  site: unknown
  vlan: NetboxPrefixVlan | number | null
  status: unknown
  description: string | null
}

export interface NetboxTrimmedVlan {
  id: number | null
  vid: number | null
  name: string | null
  site: unknown
  status: unknown
  description: string | null
}

export interface NetboxNetworks {
  url: string
  prefixes: NetboxTrimmedPrefix[]
  vlans: NetboxTrimmedVlan[]
}

export interface ResolvedNetboxNetwork {
  vlanId: number
  ipv4Prefix: string
  ipv6UlaPrefix: string | null
}

function requireNetboxEnv(): { url: string; token: string } {
  const missing = ['NETBOX_URL', 'NETBOX_TOKEN'].filter((name) => !process.env[name])
  if (missing.length > 0) {
    throw new Error(`Missing required NetBox environment variables: ${missing.join(', ')}`)
  }
  return {
    url: (process.env.NETBOX_URL as string).replace(/\/+$/, ''),
    token: process.env.NETBOX_TOKEN as string,
  }
}

async function getResults(
  url: string,
  token: string,
  path: string
): Promise<Record<string, unknown>[]> {
  const target = `${url}${path}`
  const response = await fetch(target, {
    headers: {
      Authorization: `Token ${token}`,
      Accept: 'application/json',
    },
  })
  if (!response.ok) {
    throw new Error(`NetBox GET ${target} failed with status ${response.status}`)
  }
  const body = (await response.json()) as NetboxListResponse
  return body.results ?? []
}

function trimPrefix(prefix: NetboxPrefix): NetboxTrimmedPrefix {
  return {
    id: prefix.id ?? null,
    prefix: prefix.prefix ?? null,
    site: prefix.site ?? null,
    vlan: prefix.vlan ?? null,
    status: prefix.status ?? null,
    description: prefix.description ?? null,
  }
}

function trimVlan(vlan: NetboxVlan): NetboxTrimmedVlan {
  return {
    id: vlan.id ?? null,
    vid: vlan.vid ?? null,
    name: vlan.name ?? null,
    site: vlan.site ?? null,
    status: vlan.status ?? null,
    description: vlan.description ?? null,
  }
}

function prefixVlanId(vlan: NetboxTrimmedPrefix['vlan']): number | null {
  if (typeof vlan === 'number') {
    return vlan
  }
  if (vlan !== null && typeof vlan === 'object' && typeof vlan.id === 'number') {
    return vlan.id
  }
  return null
}

export async function fetchNetboxNetworks(): Promise<NetboxNetworks> {
  const { url, token } = requireNetboxEnv()
  const [prefixResults, vlanResults] = await Promise.all([
    getResults(url, token, '/api/ipam/prefixes/?limit=0'),
    getResults(url, token, '/api/ipam/vlans/?limit=0'),
  ])
  return {
    url,
    prefixes: (prefixResults as NetboxPrefix[]).map(trimPrefix),
    vlans: (vlanResults as NetboxVlan[]).map(trimVlan),
  }
}

/**
 * Resolve the NetBox IPAM identity for a network: its VLAN, the single IPv4
 * prefix on that VLAN, and the optional ULA /64 prefix on that VLAN.
 */
export function resolveNetboxNetwork(
  netbox: NetboxNetworks,
  vlanName: string
): ResolvedNetboxNetwork {
  const vlanMatches = netbox.vlans.filter((vlan) => vlan.name === vlanName)
  if (vlanMatches.length === 0) {
    throw new Error(`NetBox has no VLAN named "${vlanName}"`)
  }
  if (vlanMatches.length > 1) {
    throw new Error(
      `NetBox has ${vlanMatches.length} VLANs named "${vlanName}"; expected exactly one`
    )
  }
  const vlan = vlanMatches[0]
  if (typeof vlan.id !== 'number' || typeof vlan.vid !== 'number') {
    throw new Error(`NetBox VLAN "${vlanName}" is missing its id or vid`)
  }

  const vlanPrefixes = netbox.prefixes.filter(
    (prefix): prefix is NetboxTrimmedPrefix & { prefix: string } =>
      prefixVlanId(prefix.vlan) === vlan.id && typeof prefix.prefix === 'string'
  )

  const ipv4Prefixes = vlanPrefixes.filter((prefix) => !prefix.prefix.includes(':'))
  if (ipv4Prefixes.length === 0) {
    throw new Error(`NetBox VLAN "${vlanName}" has no IPv4 prefix`)
  }
  if (ipv4Prefixes.length > 1) {
    throw new Error(
      `NetBox VLAN "${vlanName}" has ${ipv4Prefixes.length} IPv4 prefixes; expected exactly one`
    )
  }

  const ulaPrefixes = vlanPrefixes.filter((prefix) =>
    prefix.prefix.toLowerCase().startsWith('fd00:')
  )
  const unclassifiedPrefixes = vlanPrefixes.filter(
    (prefix) => !ipv4Prefixes.includes(prefix) && !ulaPrefixes.includes(prefix)
  )
  if (vlanPrefixes.length !== ipv4Prefixes.length + ulaPrefixes.length) {
    throw new Error(
      `NetBox VLAN "${vlanName}" has prefix(es) that are neither IPv4 nor a fd00: ULA: ${unclassifiedPrefixes.map((prefix) => prefix.prefix).join(', ')}`
    )
  }
  if (ulaPrefixes.length > 1) {
    throw new Error(
      `NetBox VLAN "${vlanName}" has ${ulaPrefixes.length} ULA prefixes; expected at most one`
    )
  }
  let ipv6UlaPrefix: string | null = null
  if (ulaPrefixes.length === 1) {
    const ula = ulaPrefixes[0].prefix
    if (!ula.endsWith('/64')) {
      throw new Error(`NetBox VLAN "${vlanName}" ULA prefix "${ula}" is not a /64`)
    }
    ipv6UlaPrefix = ula
  }

  return {
    vlanId: vlan.vid,
    ipv4Prefix: ipv4Prefixes[0].prefix,
    ipv6UlaPrefix,
  }
}
