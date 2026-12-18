import * as pulumi from '@pulumi/pulumi'
import * as unifi from '@pulumiverse/unifi'
import { unifiProvider } from './providers'
import { startsWith } from 'lodash'
import { NetworkDefinition } from './networks'
import { DockerCompose, ServiceNetworks } from './compose'
import { TraefikIngressDefinition } from './TraefikStack'
import { EnvVarDefinition, interpolateEnvVarsInString } from './envVars'

export type DNSRecordDefinition = {
  /** Logical name for the DNS record */
  name: string
  /** Domain name for the DNS record */
  domain: string
  /** Type of DNS record: 'A' for IPv4, 'AAAA' for IPv6, or 'CNAME' for aliases */
  type: 'A' | 'AAAA' | 'CNAME'
  /** The actual record value, either an IP address for 'A'/'AAAA' records or a domain for 'CNAME' records */
  record: string
  /** Time to live for the DNS record in seconds */
  /** Optional, if not provided, use default TTL */
  ttl?: number
}

// Controller ids for records adopted via `import`. The controller can migrate or
// recreate records and change their ids; the values below were refreshed 2026-12-18
// after a controller-side id migration. A stale id fails CI preview loudly and does
// not corrupt anything.
const DNS_RECORD_IMPORTS: Record<string, string> = {
  'netbox-netbox-router-netbox': '0daf1ebc-8ff5-4dac-a811-006dab2f2010',
  'netbox-netbox-mcp-router-netbox-mcp': '18919a94-a927-44bc-a85a-5d2324976eb6',
  'gatus-gatus-router-gatus': 'b924b9b2-9d96-4e09-846c-ddd29de96bcb',
  'traefik-mgmt': '61aecf7b-12f9-41b1-a67b-26064e4a5a0a',
  'traefik-home': '22369865-507f-415a-9b36-e91e08a966f9',
  'media-plex-router-plex': '18c8a417-5191-429d-90d8-32d656f1d30a',
  'auth-mgmt-pocket-id-router-pocket-id-mgmt': '49428d9a-4691-4dba-a46c-6e08602df927',
  'cctv-scrypted-router-scrypted': '55740e23-e426-417b-b72b-cdf8788f6902',
  'grocy-grocy-router-grocy': '97db3b1d-9d3b-4d5f-8aaf-57d0dbf4eeef',
  'grocy-grocy-auth-router-grocy-auth': 'fa66a086-b41c-4f46-b02c-11082bafe3ec',
  'grocy-grocy-router-grocy-api': '6a089faa-eb7a-4ed5-9efd-526b8819f645',
  'beszel-beszel-hub-router-beszel': '4ec2214d-dcca-4239-97a8-ae939645564f',
  'seafile-seafile-router-seafile': 'd05ff52c-dff2-44f0-b600-6fc33d664608',
  'cctv-frigate-router-frigate': 'bc48b261-d62a-4bd4-9c44-3b337f99d09d',
  'media-reaparr-router-reaparr': '1f7f8a45-0b96-4a3b-92b7-51653051c4ec',
  'auth-pocket-id-router-pocket-id': '22d1cd74-e4af-41bd-a700-cde7e5fc392b',
  'home-assistant-hass-router-hass': '5a7d1f47-b1bf-4be3-98b7-37c1d3511889',
  'home-assistant-hass-matterbridge-auth-router-hass-matterbridge-auth':
    '08a929f2-22ee-4469-ac4c-5ca4eb8cd8ef',
  'home-assistant-hass-code-auth-router-hass-code-auth': '54229dbb-26cf-4079-8531-b5a5be0049ef',
  'home-assistant-hass-matterbridge-router-hass-matterbridge':
    'd4c4457f-88ce-442d-9766-ff1ac198dce4',
  'home-assistant-hass-code-server-router-hass-code': 'fd30b3d8-0ce4-49fd-bc7e-545844f53f39',
}

