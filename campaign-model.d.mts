import type {PreparationRecord,PreparationScene,PreparationSession} from './campaign-preparation.mjs';
export type CampaignRules={base:string;name:string;edition:string;setting:string};
/** Informational source attribution only; never conveys access or ownership. */
export type CampaignProvenance={masterUuid:string;revision:number;name:string;createdAt:number};
export type CampaignDocument={version:1|2;kind:'savage-master-campaign';id:string;name:string;rules:CampaignRules;world:any|null;provenance?:CampaignProvenance;adventures:{id:string;title:string}[];scenes:({id:string;adventureId:string;title:string;notes:string;playerText:string}|PreparationScene)[];records:PreparationRecord[];sessions:PreparationSession[];maps:{id:string;name:string;category:string;caption:string;type:string;size:number;atlas:any;assetPath:string}[];characters:{id:string;name:string;system:string;mode:'current';snapshot:any}[]};
export const CAMPAIGN_LIMITS:Readonly<{maps:number;mapBytes:number;assetBytes:number;adventures:number;scenes:number;records:number;sessions:number;characters:number;documentBytes:number;characterBytes:number;files:number;archiveBytes:number;expandedBytes:number;textFileBytes:number}>;
export function newCampaignDocument(world?:any|null):CampaignDocument;
export function validateCampaignDocument(doc:any,options?:{draft?:boolean}):CampaignDocument;
/** Validates portable native structure. Archive I/O also performs full engine validation. */
export function validateCampaignCharacterSnapshot(snapshot:any,system:string):any;
export function campaignSystemMatches(rules:CampaignRules,system:string,snapshot:any):boolean;
