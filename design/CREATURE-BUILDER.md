# Savage Master Creature Builder

## Agreed behavior

Choose the rule foundation first. Savage Worlds, D&D 5e, and Pathfinder 2e
provide blank starter labels. Another rule set and My own rules require a
system name and provide a generic starting sheet. Edition, rules approach,
and private foundation notes accept the GM's own wording.

Every statistic section and field can be renamed, removed, reordered, or added.
Values accept numbers, dice, prose, and line breaks. Fields can switch between
short and long text. Abilities have editable names, categories, descriptions,
private notes, ordering, and a customizable section heading. Identity, appearance,
ecology, gear, and lore are ordinary editable fields. Choosing a different rule
foundation preserves existing work; adding its starter sections is explicit.
There are no generated values, prescribed balance calculations, or executable
custom formulas.

Creatures belong to a reusable private account library. A creature can reference
up to 20 owned worlds and 20 campaigns the owner runs, including campaigns where
they are a co-GM. References do not grant players or other GMs access to the
private creature, or add material to campaign preparation/world archives. The
world review and GM preparation screens show only the current owner's linked
creatures. Keep a separate creature JSON backup when archiving a campaign/world.

## Entry points and persistence

- `/builder?tool=creatures` opens the creature tool. The World/Creature switch
  survives the shared workspace shell. World and creature browser drafts use
  independent storage keys.
- `/builder?tool=creatures&creature=ID` requests an owner-validated account load.
  Replacing the current draft requires a confirmation.
- Browser drafts save incomplete work. Download/import preserves custom fields
  and private notes, while stripping world/campaign links and account authority.
  Duplicate as new clears the saved-record binding and generates a new UID.
- The reference preview escapes written content. Dedicated private notes are
  hidden until the GM opts in. Custom fields can themselves contain secrets;
  this is a GM reference, not a player-safe sharing feature.
- Print hides the editor/navigation and includes only the reference. The private
  notes checkbox controls both preview and print. Physical printing is untested.

`creature-model.mjs` owns validation, starter fields, and portable backups.
`creature-editor.mjs` owns account binding, revision conflicts, account switches,
and late request isolation. `convex/creatureBuilds.ts` validates ownership and
references again on the server. Metadata and large content use separate tables
so library listing does not read full bodies. Updates atomically change body,
metadata, and revision. The UI keeps drafts on rejected/conflicting saves and
offers keeping the draft or opening the latest account revision.

Limits: 30 sections, 100 statistics per section, 300 statistics total, 100
abilities, 10,000 characters per statistic/ability/rule note, and 30,000 characters
for general GM notes. Complete JSON is capped at 400,000 UTF-16 code units and
800,000 UTF-8 bytes. Strict allowed keys and unique IDs apply to nested content.
Incomplete drafts may be backed up; account saves require a foundation/name and
labels/descriptions for any fields or abilities the GM adds.

## Verification and release

Focused tests cover rule gating, editable starters, arbitrary statistics,
preservation through rule changes/reloads, backups, malformed content, owner-only
access, GM reference permissions, optimistic revisions, duplicate requests,
account switches, import authority stripping, and private preview content.
Existing world/campaign UI tests cover integration regressions.

Local Chromium checks exercise field/section edits, abilities, rule changes,
draft reload, JSON download/import, duplication, and print CSS/PDF. All four
steps fit 320, 390, 768, and 1440 pixel viewports. Evidence is ignored under
`output/playwright/creatures-20261029/`.

Account behavior is verified with Convex-test and mocked UI connections. No
authenticated deployed backend, physical phone, or Safari acceptance is claimed.
Before release, deploy the additive Convex tables/functions ahead of the
frontend, then verify real account save/reload, cross-account denial, and linked
world/campaign navigation on the approved deployment. Follow the trunk workflow
and obtain approval for the tested commit before promotion, pushing, or release.

## Starter-label references

Only common field labels are supplied; monster statistics and descriptions are
written by the GM. Official references consulted for terminology:

- [Pinnacle Savage Worlds Test Drive](https://peg-swade.s3-us-west-2.amazonaws.com/SW_Test_Drive_2020.pdf)
- [D&D SRD](https://www.dndbeyond.com/srd)
- [Paizo Remaster character sheet](https://downloads.paizo.com/RemasterPlayerCoreCharacterSheet.pdf)

No new dependency, image asset, external editor service, or automatic publication
was added. Library deletion/archiving, player sharing, stat generators, and
creature inclusion inside world/campaign archive files remain future features.
