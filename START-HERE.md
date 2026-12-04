# Savage Master workspace

`main` is the trunk. It starts from the verified production release, not the old
GitHub main branch or the mixed working folder. See
[the workflow](docs/TRUNK-WORKFLOW.md) before starting or integrating work.

- Keep each task on a short-lived `codex/<task>` branch in its own worktree.
- The creature builder starts with a rule set and editable starter fields. It has
  a reusable private GM library with optional world and campaign references.
  See [the implementation notes](design/CREATURE-BUILDER.md) for scope,
  verification, and release requirements.
- Preserve the original `Savagmaster` checkout and its unfinished work. Do not
  reset, clean, stash, move, or bulk-commit that folder as part of a new feature.
- Run `npm run trunk:status` to identify the actual folders and branch tips.
- Run `npm run trunk:check` on a clean candidate commit before integration.
- Get owner approval before promotion, pushing, or a production release.

The live site is [smsheets.com](https://smsheets.com). A local branch, green
check, or Git commit does not establish deployed behavior. Git worktrees isolate
source files; they do not isolate a shared Convex backend or its data. Keep local
environment files private and choose development backends deliberately.
