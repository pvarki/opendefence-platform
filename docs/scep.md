# SCEP device enrolment

An MDM (FleetDM) enrols managed phones into the deployment over SCEP. The responder runs in
`opendefence-scep` and answers at `https://<domain>/scep`. Each device becomes a user under the
name its MDM gives it: the common name of its certificate request is its callsign. The responder
and the rmapi and UI changes it
needs are unmerged branches, pinned by digest except the cloud UI, whose image name follows the
theme. The design and the MDM side are described in
`docker-rasenmaeher-integration` on branch `feat/scep-integration`, in `docs/scep.rst` and
`docs/mdm-integration-howto.md`.

## Turn it on

Nothing to set at deploy time. Device enrolment starts closed: an admin opens it in the admin UI,
on the MDM page, with **Open for 2 hours**, and it closes itself when the time runs out. **Close
now** turns it off at once. While it is closed rmapi refuses every device before it looks at the
request.

The same page shows the SCEP URL and the challenge. rmapi makes the challenge and checks it; the
responder only passes each device's challenge on, so the cluster never holds it. It is not a
secret: the MDM hands it to every device. The open window is what gates enrolment: while it is
open, whoever holds the challenge can enrol a device under any free name, so open it only while
phones are being enrolled.

## Connect the MDM

Run `mdm-apply` from your workstation, not in the cluster, so the Fleet API token never
enters the cluster. The template is `mdm/template.json` from the integration branch.

```bash
docker run --rm \
  -e RMSCEP_CHALLENGE="<challenge from the MDM page>" -e RMSCEP_MDM_TOKEN_FILE=/mdm/token \
  -v "$PWD/fleet.token:/mdm/token:ro" -v "$PWD/template.json:/mdm/template.json:ro" \
  ghcr.io/pvarki/rasenmaeher-scep-server@sha256:2e1ae340b5e84bd9292b7226b805fb64022e975f7851480f4d53bdc25c0b53f1 \
  rmscep mdm-apply --domain <domain> --mdm-url https://<fleet> --template /mdm/template.json
```

Open enrolment when the phones are ready to enrol. Every opening makes a new challenge, so run
the command again with it, or paste it into Fleet under Settings → Integrations → Certificate
enrollment.

The template's subject is `CN=$FLEET_VAR_HOST_HARDWARE_SERIAL`, so each phone enrols under its
serial number and nothing is named by hand. The MDM page lists the phones as they arrive.

To name the phones instead, set the subject to `CN=$FLEET_VAR_HOST_END_USER_IDP_USERNAME_LOCAL_PART`
and add `--team "Deploy App" --prep-team Preparation`. Phones enrol into Preparation, which has no
certificate, and are named there with Edit user; with enrolment open, transfer them to Deploy App.
Both teams get the same launcher, because a phone keeps the apps it enrolled with.

The compose stack's periodic reconciler is not deployed here, because it holds the Fleet token.
It is only needed when the subject uses a field somebody sets by hand after enrolment; then,
after setting it, run the same command with `mdm-reconcile` instead of `mdm-apply`. A run that
finds a waiting device also rewrites the team policy, which can interrupt app installs on devices
still enrolling, so set the field for a batch first, then run it once.
