targetScope = 'resourceGroup'

@description('Unique name for a NEW development/test Builder app. Do not deploy over an existing configured app.')
param appName string

@description('Unique name for a NEW disposable Azure Managed Redis instance.')
param cacheName string

@allowed(['westus2'])
param location string = 'westus2'

@description('Redis region, independent of the Builder app region. Check capacity and cross-region costs before choosing.')
param cacheLocation string = 'westus2'

@description('Azure Managed Redis SKU. Check capacity and pricing; no automatic larger-SKU fallback.')
param cacheSku string = 'Balanced_B0'

@description('Source to authorize separately after provisioning; no GitHub credentials belong in this template.')
param repository string = 'nirmash/embr-cache-template'

@description('The GitHub branch to connect after provisioning.')
param branch string = 'copilot/pulseboard-builder-migration'

resource cache 'Microsoft.Cache/redisEnterprise@2026-09-01' = {
  name: cacheName
  location: cacheLocation
  tags: {
    sample: 'pulseboard-builder'
    environment: 'devtest'
  }
  sku: {
    name: cacheSku
  }
  properties: {
    highAvailability: 'Disabled'
    minimumTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
    encryption: {}
  }
}

resource database 'Microsoft.Cache/redisEnterprise/databases@2026-09-01' = {
  parent: cache
  name: 'default'
  properties: {
    accessKeysAuthentication: 'Disabled'
    clientProtocol: 'Encrypted'
    clusteringPolicy: 'NoCluster'
    evictionPolicy: 'NoEviction'
    port: 10000
    modules: []
  }
}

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
          resourceId: cache.id
          managedIdentity: {
            type: 'SystemAssigned'
          }
          settings: [
            {
              field: 'host'
              value: cache.properties.hostName
              environmentVariable: 'REDIS_HOST'
            }
            {
              field: 'port'
              value: string(database.properties.port)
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
    scaling: {
      components: [
        {
          name: 'pulseboard'
          minReplicas: 0
          maxReplicas: 1
          httpEnabled: true
        }
      ]
    }
  }
}

resource access 'Microsoft.Cache/redisEnterprise/databases/accessPolicyAssignments@2026-05-01-preview' = {
  parent: database
  name: 'pulseboard'
  properties: {
    accessPolicyName: 'default'
    accessString: '+ping +echo +auth +hello +client|setinfo +client|setname +info +exists +get +set +setex +ttl +incr +del +keys +zadd +zrevrange +zrevrank +zincrby +zrem +zcard ~leaderboard ~counter:* ~demo:*'
    user: {
      objectId: app.identity.principalId
    }
  }
}

output appResourceId string = app.id
output redisResourceId string = cache.id
output redisHost string = cache.properties.hostName
output sourceToAuthorize object = {
  repository: repository
  branch: branch
  rootDirectory: '.'
}
