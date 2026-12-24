targetScope = 'resourceGroup'

param appName string
param location string
param cacheResourceId string
param cacheHost string
param cachePort string

resource app 'Microsoft.Web/builderApps@2026-09-01-preview' = {
  name: appName
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    versionConfiguration: {
      connections: [
        {
          name: 'cache'
          type: 'managedRedis'
          resourceId: cacheResourceId
          managedIdentity: {
            type: 'SystemAssigned'
          }
          settings: [
            {
              field: 'host'
              value: cacheHost
              environmentVariable: 'REDIS_HOST'
            }
            {
              field: 'port'
              value: cachePort
              environmentVariable: 'REDIS_PORT'
            }
            {
              field: 'username'
              value: ''
              environmentVariable: 'REDIS_USERNAME'
            }
            {
              field: 'tls'
              value: 'true'
              environmentVariable: 'REDIS_TLS'
            }
          ]
        }
      ]
    }
  }
}
