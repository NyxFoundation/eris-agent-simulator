# ASCON audience archive

This Worker serves the existing dashboard and one immutable export of completed competitions.
It has no origin proxy. The operator API, sponsor API, live runs and external Blockscout are
out of scope. The in-app explorer reads archived blocks and events.

## Connect Workers Builds

Select the existing **ascon-dashboard-archive** Worker in Nyx Foundation. In **Settings →
Builds → Connect**, choose **NyxFoundation/eris-agent-simulator**. Use Node 24 and the following settings.

| Setting | Value |
| --- | --- |
| Production branch | main |
| Root directory | infra/dashboard/archive |
| Build command | npm ci && npm run ci |
| Deploy command | npm run deploy |
| Non-production builds | Off |

Use the repository root as the base for build watch paths. Include `dashboard/**`,
`infra/dashboard/archive/**`, `docs/qa/**`, `docs/updates/**`, `core/src/**`, `sdk/src/**`,
package.json and package-lock.json. Building on every main push is also safe.
Use the same commands locally from this directory. For a deployment check use
`npm run deploy -- --dry-run`. Keep wrangler.jsonc valid JSON as build.mjs also reads it.
The deployment uses cf with prebuilt output. Version previews are disabled. The temporary relay in the active zone sends
public requests to the workers.dev origin using a shared RELAY_KEY Worker secret.
Direct requests to that origin return 404. The relay keeps /sponsor on the existing
origin. Its source is relay.mjs and its deployment is independent of this build.

After the zone moves, attach the custom domain directly only when sponsor routing
is resolved. Check the live snapshot before retiring the old relay, disabling
workers.dev and removing RELAY_KEY from both Workers and the build configuration.

The build installs the root workspace dependencies, runs Worker tests and builds the
dashboard with VITE_ASCON_ARCHIVE=1. Normal dashboard builds keep live polling.
Deployments reuse the SNAPSHOT value and never upload or replace competition data.
Keep the R2 bucket private, with no public domain or r2.dev access.

## Verify an automatic deployment

After a push to `main`, open the Worker's **Builds** tab and match the commit SHA
to the push. Check that the deploy step succeeded and that the version ID in its
log matches the active deployment. A web-only change should keep the same
`SNAPSHOT` value. Once the custom domain is attached, compare `/healthz` with
`vars.SNAPSHOT` in the deployed commit.

## Capture a new snapshot

Run only against the public audience server listening on port 5174. The export takes
several minutes and reads the server's already filtered HTTP responses. Do not copy the
raw runs directory. The archive retains exact tail responses for schedule and header
reads. Missing optional files remain 404. A changing index or a failed request aborts
the capture before the receiver publishes its manifest.

```bash
set -eo pipefail
umask 077
archive="$(mktemp -d)/snapshot"
ssh "$ERIS_OPS_BOX" 'nice -n 15 python3 -' < export.py | python3 receive.py "$archive"
# Verify the audience index and files before uploading. Use the destination profile.
python3 upload.py "$archive"
```

Python 3.11+, npm ci, an authenticated cf profile and CLOUDFLARE_ACCOUNT_ID are needed
for the upload. Use a new directory on retries. Compare the object inventory with
the local export before updating vars.SNAPSHOT in wrangler.jsonc. Roll back by restoring
the previous manifest hash and redeploying. Retain all objects referenced by live or
rollback versions. Files are gzip-compressed and named by SHA-256. A manifest maps
the public request keys to these names. The Worker streams large responses without
loading them into memory. Any omitted data returns 404 and missing storage returns 503.
