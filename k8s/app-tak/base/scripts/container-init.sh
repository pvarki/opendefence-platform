#!/bin/bash -l
set -e

# Make sure /opt/tak and the symlinks to /opt/tak/data exist just in case something still
# uses the old wrong paths
TR=/opt/tak
mkdir -p ${TR}
if [[ ! -L "${TR}/certs"  ]];then
  ln -f -s "${TR}/data/certs/" "${TR}/certs"
fi
# Make sure takinit and coreconfig XMLs exist in the default path
if [[ ! -L "${TR}/TAKIgniteConfig.xml"  ]];then
  ln -f -s "${TR}/data/TAKIgniteConfig.xml" "${TR}/TAKIgniteConfig.xml"
fi
if [[ ! -L "${TR}/CoreConfig.xml"  ]];then
  ln -f -s "${TR}/data/CoreConfig.xml" "${TR}/CoreConfig.xml"
fi

# TAK packages collect extra HTTPS trust anchors from the integration templates.
if [[ -n "${SERVER_CA_BUNDLE_B64:-}" ]]; then
  templates=$(python3 -c 'from importlib.util import find_spec; from pathlib import Path; print(Path(find_spec("takrmapi").origin).parent / "templates")')
  printf '%s' "$SERVER_CA_BUNDLE_B64" | base64 -d > "$templates/server-ca.pem"
fi
