# SCEP device enrolment

An MDM enrols managed phones into the deployment over SCEP. The responder runs in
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

Nothing in the cluster talks to an MDM. Configure it from an operator's machine, with that MDM's
own connector where there is one, so its API token never enters the cluster. What to configure by
hand is in `docs/mdm-integration-howto.md` on the integration branch.

Open enrolment when the phones are ready to enrol. Every opening makes a new challenge, so give it
to the MDM again before they do. The MDM page lists the phones as they arrive.
