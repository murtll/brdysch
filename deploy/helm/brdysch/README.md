# brdysch Helm chart

Deploys the brdysch application only: the Fastify/Socket.IO server and the nginx web client.
PostgreSQL and S3-compatible storage (RustFS) are installed separately; the chart is wired to
external services through `database.*` and `server.extraEnv`.

## Install

```bash
helm upgrade --install brdysch deploy/helm/brdysch \
  --namespace brdysch --create-namespace \
  --set ingress.host=brdysch.example.com \
  --set ingress.clusterIssuer=letsencrypt \
  --set database.host=postgresql.database.svc.cluster.local \
  --set database.user=brdysch \
  --set database.name=brdysch \
  --set database.existingSecret=brdysch-db \
  --set database.existingSecretKey=DATABASE_URL
```

For pinning images, CI publishes `main`, `sha-<commit>` and `v*` tags to
`ghcr.io/murtll/brdysch-server` and `ghcr.io/murtll/brdysch-client`.
If the packages are private, create a pull secret and pass it via `imagePullSecrets`.

## Database

`DATABASE_URL` is resolved in this order:

1. `database.existingSecret` (+ `database.existingSecretKey`) — reference a Secret that holds the full URL.
2. `database.url` — literal URL (ends up in the Pod spec).
3. Parts: `database.host`, `port`, `name`, `user`, and a password from `database.password`
   (rendered into a chart-managed Secret) or `database.passwordSecret` / `database.passwordKey`.
   The URL is assembled as `postgres://$(DATABASE_USER):$(DATABASE_PASSWORD)@host:port/name`,
   with `?sslmode=...` when `database.sslMode` is set.

The server runs migrations on boot, so the database and its role must exist beforehand.

## Ingress / TLS

The Ingress uses `ingressClassName: traefik` and routes everything to the client nginx, which
serves the SPA and proxies `/api`, `/uploads` and `/socket.io` to the server Service.
When `ingress.clusterIssuer` is set, the Ingress gets `cert-manager.io/cluster-issuer` and a TLS
block pointing at `ingress.tls.secretName` (default `<fullname>-tls`), which cert-manager fills in.

Set `server.cookieSecure=false` only when running without TLS.

## Uploads and scaling

The server keeps Socket.IO rooms, presence and the auth rate limiter in process memory and mounts
the uploads PVC `ReadWriteOnce`, so it runs as a single replica with the `Recreate` strategy.

## Wiring object storage (S3 branch)

Put object storage settings into `server.extraEnv` / `server.extraEnvFrom`, for example:

```yaml
server:
  extraEnv:
    - name: S3_ENDPOINT
      value: http://rustfs-svc.storage.svc.cluster.local:9000
    - name: S3_BUCKET
      value: brdysch
  extraEnvFrom:
    - secretRef:
        name: brdysch-s3
```
