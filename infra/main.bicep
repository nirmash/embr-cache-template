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

@description('Grant additional Redis permissions for explicitly enabled cron. Restrict app visitors first; cron can execute shell commands.')
param enableCronPermissions bool = false

@description('Redis keyspace notification types for the new database. Defaults to Ex when cron permissions are enabled, otherwise disabled.')
param notifyKeyspaceEvents string = enableCronPermissions ? 'Ex' : ''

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

resource database 'Microsoft.Cache/redisEnterprise/databases@2026-02-01-preview' = {
  parent: cache
  name: 'default'
  properties: {
    accessKeysAuthentication: 'Disabled'
    clientProtocol: 'Encrypted'
    clusteringPolicy: 'NoCluster'
    evictionPolicy: 'NoEviction'
    port: 10000
    modules: []
    notifyKeyspaceEvents: notifyKeyspaceEvents
  }
}

resource app 'Microsoft.Web/builderApps@2026-09-01-preview' = {
  name: appName
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {}
}

module access './redis-permissions.bicep' = {
  name: 'pulseboard-permissions-${uniqueString(deployment().name)}'
  params: {
    cacheName: cacheName
    principalId: app.identity.principalId
    enableCronPermissions: enableCronPermissions
  }
  dependsOn: [
    database
  ]
}

module connection './redis-connection.bicep' = {
  name: 'pulseboard-connection-${uniqueString(deployment().name)}'
  params: {
    appName: appName
    location: location
    cacheResourceId: cache.id
    cacheHost: cache.properties.hostName
    cachePort: string(database.properties.port)
  }
  dependsOn: [
    app
    access
  ]
}

output appResourceId string = app.id
output redisResourceId string = cache.id
output redisHost string = cache.properties.hostName
output sourceToAuthorize object = {
  repository: repository
  branch: branch
  rootDirectory: '.'
}
