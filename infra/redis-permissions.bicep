targetScope = 'resourceGroup'

@description('Existing Azure Managed Redis instance name.')
param cacheName string

@description('System-assigned principal ID of the Builder app.')
param principalId string

@description('Grant extra cron permissions. Restrict app visitors before enabling cron.')
param enableCronPermissions bool = false

resource database 'Microsoft.Cache/redisEnterprise/databases@2026-02-01-preview' existing = {
  name: '${cacheName}/default'
}

resource access 'Microsoft.Cache/redisEnterprise/databases/accessPolicyAssignments@2026-05-01-preview' = {
  parent: database
  name: 'pulseboard'
  properties: {
    accessPolicyName: 'default'
    accessString: '+ping +echo +auth +hello +client|setinfo +client|setname +info +exists +get +set +setex +ttl +incr +del +keys +type +pttl +zadd +zrevrange +zrevrank +zincrby +zrem +zcard ~leaderboard ~counter:* ~demo:*${enableCronPermissions ? ' +subscribe +unsubscribe +hgetall +hset +lpush +ltrim +lrange ~cron:* &__keyevent@0__:expired' : ''}'
    user: {
      objectId: principalId
    }
  }
}
