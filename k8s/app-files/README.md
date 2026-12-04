# Files

Open the Files card in the deployment portal to browse `/published/`. The browser presents the user's OpenDefence client certificate and Copyparty shows their individual callsign. Active users belong to the `readers` group. Current Rasenmaeher admins also belong to `publishers` and can upload, replace, rename and delete files. A direct HTTPS link works for another enrolled user with a valid certificate.

The adapter synchronizes native accounts at startup, on Rasenmaeher lifecycle events, every 30 seconds and before authorizing browser requests. Requests already waiting share a roster read. Removing a user removes their access while keeping published files available to the remaining users. The portal's Docs button opens a read-only guide on the Files host in English, Finnish or Swedish.

The read listener and the product health endpoint probe the empty `/published/.opendefence-ready` file on the Files PVC. The pod creates it on first use and mounts it read-only for publishers. Product health also requires a successful account synchronization in the past 60 seconds and reports a synchronization failure immediately.

Folders created in the Files UI inherit their volume’s permissions. To give a folder its own access rules, configure a separate volume in `browser.conf`. A rule can name individual callsigns or groups. In this example, members of `logistics` can browse and download from `/logistics/`.

```ini
[groups]
  logistics: elderx

[/logistics]
  /srv/restricted/logistics
  accs:
    r: @logistics
```

The Files adapter maintains `readers` and `publishers`. An operator maintains custom group membership in the browser configuration. Mount persistent storage for a team volume outside `/srv/published` on the browser container so that the shared workload download endpoint only serves published files. Revoking a user in Rasenmaeher also removes their access to team volumes.

For a file that other services fetch by a fixed name, upload the replacement under a temporary name and move it into place after the transfer completes. A direct PUT streams into its destination.

## Downloads from a workload

A pod with a Linkerd identity can list or fetch published files over the internal service. The proxy authenticates the workload. A client certificate file, cookie or custom identity header is unnecessary.

```sh
curl --fail 'http://files.app-files.svc.cluster.local/published/?ls'
curl --fail -O 'http://files.app-files.svc.cluster.local/published/example.bin'
curl --fail --range 0-1023 'http://files.app-files.svc.cluster.local/published/example.bin'
```

The internal listener accepts GET and HEAD and mounts the published directory read-only. Linkerd restricts the browser port to Traefik and the account management port to the Files adapter. Both file listeners see the same persistent volume. The local overlay requests 5 GiB and the cloud overlay requests 20 GiB.

On the local kind stack, `task test:files-mesh` uploads a temporary file, checks both meshed and unmeshed clients, and removes the test resources.

## Registration

Both overlays register `files` in the Rasenmaeher bootstrap catalog and add its hostname to the platform mTLS certificate. Bootstrap registers products on new installations. An existing installation needs the Files product registered with the API URL, browser URI and service account identity from its environment’s catalog before rollout.

## Adapter image

The local and cloud overlays pin the Files adapter image from `ghcr.io/pvarki/files-integration`. Kubernetes pulls the configured tag directly during deployment.
