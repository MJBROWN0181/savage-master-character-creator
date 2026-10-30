export const MAP_FILE_LIMIT:number;
export const MAP_WORLD_LIMIT:number;
export function validMapHeader(bytes:Uint8Array,type:string):boolean;
export function listLocalMaps(worldKey:string):Promise<any[]>;
export function restoreLocalMaps(worldKey:string,maps:any[]):Promise<string>;
export function mapArchiveState(rows:any[]):string;
export function validateMapDetails(details:{name:string;category:string;caption:string}):{name:string;category:string;caption:string};
export function updateLocalMapDetails(worldKey:string,id:string,details:{name:string;category:string;caption:string}):Promise<{name:string;category:string;caption:string}>;
