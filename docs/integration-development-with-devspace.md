# Integration development with DevSpace against this cluster

[DevSpace](https://www.devspace.sh/) runs your working copy inside the local
cluster. `devspace dev` swaps one container of a running pod for a dev build of
your repo, syncs your source into it and streams its logs. Requests still come
in through Traefik on the usual `*.localmaeher.dev.pvarki.fi` hostnames, so the
code you edit talks to the real rmapi, Keycloak and mTLS setup.

Each repo carries its own `devspace.yaml`. This repository only provides the
cluster.

## Setup

You need `devspace` and `kind` on your `PATH`. DevSpace calls `kind` to load
the dev image into the cluster.

Bring the cluster up here. Creating the cluster switches your kube context to
`kind-opendefence-kind`, but DevSpace uses whatever context is current, so
check it before you start if you have used another cluster since:

```bash
task up
kubectl config current-context   # kind-opendefence-kind
```

## Daily loop

```bash
cd path/to/repo
devspace dev         # build, swap in the dev container, sync and stream logs
devspace reset pods  # put the original pod back
```

`devspace dev` first builds the Dockerfile's dev stage. The image is never
pushed: DevSpace sees the kind context and runs
`kind load docker-image --name opendefence-kind` instead. It then copies the
target Deployment as `<name>-devspace` with your image and command, and scales
the original down to zero. The whole pod restarts, so a TAK integration session
also restarts the TAK server containers that share its pod.

Your local folders sync into the container, and the dev command runs the server
with reload, so a saved file is live within seconds. `devspace reset pods`
deletes the copy and scales the original back up.

## Writing a devspace.yaml

Copy the existing file closest to what you are working on:

- [python-rasenmaeher-api](https://github.com/pvarki/python-rasenmaeher-api/blob/main/devspace.yaml): the Deploy App API
- [react-rasenmaeher-ui-v2](https://github.com/pvarki/react-rasenmaeher-ui-v2/blob/main/devspace.yaml): the Deploy App UI
- [python-tak-rmapi](https://github.com/pvarki/python-tak-rmapi/blob/main/devspace.yaml) and [python-matrix-rmapi](https://github.com/pvarki/python-matrix-rmapi/blob/main/devspace.yaml): integration APIs that also build a product UI
- [docker-atak-server](https://github.com/pvarki/docker-atak-server/blob/main/devspace.yaml): syncs files into a running container without building an image

When you adapt one:

- Point `namespace`, `labelSelector` and `container` at the pod you are
  replacing (see the table below). The dev server must listen on the same port
  as the original container, or the Service stops routing to it.
- Set `skipPush: true` on the image and `target` to a Dockerfile stage that
  has the dev dependencies (`devel_shell` in most Python repos).
- `command` replaces the image's entrypoint. Where the deployment mounts a
  `/container-init.sh` (rmapi, takrmapi, matrixrmapi, mtxrmapi), start the
  command with `source /container-init.sh`. It installs the platform CA into
  the trust store, and the product's version may prepare data folders as well.
- If you sync `./docker`, exclude `container-init.sh`. The cluster mounts it
  read-only from a ConfigMap, so the sync cannot overwrite it.
- Integration UIs are built into `/ui_files/<product>`, a volume the product's
  nginx container serves at `/ui/<product>`. Run `vite build --watch` into
  that folder in the background, as the TAK and Matrix configs do.
- The dev pod keeps the original container's resource limits, and pnpm with
  Vite often needs more memory than that. Raise the limit with `patches`, as
  the UI config does, and keep the requests small: the kind node is close to
  full.

| Service | Namespace | `app` label | Container | Port |
| --- | --- | --- | --- | --- |
| Deploy App API | `opendefence-system` | `rmapi` | `rmapi` | 8000 |
| Deploy App UI | `opendefence-system` | `rmui` | `app-ui-nginx` | 8080 |
| TAK integration | `app-tak` | `tak-server` | `takrmapi` | 8003 |
| Matrix integration | `app-matrix` | `matrix` | `matrixrmapi` | 8012 |
| MediaMTX integration | `app-mtx` | `mtx-server` | `mtxrmapi` | 8005 |
| CryptPad integration | `app-cryptpad` | `cryptpad` | `cryptpadrmapi` | 8000 |
| Mumble integration | `app-mumble` | `mumblermapi` | `mumblermapi` | 8000 |
| Battlelog | `app-battlelog` | `battlelog` | `battlelog` | 3000 |

DevSpace can only replace a pod that is already running. A new product first
needs its `k8s/app-<name>/` folder deployed in this cluster; "Adding an
integration" in [`k8s/AGENTS.md`](../k8s/AGENTS.md) lists what that touches.

## Troubleshooting

If the dev pod stays in `ErrImagePull` or `ImagePullBackOff`, the image never
reached the kind node, usually because `kind` was not on your `PATH`. With
BuildKit, DevSpace only logs the failed load and still prints "Image loaded to
kind cluster", so read the build output above that line. Fix `kind` and run
`devspace dev` again.

If the dev container restarts with `OOMKilled`, raise its memory limit with
`patches`.
