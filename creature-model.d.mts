export const creatureDraftKey:string;
export const ruleSets:{id:string;name:string;detail:string}[];
export function newCreature():any;
export function validateCreature(value:any,options?:{draft?:boolean}):any;
export function ruleSetName(value:any):string;
