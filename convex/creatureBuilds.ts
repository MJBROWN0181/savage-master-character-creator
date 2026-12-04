import {getAuthUserId} from '@convex-dev/auth/server';
import {queryGeneric as query,mutationGeneric as mutation} from 'convex/server';
import {v} from 'convex/values';
import {validateCreature,ruleSetName} from '../creature-model.mjs';
import {editError} from './characterEditing';

async function owner(ctx:any){const id=await getAuthUserId(ctx);if(!id)editError('SIGN_IN_REQUIRED','Sign in to save your creature.');return id;}
async function ownRecord(ctx:any,id:any){const user=await owner(ctx),row=await ctx.db.get(id);if(!row||row.ownerId!==user)editError('CREATURE_UNAVAILABLE','Creature not found.');return {user,row};}
async function canLinkCampaign(ctx:any,id:any,user:any){const campaign=await ctx.db.get(id);if(!campaign)return false;if(campaign.ownerId===user)return true;const member=await ctx.db.query('campaignMembers').withIndex('by_campaign_user',(q:any)=>q.eq('campaignId',id).eq('userId',user)).unique();return member?.role==='gm';}
async function checkLinks(ctx:any,creature:any,user:any){
  for(const value of creature.links.worlds){const id=ctx.db.normalizeId('worldBuilds',value),world=id&&await ctx.db.get(id);if(!world||world.ownerId!==user)editError('INVALID_CREATURE_LINK','A linked world is unavailable. Remove that link or choose one of your worlds.');}
  for(const value of creature.links.campaigns){const id=ctx.db.normalizeId('campaigns',value);if(!id||!await canLinkCampaign(ctx,id,user))editError('INVALID_CREATURE_LINK','A linked campaign is unavailable. Remove that link or choose a campaign you run.');}
}
export const editorIdentity=query({args:{},handler:ctx=>getAuthUserId(ctx)});
export const list=query({args:{worldId:v.optional(v.id('worldBuilds')),campaignId:v.optional(v.id('campaigns'))},handler:async(ctx,args)=>{
  const user=await getAuthUserId(ctx);if(!user)return [];
  if(args.worldId){const world=await ctx.db.get(args.worldId);if(!world||world.ownerId!==user)return [];}
  if(args.campaignId&&!await canLinkCampaign(ctx,args.campaignId,user))return [];
  const rows=await ctx.db.query('creatureBuilds').withIndex('by_owner',q=>q.eq('ownerId',user)).collect();
  return rows.filter(row=>(!args.worldId||row.worldIds.includes(args.worldId))&&(!args.campaignId||row.campaignIds.includes(args.campaignId))).sort((a,b)=>b.updatedAt-a.updatedAt).map(row=>({_id:row._id,name:row.name,baseRules:row.baseRules,revision:row.revision,updatedAt:row.updatedAt,worldIds:row.worldIds,campaignIds:row.campaignIds}));
}});
export const linkOptions=query({args:{},handler:async ctx=>{
  const user=await getAuthUserId(ctx);if(!user)return {worlds:[],campaigns:[]};
  const worlds=await ctx.db.query('worldBuilds').withIndex('by_owner',q=>q.eq('ownerId',user)).collect();
  const owned=await ctx.db.query('campaigns').withIndex('by_owner',q=>q.eq('ownerId',user)).collect(),memberships=await ctx.db.query('campaignMembers').withIndex('by_user',q=>q.eq('userId',user)).collect();
  const joined=await Promise.all(memberships.filter(m=>m.role==='gm').map(m=>ctx.db.get(m.campaignId)));
  const campaigns=[...new Map([...owned,...joined.filter(Boolean)].map((row:any)=>[String(row._id),row])).values()].filter((row:any)=>!row.archived);
  return {worlds:worlds.map(w=>({id:w._id,name:w.name})),campaigns:campaigns.map((c:any)=>({id:c._id,name:c.name}))};
}});
export const loadForEdit=query({args:{id:v.id('creatureBuilds')},handler:async(ctx,{id})=>{const {user,row}=await ownRecord(ctx,id),body=await ctx.db.get(row.contentId);if(!body||body.ownerId!==user)editError('CREATURE_UNAVAILABLE');return {id:row._id,ownerScope:user,revision:row.revision,updatedAt:row.updatedAt,creature:body.creature};}});
export const saveForEdit=mutation({args:{id:v.optional(v.id('creatureBuilds')),creature:v.any(),expectedRevision:v.optional(v.number()),expectedOwnerScope:v.id('users')},handler:async(ctx,args)=>{
  const user=await owner(ctx);if(user!==args.expectedOwnerScope)editError('ACCOUNT_CHANGED','Your account changed.');
  const row=args.id?(await ownRecord(ctx,args.id)).row:null;
  if(row&&(!Number.isSafeInteger(args.expectedRevision)||args.expectedRevision!==row.revision))editError('CREATURE_CONFLICT','Your account copy changed.');
  if(!row&&args.expectedRevision!==undefined)editError('INVALID_CREATURE','Choose a saved creature or create a separate copy.');
  validateCreature(args.creature);await checkLinks(ctx,args.creature,user);
  const revision=(row?.revision??0)+1,updatedAt=Date.now();
  if(row){const body=await ctx.db.get(row.contentId);if(!body||body.ownerId!==user)editError('CREATURE_UNAVAILABLE');await ctx.db.patch(row.contentId,{creature:args.creature});}
  const contentId=row?.contentId||await ctx.db.insert('creatureBuildContents',{ownerId:user,creature:args.creature});
  const data={name:args.creature.name.trim(),baseRules:ruleSetName(args.creature),contentId,worldIds:args.creature.links.worlds,campaignIds:args.creature.links.campaigns,revision,updatedAt};
  const id=args.id||(await ctx.db.insert('creatureBuilds',{ownerId:user,...data}));if(args.id)await ctx.db.patch(args.id,data);
  return {id,revision,updatedAt};
}});
