# Vercel builds

`vercel.json` runs `node scripts/vercel-build.mjs`. It selects the build using
`VERCEL_ENV`, which Vercel defines as `production`, `preview`, or `development`.
See [Vercel's system variables](https://vercel.com/docs/environment-variables/system-environment-variables).
Missing or unknown values stop the build; ordinary local frontend checks still
use `npm run build`.

## Preview and development

These environments run only `npm run build`, including static asset copying and
installation verification. They do not run `convex deploy`, production target
verification, or moderation preparation. Release-mode variables and deploy keys
are not needed by this build path.

Set `VITE_CONVEX_URL` in the matching Vercel environment to the HTTPS origin of
an explicitly chosen nonproduction Convex cloud deployment. The entry point
rejects a missing/malformed URL and the known production URL from
`.config/trunk.json`. Do not copy production credentials into Preview. Confirm
the chosen deployment belongs to this project and is safe for test account and
campaign writes; a different URL alone does not establish that.

The preview frontend uses the backend already deployed at that URL. Backend
changes must be deployed separately to that nonproduction backend after target
selection and authorization. This frontend-only path does not publish them or
run backfills. Configure authentication/email for the test backend separately
if signed-in testing needs them.

No preview backend has been selected or configured as part of this code fix.
A fixture URL used by local build tests does not establish a working backend.

## Production

Production runs the existing `campaign-world-reference-release-build.mjs`
unchanged. It verifies the exact production deploy-key target and frontend URL,
requires `SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE` to be explicitly `dry-run`
or `deploy`, then runs the backend command, frontend build, and moderation
preparation in that order. Any failed step stops later steps.

This remains a release operation requiring separate approval. In production,
moderation preparation can initialize the owner, backfill profile-frame
members, and repair notices. Even backend mode `dry-run` still reaches this
preparation after a successful backend dry run and frontend build; do not use
the production path as a safe local test. Test release routing with mocked
child processes instead.

## Validation and rollout

Run `node --test tests/vercel-build.test.mjs` for build routing, failure handling,
and production guard regressions without backend calls. The normal trunk gate
also includes these tests and builds the frontend without deploying Convex.

Before an approved rollout, choose and verify the nonproduction backend and
configure only its public frontend URL in Preview. Review the tested candidate,
follow the trunk approval workflow, and publish only with explicit approval.
Verify a new preview build and signed-in behavior against that backend. The
remote failed preview remains unchanged until a new deployment runs this code.
