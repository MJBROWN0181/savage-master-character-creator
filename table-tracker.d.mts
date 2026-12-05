export const TRACKER_VERSION: 1;
export const CONDITION_PRESETS: readonly string[];
export const TRACKER_LIMITS: Readonly<{title: number; name: number; characterName: number; condition: number; conditions: number; combatants: number; encounters: number; bennies: number; wounds: number; fatigue: number; initiative: number; round: number}>;

export type CombatantSource = 'character' | 'named';
export interface TrackerCombatant {
  combatantKey: string;
  characterId: string | null;
  name: string;
  source: CombatantSource;
  initiative: number;
  order: number;
  bennies: number;
  wounds: number;
  fatigue: number;
  conditions: string[];
}
export interface EncounterSnapshot {
  encounterKey: string;
  title: string;
  round: number;
  activeCombatantKey: string;
  clientUpdatedAt: number;
  combatants: TrackerCombatant[];
}
export interface TrackerDocument {
  version: 1;
  campaignId: string;
  activeEncounterKey: string;
  encounters: EncounterSnapshot[];
  pending: Record<string, number>;
}
export type TrackerCommand =
  | {type: 'setTitle'; title: string}
  | {type: 'addNamed'; name: string}
  | {type: 'addCharacter'; characterId: string; name: string}
  | {type: 'removeCombatant'; combatantKey: string}
  | {type: 'setInitiative'; combatantKey: string; initiative: number}
  | {type: 'move'; combatantKey: string; direction: -1 | 1}
  | {type: 'sortByInitiative'}
  | {type: 'nextTurn'}
  | {type: 'previousTurn'}
  | {type: 'adjust'; combatantKey: string; field: 'bennies' | 'wounds' | 'fatigue'; delta: -1 | 1}
  | {type: 'addCondition'; combatantKey: string; label: string}
  | {type: 'removeCondition'; combatantKey: string; label: string};

export function storageKey(campaignId: string): string;
export function createClock(read?: () => number): () => number;
export function createIds(random?: () => number): {encounter: () => string; combatant: () => string};
export function emptyDocument(campaignId: string): TrackerDocument;
export function validateEncounterSnapshot(input: any): EncounterSnapshot;
export function validateDocument(input: any, campaignId: string): TrackerDocument;
export function readStored(storage: {getItem: (key: string) => string | null}, campaignId: string): TrackerDocument;
export function writeStored(storage: {setItem: (key: string, value: string) => void}, document: TrackerDocument): void;
export function wireEncounter(encounter: EncounterSnapshot): any;
export function applyCommand(encounter: EncounterSnapshot, command: TrackerCommand, now: () => number, ids: {encounter: () => string; combatant: () => string}): EncounterSnapshot;
export function openEncounter(document: TrackerDocument, title: string, now: () => number, ids: {encounter: () => string; combatant: () => string}): TrackerDocument;
export function selectEncounter(document: TrackerDocument, encounterKey: string): TrackerDocument;
export function updateEncounter(document: TrackerDocument, encounterKey: string, command: TrackerCommand, now: () => number, ids: {encounter: () => string; combatant: () => string}): TrackerDocument;
export function mergeEncounter(local: EncounterSnapshot | null, remote: EncounterSnapshot | null): {action: 'push' | 'pull' | 'keep'; encounter: EncounterSnapshot | null};
export function applyDecision(document: TrackerDocument, decision: {action: 'push' | 'pull' | 'keep'; encounter: EncounterSnapshot | null}): TrackerDocument;
export function pendingEncounters(document: TrackerDocument): EncounterSnapshot[];
export function ingestRemote(document: TrackerDocument, remoteEncounters: any[]): {document: TrackerDocument; pushes: EncounterSnapshot[]};
