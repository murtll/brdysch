# Brdysch Helm chart

Deploys the Brdysch application only: the Fastify/Socket.IO server and the nginx web client.
PostgreSQL and S3-compatible storage (RustFS) are installed separately; the chart is wired to
external services through `database.*` and `server.extraEnv`.

The production GitOps setup using this chart lives in
[`murtll/brdysch-infra`](https://github.com/murtll/brdysch-infra) (Flux CD v2: Traefik,
cert-manager, PostgreSQL, RustFS and the Brdysch HelmRelease; secrets are sops/age encrypted).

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

On every push to `main` CI derives the next patch version from existing `vX.Y.Z` git tags (the
first tag must be pushed by hand; the job fails if there are none) or uses a pushed `vX.Y.Z` tag
as-is, publishes image tags `X.Y.Z` to
`ghcr.io/murtll/brdysch-server` and `ghcr.io/murtll/brdysch-client`, packages this chart as OCI
`oci://ghcr.io/murtll/charts/brdysch` with version and appVersion `X.Y.Z`, and pushes the git tag.
Leaving `server.image.tag` / `client.image.tag` empty makes the pods use the chart's appVersion,
so the infra repository's `OCIRepository` (semver range) upgrades the whole release automatically.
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

Uploads are stored in S3-compatible object storage (see `server.extraEnv` for `S3_*`), so the server
needs no persistent volume. It still keeps Socket.IO rooms, presence and the auth rate limiter in
process memory, so it runs as a single replica with the `Recreate` strategy.

## Object storage

Uploads require S3-compatible object storage; put the settings into
`server.extraEnv` / `server.extraEnvFrom`, for example:

```yaml
server:
  extraEnv:
    - name: S3_ENDPOINT
      value: http://rustfs-svc.storage.svc.cluster.local:9000
    - name: S3_BUCKET
      value: brdysch-uploads
  extraEnvFrom:
    - secretRef:
        name: brdysch-s3
```

## SMTP (email confirmation codes)

The server sends sign-up confirmation codes over SMTP. Provide the settings through
`server.extraEnv`, keeping the credentials in a Secret (for example one generated from the
infra repository's sops-encrypted dotenv files):

```yaml
server:
  extraEnv:
    - name: SMTP_HOST
      value: smtp-relay.brevo.com
    - name: SMTP_PORT
      value: "587"
    - name: SMTP_USER
      valueFrom:
        secretKeyRef:
          name: brdysch-smtp
          key: SMTP_USER
    - name: SMTP_PASS
      valueFrom:
        secretKeyRef:
          name: brdysch-smtp
          key: SMTP_PASS
    - name: SMTP_FROM
      value: "Brdysch <no-reply@example.com>"
```

`SMTP_FROM` must be a sender verified with the SMTP provider. In production (`NODE_ENV=production`
is set by the chart) an empty `SMTP_HOST` makes registration fail loudly instead of pretending to
send mail; `SMTP_REQUIRE_TLS` defaults to `true` so STARTTLS is mandatory on port 587.

## Google OAuth

Google sign-in is optional and configured through `server.extraEnv` (keep the secret in a Secret):

```yaml
server:
  extraEnv:
    - name: GOOGLE_CLIENT_ID
      value: "1234567890-abc.apps.googleusercontent.com"
    - name: GOOGLE_CLIENT_SECRET
      valueFrom:
        secretKeyRef:
          name: brdysch-google
          key: GOOGLE_CLIENT_SECRET
```

The redirect URI defaults to `https://<ingress.host>/api/auth/google/callback` (derived from the Host
header and `cookieSecure`); set `GOOGLE_REDIRECT_URI` only when the public origin differs.
