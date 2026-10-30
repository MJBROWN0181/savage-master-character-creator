# Trunk workflow

The trunk is `main`. Each task uses a short-lived `codex/<task>` branch in a
separate native Git worktree. No Worktrunk installation or global Git changes
are required. Start from the current trunk, finish a focused change, check it,
integrate after approval, and then retire its worktree when no longer needed.

## Baseline and preserved work

The October 29 setup recovers application source from the exact frozen source
of READY production deployment `dpl_EH4gFnXwQvx8k2BUHzXwwFjQHHah`, serving
`https://smsheets.com`. The public routes/assets and Builder source were verified
against that release. [Baseline provenance](production-baseline.json) records
the input hashes. Tooling and package-script additions are organizational changes.

The old remote `main` is an ancestor of the original working branch, 81 commits
behind it. Local trunk setup does not rewrite or force-push it. The original
`Savagmaster` folder stays on `feat/convex-character-accounts` with its index,
pending files, local environments, and unfinished plans intact. Recover only
reviewed, task-relevant changes from that folder; never merge its dirty contents
as a batch. Historical tracked documentation is retained, but older release
instructions are evidence rather than permission for a new release.

## Work in a feature folder

Use a managed Codex worktree based on `main`, or native Git:

```powershell
git worktree add -b codex/your-task ../your-task-folder main
```

Install dependencies in that worktree with `npm ci`. Keep environment files
private. Do not copy credentials from another folder or create a new production
backend for routine feature work. Worktree folders share Git history, but each
has its own files and index. Convex data remains shared if the same deployment
is configured in multiple folders.

Use the creature-builder worktree for the next creature feature. Do not work in
the clean main folder or modify the preserved mixed folder while doing that task.

## Checks

```powershell
npm run trunk:status
npm run trunk:check
```

Check a committed, clean tree. The gate runs whitespace checks, backend
typechecking, all root UI/Convex tests, Node tests, and the production/offline
build. The build receives the public production backend URL from the checked-in
configuration, and the resulting Builder bundle is checked for that URL. This
keeps account code in the checked build without copying private environment files
or deploying backend functions. Ignored `output/` evidence is excluded from Vitest
discovery. Nothing deploys. A receipt under ignored `output/trunk/` records the exact commit, trunk
tip, results, and source cleanliness. A moved trunk, changed source, missing
check, missing receipt, or receipt older than 24 hours blocks promotion.

The GitHub check runs on pull requests to `main`, pushes to `main`, and explicit
manual runs. It uses read-only repository permission, no deployment secrets,
and pinned official actions. It becomes active only after publication to GitHub.
It does not claim server-side branch protection has been configured.

## Integrate and synchronize

After explicit owner approval of the tested full SHA, run from the clean main
worktree:

```powershell
npm run trunk:promote -- codex/your-task --approve FULL_40_CHARACTER_SHA
```

Promotion verifies the candidate worktree and its receipt again, then performs
only a local fast-forward. It never pushes, deploys, resets, force-updates a ref,
or discards pending work. The approval flag is an operator safeguard, not a
substitute for the owner's actual approval.

From a clean feature worktree, `npm run trunk:sync` fast-forwards from `main`.
If the histories diverge, it stops; resolve the integration deliberately and
recheck the resulting commit. Other unfinished feature branches are not merged
or synchronized automatically.

## Publish and release separately

Before an approved push, fetch and confirm that remote `main` has not moved.
Use a normal fast-forward push; never force-push the shared trunk. Publishing
can invoke the existing Bug's Chronicles workflow, which posts workshop notes
on every pushed branch. Obtain explicit approval before that publication.

Production requires its own approval and backend-first verification. The
preserved Vercel release command is guarded by the exact production target and
an explicit backend release mode. Do not relax it to make branch publication
deploy automatically. Stage and verify the frontend before promotion, and check
the public site afterward. Do not copy a historical release command with an old
backend mode or environment and assume it authorizes another release.

This setup does not alter GitHub default branches, deployment protection,
production environments, global Git settings, or the running site.
