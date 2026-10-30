import {getAuthUserId} from '@convex-dev/auth/server';
import {mutationGeneric as mutation,queryGeneric as query} from 'convex/server';
import {v} from 'convex/values';
import {validateWorld,ruleSetName} from '../builder-model.mjs';
import {mapArchiveState,MAP_FILE_LIMIT,MAP_WORLD_LIMIT} from '../map-files.mjs';
import {editError} from './characterEditing';

export const editorIdentity=query({args:{},handler:ctx=>getAuthUserId(ctx)});
export const loadForEdit=query({args:{id:v.id('worldBuilds')},handler:async(ctx,{id})=>{
  const ownerId=await getAuthUserId(ctx),row=await ctx.db.get(id);
  if(!ownerId||!row||row.ownerId!==ownerId)editError('WORLD_UNAVAILABLE','World not found.');
  return {id:row._id,ownerScope:ownerId,revision:row.revision??0,updatedAt:row.updatedAt,world:row.world};
}});
export const saveForEdit=mutation({args:{id:v.optional(v.id('worldBuilds')),world:v.any(),expectedRevision:v.optional(v.number()),expectedOwnerScope:v.id('users')},handler:async(ctx,{id,world,expectedRevision,expectedOwnerScope})=>{
  const ownerId=await getAuthUserId(ctx);if(!ownerId)editError('SIGN_IN_REQUIRED','Sign in to save your world.');
  if(ownerId!==expectedOwnerScope)editError('ACCOUNT_CHANGED','Your account changed. Sign in to the account that opened this world.');
  const row=id?await ctx.db.get(id):null;
  if(id&&(!row||row.ownerId!==ownerId))editError('WORLD_UNAVAILABLE','World not found.');
  if(id&&(!Number.isSafeInteger(expectedRevision)||expectedRevision!<0))editError('UPDATE_REQUIRED','Reload your account world before saving.');
  if(row&&(row.revision??0)!==expectedRevision)editError('WORLD_CONFLICT','Your account world changed. Keep your draft and reload the saved copy.');
  if(!id&&expectedRevision!==undefined)editError('INVALID_LOCATOR','Choose a saved world or save a new copy.');
  validateWorld(world);
  const revision=(row?.revision??0)+1,updatedAt=Date.now(),data={name:world.name.trim(),baseRules:ruleSetName(world),world,revision,updatedAt};
  if(id)await ctx.db.patch(id,data);else id=await ctx.db.insert('worldBuilds',{ownerId,...data});
  return {id,revision,updatedAt};
}});

// Use a read-only mutation here so a cached query cannot approve a download
// while offline. The gate reads one current, owner-scoped database snapshot.
export const authorizeArchive=mutation({args:{id:v.id('worldBuilds'),expectedOwnerScope:v.id('users'),expectedRevision:v.number(),expectedMapStamp:v.string()},handler:async(ctx,args)=>{
  const ownerId=await getAuthUserId(ctx);if(!ownerId)editError('SIGN_IN_REQUIRED','Sign in again before downloading your account world archive.');
  if(ownerId!==args.expectedOwnerScope)editError('ACCOUNT_CHANGED','Your account changed. Start the world archive again.');
  const world=await ctx.db.get(args.id);
  if(!world||world.ownerId!==ownerId)editError('WORLD_UNAVAILABLE','World access changed. Start the archive again from your account.');
  if(!Number.isSafeInteger(args.expectedRevision)||args.expectedRevision<0||(world.revision??0)!==args.expectedRevision)editError('WORLD_CONFLICT','Your account world changed. Start the archive again.');
  const maps=await ctx.db.query('worldMaps').withIndex('by_world',q=>q.eq('worldId',args.id)).take(51);
  if(maps.length>50||maps.reduce((sum,map)=>sum+map.size,0)>MAP_WORLD_LIMIT)editError('EXPORT_CHANGED','This world exceeds the account archive map limits. Choose a smaller world.');
  for(const map of maps){
    const info:any=await ctx.db.system.get(map.storageId);
    if(map.ownerId!==ownerId||!info||info.size!==map.size||map.size<16||map.size>MAP_FILE_LIMIT||!['image/png','image/jpeg','image/webp'].includes(map.type)||info.contentType&&info.contentType!==map.type||typeof info.sha256!=='string'||!info.sha256)editError('EXPORT_CHANGED','Original map bytes or map ownership changed. Start the world archive again.');
  }
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(mapArchiveState(maps)));
  const stamp=[...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  if(stamp!==args.expectedMapStamp)editError('EXPORT_CHANGED','Your account maps changed. Start the world archive again.');
  return true;
}});

export const list=query({args:{},handler:async ctx=>{
  const ownerId=await getAuthUserId(ctx);if(!ownerId)return [];
  const rows=await ctx.db.query('worldBuilds').withIndex('by_owner',q=>q.eq('ownerId',ownerId)).collect();
  return rows.sort((a,b)=>b.updatedAt-a.updatedAt).map(({_id,name,baseRules,updatedAt})=>({_id,name,baseRules,updatedAt}));
}});
export const load=query({args:{id:v.id('worldBuilds')},handler:async(ctx,{id})=>{
  const ownerId=await getAuthUserId(ctx),row=await ctx.db.get(id);
  if(!ownerId||!row||row.ownerId!==ownerId)throw new Error('World not found.');
  return row.world;
}});
export const save=mutation({args:{id:v.optional(v.id('worldBuilds')),world:v.any()},handler:async(ctx,{id,world})=>{
  const ownerId=await getAuthUserId(ctx);if(!ownerId)throw new Error('Sign in to save your world.');
  if(id){const row=await ctx.db.get(id);if(!row||row.ownerId!==ownerId)throw new Error('World not found.');editError('UPDATE_REQUIRED','Update the app before saving this world to your account. Your device draft is still here.');}
  validateWorld(world);
  const data={ownerId,name:world.name.trim(),baseRules:ruleSetName(world),world,revision:1,updatedAt:Date.now()};
  return ctx.db.insert('worldBuilds',data);
}});
