interface NetboxListResponse {
  count?: number
  results?: Record<string, unknown>[]
}

interface NetboxPrefix {
  id?: number
  prefix?: string
  site?: unknown
  vlan?: unknown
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

function trimPrefix(prefix: NetboxPrefix) {
  return {
    id: prefix.id ?? null,
    prefix: prefix.prefix ?? null,
    site: prefix.site ?? null,
    vlan: prefix.vlan ?? null,
    status: prefix.status ?? null,
    description: prefix.description ?? null,
  }
}

function trimVlan(vlan: NetboxVlan) {
  return {
    id: vlan.id ?? null,
    vid: vlan.vid ?? null,
    name: vlan.name ?? null,
    site: vlan.site ?? null,
    status: vlan.status ?? null,
    description: vlan.description ?? null,
  }
}

export async function fetchNetboxNetworks() {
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
