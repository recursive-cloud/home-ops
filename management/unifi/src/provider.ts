import * as unifi from '@pulumiverse/unifi'

export const unifiProvider = new unifi.Provider('default', {
  allowInsecure: true,
  site: 'default',
})
