export type CampaignDestinationId='foundry'|'forge'|'roll20'|'dnd-beyond'|'fantasy-grounds'|'owlbear-rodeo'|'alchemy'|'maptool'|'tableplop'|'shard'|'other';
export type DestinationGuideContext={name?:string;rules?:{base?:string;name?:string;edition?:string;setting?:string};counts?:Partial<Record<'adventures'|'scenes'|'records'|'sessions'|'maps'|'characters',number>>};
export type CampaignDestinationGuide={id:CampaignDestinationId;name:string;status:'manual';summary:string;steps:string[];files:string[];limitations:string[];links:{label:string;url:string}[];markdown:string};
export const campaignDestinations:readonly Readonly<{id:CampaignDestinationId;name:string}>[];
export function destinationGuide(id:CampaignDestinationId|string,context?:DestinationGuideContext):CampaignDestinationGuide;
