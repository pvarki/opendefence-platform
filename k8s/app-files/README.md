# Files

Open the Files card in the deployment portal to browse `/published/`. The browser presents the user's OpenDefence client certificate. Current Rasenmaeher admins can upload, replace, rename and delete files. A direct HTTPS link works for another enrolled user with a valid certificate.

For a file that other services fetch by a fixed name, upload the replacement under a temporary name and move it into place after the transfer completes. A direct PUT streams into its destination.

## Downloads from a workload

A pod with a Linkerd identity can list or fetch published files over the internal service. The proxy authenticates the workload. A client certificate file, cookie or custom identity header is unnecessary.

```sh
curl --fail 'http://files.app-files.svc.cluster.local/published/?ls'
curl --fail -O 'http://files.app-files.svc.cluster.local/published/example.bin'
curl --fail --range 0-1023 'http://files.app-files.svc.cluster.local/published/example.bin'
```

The internal listener accepts GET and HEAD and mounts the published directory read-only. The browser listener has a separate service restricted to Traefik. The adapter assigns a fixed Copyparty reader or publisher identity on each browser request. Copyparty logs the verified callsign for individual attribution. Both listeners see files on the same persistent volume. The local overlay requests 5 GiB and the cloud overlay requests 20 GiB.

On the local kind stack, `task test:files-mesh` uploads a temporary file, checks both meshed and unmeshed clients, and removes the test resources.

## Registration

Both overlays register `files` in the Rasenmaeher bootstrap catalog and add its hostname to the platform mTLS certificate. Bootstrap registers products on new installations. An existing installation needs the Files product registered with the API URL, browser URI and service account identity from its environment’s catalog before rollout.
