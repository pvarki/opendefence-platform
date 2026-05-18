#!/bin/bash -l
set -e
# Resolve our magic names to the cluster gateway (Traefik) IP
GW_IP=$(getent ahostsv4 traefik.traefik-system | grep RAW | awk '{ print $1 }')
echo "GW_IP=$GW_IP"
MTX_IP=$(getent ahostsv4 mtx-server.app-mtx | grep RAW | awk '{ print $1 }')
echo "MTX_IP=$MTX_IP"
grep -v -F -e "localmaeher" -- /etc/hosts >/etc/hosts.new && cat /etc/hosts.new >/etc/hosts
echo "$GW_IP localmaeher.dev.pvarki.fi mtls.localmaeher.dev.pvarki.fi" >>/etc/hosts
echo "$MTX_IP mtx.localmaeher.dev.pvarki.fi" >>/etc/hosts

echo "*** BEGIN /etc/hosts ***"
cat /etc/hosts
echo "*** END /etc/hosts ***"

if [ -f /data/persistent/firstrun.done ]
then
  echo "First run already done"
else
  if [ -f /pvarki/kraftwerk-init.json ]
  then
    /kw_product_init init /pvarki/kraftwerk-init.json
    date -u +"%Y%m%dT%H%M" >/data/persistent/firstrun.done
  fi
fi
