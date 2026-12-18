import { extractNetworkDefinitions, createNetworks } from './src/networks'
import { TraefikStack, extractTraefikIngressDefinitions } from './src/TraefikStack'
import { buildAppStackDefinitions, AppStack } from './src/AppStack'
import { config } from './src/config'
import { assertNoUnusedDNSImports } from './src/dns'

const networkDefinitions = extractNetworkDefinitions(config.requireObject<unknown[]>('networks'))

const traefikIngressDefinitions = extractTraefikIngressDefinitions(
  config.requireObject<unknown[]>('traefik-ingresses'),
  networkDefinitions
)

const appStackNames = config.requireObject<string[]>('stacks')

const appStackDefinitions = buildAppStackDefinitions(
  appStackNames,
  networkDefinitions,
  traefikIngressDefinitions
)

// Validate the import map against every DNS record this program creates (one per Traefik ingress,
// plus the records of every app stack).
assertNoUnusedDNSImports([
  ...traefikIngressDefinitions.map((ingress) => ingress.stackName),
  ...appStackDefinitions.flatMap((definition) =>
    definition.dnsRecords.map((record) => record.name)
  ),
])

// Make these components with their own validation methods and outputs
const networks = createNetworks(networkDefinitions)

traefikIngressDefinitions.forEach((ingressConfig) => {
  TraefikStack.buildTraefikStack(ingressConfig, networks)
})

appStackDefinitions.forEach((stackConfig) => {
  new AppStack(stackConfig, networks)
})
