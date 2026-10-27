# SCEP device enrolment

An MDM (FleetDM) enrols managed phones into the deployment over SCEP. The responder runs in
`opendefence-scep` and answers at `https://<domain>/scep`. Each device gets a certificate for a
callsign an admin planned, and for nothing else. The responder and the rmapi and UI changes it
needs are unmerged branches, pinned by digest except the cloud UI, whose image name follows the
theme. The design and the MDM side are described in
`docker-rasenmaeher-integration` on branch `feat/scep-integration`, in `docs/scep.rst` and
`docs/mdm-integration-howto.md`.

## Turn it on

The challenge is empty by default, so the responder refuses every enrolment. Set one when you
deploy:

```bash
zarf package deploy ... --set-variables SCEP_CHALLENGE="$(python3 -c 'import secrets;print(secrets.token_urlsafe(18))')"
```

Pass it on every deploy: a deploy without it turns enrolment off again. A change restarts the
responder and rmapi.

The challenge is not a secret: the MDM hands it to every device. What proves a device was
assigned its callsign is the per-enrolment code in its certificate request.

## Connect the MDM

Run `mdm-apply` from your workstation, not in the cluster, so the Fleet API token never
enters the cluster. The template is `mdm/template.json` from the integration branch.

```bash
docker run --rm \
  -e RMSCEP_CHALLENGE="<challenge>" -e RMSCEP_MDM_TOKEN_FILE=/mdm/token \
  -v "$PWD/fleet.token:/mdm/token:ro" -v "$PWD/template.json:/mdm/template.json:ro" \
  ghcr.io/pvarki/rasenmaeher-scep-server@sha256:ed5ed1c981cdad2920d83f39ff966dc7f0538c7b22e27e0be612e4a2c12dc50d \
  rmscep mdm-apply --domain <domain> --mdm-url https://<fleet> --template /mdm/template.json
```

Then plan devices in the admin UI, on the MDM page.

The compose stack's periodic reconciler is not deployed here, because it holds the Fleet token.
After you name newly enrolled devices in Fleet, run the same command with `mdm-reconcile`
instead of `mdm-apply`. A run that finds a waiting device also rewrites the team policy, which
can interrupt app installs on devices still enrolling, so name a batch first, then run it once.
