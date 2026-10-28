# SCEP device enrolment

An MDM (FleetDM) enrols managed phones into the deployment over SCEP. The responder runs in
`opendefence-scep` and answers at `https://<domain>/scep`. Each device gets a certificate for a
callsign an admin planned, and for nothing else. The responder and the rmapi and UI changes it
needs are unmerged branches, pinned by digest except the cloud UI, whose image name follows the
theme. The design and the MDM side are described in
`docker-rasenmaeher-integration` on branch `feat/scep-integration`, in `docs/scep.rst` and
`docs/mdm-integration-howto.md`.

## Turn it on

Nothing to set at deploy time. Device enrolment starts closed: an admin opens it in the admin UI,
on the MDM page, with **Open for 24 hours**, and it closes itself when the time runs out. **Close
now** turns it off at once. While it is closed rmapi refuses every device before it looks at the
request.

The same page shows the SCEP URL and the challenge. rmapi makes the challenge and checks it; the
responder only passes each device's challenge on, so the cluster never holds it. It is not a
secret: the MDM hands it to every device. What proves a device was assigned its callsign is the
per-enrolment code in its certificate request.

## Connect the MDM

Run `mdm-apply` from your workstation, not in the cluster, so the Fleet API token never
enters the cluster. The template is `mdm/template.json` from the integration branch.

```bash
docker run --rm \
  -e RMSCEP_CHALLENGE="<challenge from the MDM page>" -e RMSCEP_MDM_TOKEN_FILE=/mdm/token \
  -v "$PWD/fleet.token:/mdm/token:ro" -v "$PWD/template.json:/mdm/template.json:ro" \
  ghcr.io/pvarki/rasenmaeher-scep-server@sha256:1a4995748ae4ddb6f492cce6754a27722c6ae2d1f7a4b8a79e33d3a5f4ea19f6 \
  rmscep mdm-apply --domain <domain> --mdm-url https://<fleet> --template /mdm/template.json
```

Then plan devices on the MDM page, and open enrolment when the phones are ready to enrol.

The compose stack's periodic reconciler is not deployed here, because it holds the Fleet token.
After you name newly enrolled devices in Fleet, run the same command with `mdm-reconcile`
instead of `mdm-apply`. A run that finds a waiting device also rewrites the team policy, which
can interrupt app installs on devices still enrolling, so name a batch first, then run it once.
