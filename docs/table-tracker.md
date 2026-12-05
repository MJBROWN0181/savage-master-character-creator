# Table tracker

Game Master combat tracker for a campaign. Players cannot see or change it in this version. A later player view may read one linked character from the query below. This version has no player mutation and no player screen.

Initiative is a manual list. The Game Master types initiative, reorders combatants, and moves the turn. Card-draw initiative is not implemented.

The counters and conditions are system-generic. Savage Worlds, the 5e SRD, and Pathfinder 2e ORC campaigns share one tracker. Condition names are labels only. This document and the screen do not copy rules text.

## Tables

Both tables are new. No existing table or field was changed.

### `tableTrackerEncounters`

One row per encounter (the encounter/session key is `encounterKey`).

| Field | Meaning |
| --- | --- |
| `campaignId` | Campaign id. |
| `encounterKey` | Stable id created on the Game Master's device (`enc-` plus hex). |
| `title` | Encounter name. |
| `round` | Round counter, starting at 1. |
| `activeCombatantKey` | Combatant whose turn it is, or `""`. |
| `clientUpdatedAt` | Client clock used for last-write-wins. |
| `updatedAt` | Server time of the accepted write. |
| `updatedBy` | Game Master user id that wrote the row. |

Indexes: `by_campaign` on `campaignId`; `by_campaign_key` on `campaignId`, `encounterKey`.

### `tableTrackerCombatants`

One row per combatant in an encounter. This is the per-combatant state a later player view should read.

| Field | Meaning |
| --- | --- |
| `campaignId` | Campaign id. |
| `encounterKey` | Same key as the parent encounter. |
| `combatantKey` | Stable id (`cbt-` plus hex). |
| `characterId` | Linked character id for a player character. Omitted for a creature added by name. |
| `name` | Display name, up to 120 characters. A creature typed into the tracker is still limited to 80. A name kept after the character link is removed can stay up to 120. |
| `source` | `character` or `named`. |
| `initiative` | Integer initiative, from -99 to 99. Higher acts first after **Sort by initiative**. |
| `order` | Manual turn position. `0` acts first. |
| `bennies` | Integer counter, 0–99. |
| `wounds` | Integer counter, 0–99. |
| `fatigue` | Integer counter, 0–99. Independent of the `Fatigued` condition label. |
| `conditions` | String labels. Presets: Shaken, Stunned, Distracted, Vulnerable, Entangled, Bound, Fatigued. Custom text is allowed. |
| `clientUpdatedAt` | Same stamp as the parent encounter snapshot. |

Indexes: `by_campaign_encounter` on `campaignId`, `encounterKey`; `by_campaign_character` on `campaignId`, `characterId` (rows without `characterId` are not in this index).

## Functions

All of these require a signed-in Game Master: the campaign owner, or a `campaignMembers` row with `role: "gm"`. Anyone else gets `Campaign access denied.` Reads still work on an archived campaign. Writes use the same archived check as other campaign edits.

| Function | Who | What |
| --- | --- | --- |
| `tableTracker:load` | Game Master | Every encounter and its combatants for the campaign. |
| `tableTracker:linkedCharacters` | Game Master | `{characterId, name}` for members who have a linked character. |
| `tableTracker:saveEncounter` | Game Master | Replace one encounter snapshot. |
| `tableTracker:combatantByCharacter` | Game Master | One combatant for `campaignId` + `characterId`. Optional `encounterKey`. |

`combatantByCharacter` is the read a later player screen should use. It returns only that combatant's fields: `campaignId`, `encounterKey`, `encounterTitle`, `round`, `active`, `combatantKey`, `characterId`, `name`, `source`, `initiative`, `order`, `bennies`, `wounds`, `fatigue`, `conditions`, `clientUpdatedAt`. It does not return other combatants. This version still rejects players. Do not add a player mutation here.

When `encounterKey` is omitted, the row with the greatest `clientUpdatedAt` wins. Ties break by `encounterKey`.

## Offline sync

Local key: `sm-table-tracker-v1:<campaignId>` in `localStorage`. The value is version `1`:

```json
{"version":1,"campaignId":"...","activeEncounterKey":"...","encounters":[],"pending":{}}
```

`activeEncounterKey` is which encounter this device is showing. It is not shared. `pending` maps an `encounterKey` to the `clientUpdatedAt` that still needs a server write. The queue stores one snapshot per encounter, not each click. Offline edits collapse into that latest snapshot.

Rules, in order:

1. An accepted local edit rewrites that encounter and sets `pending[encounterKey]` to the new stamp. The stamp comes from the device clock and is always at least one greater than the encounter being edited, so a refresh cannot record a change behind the copy already on the device. **Previous turn** does nothing until someone is acting. **Next turn** selects the first combatant.
2. While offline, nothing is sent. The pending snapshot stays on the device and survives a refresh.
3. When `tableTracker:load` is available, each encounter is merged by `clientUpdatedAt`:
   - The greater stamp wins the whole encounter. There is no field-by-field merge.
   - Equal stamps keep the server snapshot and clear `pending`, even if the bodies differ.
   - A pending encounter the server has never stored is pushed.
   - A newer server snapshot replaces the device copy and drops the queued write.
4. The push is `tableTracker:saveEncounter` with the whole snapshot. The server uses the same stamp rule. A losing write returns `{accepted:false, reason:"stale"|"same-clock", encounter}` and the device keeps the returned snapshot. An accepted write replaces combatant rows for that `campaignId` + `encounterKey` only. A combatant whose `characterId` is no longer linked to the campaign is kept by name, including a saved character name longer than 80 characters, and the character link is removed so the rest of the encounter still saves.
5. Two Game Masters editing at once: the later client stamp replaces the whole encounter.
6. The stamp comes from the device clock. A clock set far ahead can win until a later stamp arrives.

`Fatigued` does not change the `fatigue` number, and the wounds counter is not a condition label.