export function createDNSRecord(
  dnsRecord: DNSRecordDefinition,
  parent: pulumi.Resource,
  opts?: pulumi.ComponentResourceOptions
): unifi.dns.Record {
  const importId: string | undefined = Object.prototype.hasOwnProperty.call(
    DNS_RECORD_IMPORTS,
    dnsRecord.name
  )
    ? DNS_RECORD_IMPORTS[dnsRecord.name]
    : undefined
  if (importId === undefined || importId === '') {
    throw new pulumi.RunError(
      `No import id registered for DNS record '${dnsRecord.name}' — regenerate the import map from a fresh 'pulumi stack export' of stack gunzy83/main (REC-101)`
    )
  }
  return new unifi.dns.Record(
    `dns-record-${dnsRecord.name}`,
    {
      name: dnsRecord.domain,
      type: dnsRecord.type,
      value: dnsRecord.record,
      ttl: dnsRecord.ttl ?? 0, // Default to 0 if not provided
    },
    {
      provider: unifiProvider,
      parent: parent,
      ...opts,
      // No retainOnDelete: records are adopted via `import`, so removing one really deletes it; retained state entries belong to the pre-switch `unifi:index/dnsRecord:DnsRecord` generation.
      deleteBeforeReplace: true, // Ensure the record is deleted before replacing it
      import: `default:${importId}`,
    }
  )
}

export function assertNoUnusedDNSImports(createdNames: string[]): void {
  const created = new Set(createdNames)
  const unused = Object.keys(DNS_RECORD_IMPORTS).filter((name) => !created.has(name))
  if (unused.length > 0) {
    throw new pulumi.RunError(
      `Unused import ids for DNS records: ${unused.join(', ')} — remove each key from the import map when deleting its record from the program, or regenerate the map from a fresh stack export if a record was renamed (REC-101)`
    )
  }
}

export function extractDNSRecordsFromComposeObject(
  stackName: string,
  composeObject: DockerCompose,
  envVarDefinitions: EnvVarDefinition[],
  networks: NetworkDefinition[],
  traefikStacks: TraefikIngressDefinition[]
): DNSRecordDefinition[] {
  return validateAndDeduplicateDNSRecords(
    Object.entries(composeObject.services).flatMap(([serviceKey, service]) => {
      const labels = service.labels
      if (labels === undefined) {
        return []
      }
      const normalizedLabels: Record<string, string> = Array.isArray(labels)
        ? Object.fromEntries(labels.map((label) => label.split('=')))
        : Object.fromEntries(Object.entries(labels).map(([key, value]) => [key, String(value)]))
      const interpolatedLabels = Object.fromEntries(
        Object.entries(normalizedLabels).map(([key, value]) => {
          return [key, interpolateEnvVarsInString(value, envVarDefinitions)]
        })
      )
      return [
        ...extractDNSRecordsFromTraefikLabels(
          stackName,
          serviceKey,
          interpolatedLabels,
          networks,
          traefikStacks
        ),
        ...extractDNSRecordsFromLabels(
          stackName,
          serviceKey,
          interpolatedLabels,
          networks,
          service.networks
        ),
      ]
    })
  )
}

