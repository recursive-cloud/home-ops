import { networkDefinitions } from './networks'

export interface ZoneMatrixEntry {
  zone: string
  /** Slug of the managed network whose controller object joins this zone. */
  networkSlug: string
}

/**
 * The seven ruled firewall zones, derived from the managed network definitions
 * in their declaration order. Each network belongs to exactly one zone; IOT
 * maps only to the IOT-INTERNET network (VLAN 100). Custom zones keep internet
 * (External) and gateway (DNS/DHCP) access by default and are default-deny to
 * every other zone.
 */
export const zoneMatrix: ZoneMatrixEntry[] = networkDefinitions.map((definition) => ({
  zone: definition.zone,
  networkSlug: definition.slug,
}))

/**
 * Builtin controller zones that ruled policies reference without declaring.
 * They are looked up by controller name with the firewall zone data source.
 */
export const builtinZoneNames = ['Vpn'] as const

export interface PolicyMatrixEntry {
  /** Policy name on the UniFi controller. */
  name: string
  sourceZone: string
  destinationZone: string
  protocol: 'all' | 'tcp'
  /** Destination port; omitted for an all-ports policy. */
  destinationPort?: number
  temporary?: boolean
  logging?: boolean
}

/**
 * The ruled zone-to-zone allows from the 2026-12-15 reachability ruling. The
 * matrix is exhaustive because custom zones are default-deny to each other.
 * Management-restoring entries (MGMT source and the builtin Vpn to MGMT
 * Teleport fallback) come first so their Pulumi resources land before every
 * other policy that depends on them.
 */
export const policyMatrix: PolicyMatrixEntry[] = [
  { name: 'MGMT to HOME all ports', sourceZone: 'MGMT', destinationZone: 'HOME', protocol: 'all' },
  {
    name: 'MGMT to INFRA all ports',
    sourceZone: 'MGMT',
    destinationZone: 'INFRA',
    protocol: 'all',
  },
  {
    name: 'MGMT to STORAGE all ports',
    sourceZone: 'MGMT',
    destinationZone: 'STORAGE',
    protocol: 'all',
  },
  { name: 'MGMT to IOT all ports', sourceZone: 'MGMT', destinationZone: 'IOT', protocol: 'all' },
  { name: 'MGMT to CCTV all ports', sourceZone: 'MGMT', destinationZone: 'CCTV', protocol: 'all' },
  { name: 'MGMT to WORK all ports', sourceZone: 'MGMT', destinationZone: 'WORK', protocol: 'all' },
  { name: 'Vpn to MGMT all ports', sourceZone: 'Vpn', destinationZone: 'MGMT', protocol: 'all' },
  { name: 'HOME to CCTV all ports', sourceZone: 'HOME', destinationZone: 'CCTV', protocol: 'all' },
  { name: 'HOME to IOT all ports', sourceZone: 'HOME', destinationZone: 'IOT', protocol: 'all' },
  {
    name: 'HOME to WORK TCP 8000',
    sourceZone: 'HOME',
    destinationZone: 'WORK',
    protocol: 'tcp',
    destinationPort: 8000,
  },
  {
    name: 'HOME to WORK TCP 24800',
    sourceZone: 'HOME',
    destinationZone: 'WORK',
    protocol: 'tcp',
    destinationPort: 24800,
  },
  {
    name: 'WORK to HOME TCP 24800',
    sourceZone: 'WORK',
    destinationZone: 'HOME',
    protocol: 'tcp',
    destinationPort: 24800,
  },
  {
    name: 'INFRA to WORK TCP 8000',
    sourceZone: 'INFRA',
    destinationZone: 'WORK',
    protocol: 'tcp',
    destinationPort: 8000,
  },
  {
    name: 'INFRA to HOME TCP 8000',
    sourceZone: 'INFRA',
    destinationZone: 'HOME',
    protocol: 'tcp',
    destinationPort: 8000,
  },
  {
    name: 'HOME to MGMT TCP 22 (temporary)',
    sourceZone: 'HOME',
    destinationZone: 'MGMT',
    protocol: 'tcp',
    destinationPort: 22,
    temporary: true,
    logging: true,
  },
  {
    name: 'HOME to MGMT TCP 443 (temporary)',
    sourceZone: 'HOME',
    destinationZone: 'MGMT',
    protocol: 'tcp',
    destinationPort: 443,
    temporary: true,
    logging: true,
  },
  {
    name: 'HOME to MGMT TCP 2222 (temporary)',
    sourceZone: 'HOME',
    destinationZone: 'MGMT',
    protocol: 'tcp',
    destinationPort: 2222,
    temporary: true,
    logging: true,
  },
]
