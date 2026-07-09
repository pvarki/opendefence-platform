#!/bin/sh
set -e
# LiveKit requires the actual ip, resolve it from turn.domain
host="$(awk '$1 == "domain:" { print $2 }' /etc/livekit.yaml)"
ip="$(getent ahostsv4 "$host" | awk 'NR==1 { print $1 }')"
: "${ip:?cannot resolve turn.domain '${host}'}"
sed "s/__NODE_IP__/${ip}/" /etc/livekit.yaml >/tmp/livekit.yaml
exec /livekit-server --config /tmp/livekit.yaml