export function extractDNSRecordsFromTraefikLabels(
  stackName: string,
  serviceKey: string,
  labels: Record<string, string>,
  networks: NetworkDefinition[],
  traefikStacks: TraefikIngressDefinition[]
): DNSRecordDefinition[] {
  const traefikEnabled = labels['traefik.enable']
  if (traefikEnabled !== 'true') {
    return []
  }
  const traefikNetwork = labels['traefik.docker.network']
  if (!traefikNetwork) {
    throw new pulumi.RunError('Traefik network label is missing') // TODO: make this more specific
  }
  if (!networks.some((network) => network.fullName === traefikNetwork)) {
    throw new pulumi.RunError(`Traefik network '${traefikNetwork}' is not defined`)
  }
  // find the Traefik ingress that matches the network
  const matchingIngress = traefikStacks.find(
    (ingress) => ingress.bridgeNetworkName === traefikNetwork
  )
  if (!matchingIngress) {
    throw new pulumi.RunError(`No Traefik ingress found for network '${traefikNetwork}'`)
  }

  const keys = Object.keys(labels)
  const ruleRegex = /^traefik\.http\.routers\.(.+)\.rule$/
  const hostRegex = /Host\(`([^`]+)`\)/
  return keys
    .filter((key) => startsWith(key, 'traefik.http.routers.'))
    .filter((key) => ruleRegex.test(key))
    .map((key) => {
      const match = key.match(ruleRegex)
      if (!match) {
        throw new pulumi.RunError(`Invalid Traefik rule format for key: ${key}`)
      }
      const routerName = match[1]
      const rule = labels[key]
      const hostMatch = rule.match(hostRegex)
      if (!hostMatch) {
        throw new pulumi.RunError(`Invalid Traefik rule format for key: ${key}`)
      }
      const host = hostMatch[1]
      return {
        name: `${stackName}-${serviceKey}-router-${routerName}`,
        domain: host,
        type: 'CNAME',
        record: matchingIngress.domainName,
        ttl: 0,
      }
    })
}

export function extractDNSRecordsFromLabels(
  stackName: string,
  serviceKey: string,
  labels: Record<string, string>,
  networks: NetworkDefinition[],
  serviceNetworks: ServiceNetworks
): DNSRecordDefinition[] {
  const dnsLabelRegex = /^recursive-cloud\.dns\.(.+)$/
  return Object.entries(labels)
    .filter(([key]) => dnsLabelRegex.test(key))
    .flatMap(([key, value]) => {
      const match = key.match(dnsLabelRegex)
      if (!match) {
        throw new pulumi.RunError(`Invalid DNS label format for key: ${key}`)
      }
      const network = networks.find((n) => n.fullName === match[1])
      if (!network) {
        throw new pulumi.RunError(`Network '${match[1]}' not found in defined networks`)
      }

      if (network.type === 'macvlan') {
        if (serviceNetworks === undefined || Array.isArray(serviceNetworks)) {
          throw new pulumi.RunError(
            `Service networks for '${match[1]}' must be defined as an object for DNS on macvlan networks`
          )
        }
        const networkConfig = serviceNetworks[match[1]]
        if (
          networkConfig === undefined ||
          networkConfig === null ||
          networkConfig.ipv4_address === undefined
        ) {
          throw new pulumi.RunError(
            `IPv4 address for network '${match[1]}' must be defined for macvlan networks`
          )
        }

        // Add A record for IPv4
        const ipv4Records: DNSRecordDefinition[] = [
          {
            name: `${stackName}-${serviceKey}-${match[1]}-ipv4`,
            domain: value,
            type: 'A',
            record: networkConfig.ipv4_address,
            ttl: 0, // Default TTL
          },
        ]

        // Add AAAA record for IPv6 if available
        const ipv6Records: DNSRecordDefinition[] = networkConfig.ipv6_address
          ? [
              {
                name: `${stackName}-${serviceKey}-${match[1]}-ipv6`,
                domain: value,
                type: 'AAAA',
                record: networkConfig.ipv6_address,
                ttl: 0, // Default TTL
              },
            ]
          : []

        return [...ipv4Records, ...ipv6Records]
      } else {
        const name = match[1]
        if (network['host-bind-ip'] === undefined) {
          throw new pulumi.RunError(
            `Host bind IP for network '${name}' must be defined for bridge networks`
          )
        }
        const record = network['host-bind-ip']
        if (serviceNetworks === undefined) {
          throw new pulumi.RunError(
            `Service networks for '${name}' must be defined for DNS on bridge networks`
          )
        }
        if (Array.isArray(serviceNetworks) && !serviceNetworks.includes(name)) {
          throw new pulumi.RunError(
            `Service network must include network '${name}' to create DNS record`
          )
        } else if (
          typeof serviceNetworks === 'object' &&
          !Object.keys(serviceNetworks).includes(name)
        ) {
          throw new pulumi.RunError(
            `Service network must include network '${name}' to create DNS record`
          )
        }

        // Bridge networks only support IPv4
        return [
          {
            name: `${stackName}-${serviceKey}-${name}`,
            domain: value,
            type: 'A',
            record,
            ttl: 0, // Default TTL
          },
        ]
      }
    })
}

function validateAndDeduplicateDNSRecords(records: DNSRecordDefinition[]): DNSRecordDefinition[] {
  // Check for records with same domain but different type or record value
  records.forEach((record) => {
    records
      .filter((r) => r.domain === record.domain)
      .forEach((r) => {
        if (r.record !== record.record) {
          if (
            (r.type === 'A' && record.type === 'AAAA') ||
            (r.type === 'AAAA' && record.type === 'A')
          ) {
            // Allow A and AAAA records for the same domain with different record values
            return
          }
          throw new pulumi.RunError(
            `Conflicting DNS records found for domain '${record.domain}': (${record.type}, ${record.record}) vs (${r.type}, ${r.record})`
          )
        }
      })
  })
  return records.reduce((acc: DNSRecordDefinition[], record) => {
    if (acc.find((r) => r.domain === record.domain) !== undefined) {
      return acc
    }
    return [...acc, record]
  }, [])
}
