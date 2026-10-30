import type {CampaignDocument,CampaignRules} from './campaign-model.mjs';
export type CampaignProgress={phase:string;completed:number;total:number};
export type CampaignArchiveOptions={signal?:AbortSignal;onProgress?:(progress:CampaignProgress)=>void};
export type CampaignManifest={version:1|2;kind:'savage-master-campaign-archive';audience:'gm-private';campaignId:string;rules:CampaignRules;documentSha256:string;counts:{adventures:number;scenes:number;maps:number;characters:number;records?:number;sessions?:number};files:{path:string;size:number;sha256:string}[]};
export function campaignArchivePreflight(document:CampaignDocument):{audience:string;assetResolutionRequired:boolean;counts:CampaignManifest['counts'];assetBytes:number;warnings:string[];losses:never[]};
export function createCampaignArchive(document:CampaignDocument,assetResolver?:(map:CampaignDocument['maps'][number],options:{signal?:AbortSignal})=>Promise<Blob|Uint8Array|ArrayBuffer>|Blob|Uint8Array|ArrayBuffer,options?:CampaignArchiveOptions):Promise<Blob>;
export function readCampaignArchive(input:Blob|Uint8Array|ArrayBuffer,options?:CampaignArchiveOptions):Promise<{document:CampaignDocument;assets:Map<string,Blob>;manifest:CampaignManifest}>;
