#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 3 || $# -gt 4 ]]; then
  echo "Usage: $0 <subscription-id> <resource-group> <cache-name> [event-types]" >&2
  exit 2
fi

subscription=$1
resource_group=$2
cache=$3
events=${4:-Ex}
if [[ -z "$subscription" || -z "$resource_group" || -z "$cache" || "$events" =~ [[:space:]] ]]; then
  echo 'Subscription, resource group, cache and event types must be nonempty; event types cannot contain whitespace.' >&2
  exit 2
fi
command -v az >/dev/null || { echo 'Azure CLI (az) is required.' >&2; exit 1; }
command -v python3 >/dev/null || { echo 'Python 3 is required.' >&2; exit 1; }

url=$(python3 - "$subscription" "$resource_group" "$cache" <<'PY'
import sys
from urllib.parse import quote

subscription, group, cache = (quote(value, safe='') for value in sys.argv[1:])
print(f'https://management.azure.com/subscriptions/{subscription}/resourceGroups/{group}/providers/Microsoft.Cache/redisEnterprise/{cache}/databases/default?api-version=2026-10-01-preview')
PY
)
umask 077
temp_dir=$(mktemp -d)
trap 'rm -f -- "$temp_dir/response.json" "$temp_dir/payload.json"; rmdir -- "$temp_dir"' EXIT

echo "Reading the existing database configuration for cache '$cache'."
az rest --method get --url "$url" --output json > "$temp_dir/response.json"
python3 - "$temp_dir/response.json" "$events" > "$temp_dir/payload.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding='utf-8') as file:
    resource = json.load(file)
properties = resource.get('properties')
if not isinstance(properties, dict) or properties.get('provisioningState') != 'Succeeded':
    sys.exit('Database must exist and be in Succeeded provisioning state before updating.')
for key in ('provisioningState', 'resourceState', 'redisVersion'):
    properties.pop(key, None)
properties['notifyKeyspaceEvents'] = sys.argv[2]
json.dump({'properties': properties}, sys.stdout)
PY

echo "Updating notifyKeyspaceEvents to '$events'; existing event types will be replaced."
az rest --method put --url "$url" --body "@$temp_dir/payload.json" --output none

deadline=$((SECONDS + 1800))
while (( SECONDS < deadline )); do
  az rest --method get --url "$url" --output json > "$temp_dir/response.json"
  state=$(python3 - "$temp_dir/response.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding='utf-8') as file:
    state = json.load(file).get('properties', {}).get('provisioningState')
if not isinstance(state, str) or not state:
    sys.exit('Database response has no provisioning state.')
print(state)
PY
)
  case "$state" in
    Succeeded)
      python3 - "$temp_dir/response.json" "$events" <<'PY'
import json
import sys

with open(sys.argv[1], encoding='utf-8') as file:
    actual = json.load(file).get('properties', {}).get('notifyKeyspaceEvents')
if actual != sys.argv[2]:
    sys.exit('Database update succeeded but notification event types do not match the requested value.')
PY
      echo "Database update succeeded and notification event types were verified."
      exit 0
      ;;
    Failed|Canceled)
      echo "Database update ended in state '$state'." >&2
      exit 1
      ;;
    *) echo "Database update state: $state; waiting..." ;;
  esac
  sleep 15
done
echo 'Database update did not complete within 30 minutes; check its Azure provisioning state before retrying.' >&2
exit 1
