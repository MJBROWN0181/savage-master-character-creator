import {convexTest} from 'convex-test';
import {expect,test} from 'vitest';
import {makeFunctionReference} from 'convex/server';
import schema from './schema';
import {newWorld} from '../builder-model.mjs';
import {newAtlas} from '../map-atlas.mjs';
import {mapArchiveState} from '../map-files.mjs';
const modules=import.meta.glob('./**/*.ts');
const save=makeFunctionReference<'mutation'>('masterBuilder:save'),list=makeFunctionReference<'query'>('masterBuilder:list'),load=makeFunctionReference<'query'>('masterBuilder:load');
const authorize=makeFunctionReference<'mutation'>('masterBuilder:authorizeArchive');
async function stamp(rows:any[]){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(mapArchiveState(rows)));return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');}
test('worlds stay owner-only and survive private save, update, and load',async()=>{
  const t=convexTest(schema,modules),a=await t.run(ctx=>ctx.db.insert('users',{email:'builder@example.test'})),b=await t.run(ctx=>ctx.db.insert('users',{email:'other@example.test'}));
  const owner=t.withIdentity({subject:a}),other=t.withIdentity({subject:b});
  const world=newWorld();world.name='The Hidden Coast';world.rules.base='original';world.rules.name='Coastal Tales';world.secrets='The tide is alive';
  const id=await owner.mutation(save,{world});expect(await owner.query(load,{id})).toEqual(world);
  expect(await owner.query(list,{})).toMatchObject([{_id:id,name:world.name,baseRules:'Coastal Tales'}]);
  expect(await other.query(list,{})).toEqual([]);expect(await t.query(list,{})).toEqual([]);
  await expect(other.query(load,{id})).rejects.toThrow('World not found');await expect(t.query(load,{id})).rejects.toThrow('World not found');
  await expect(other.mutation(save,{id,world})).rejects.toThrow('World not found');await expect(t.mutation(save,{world})).rejects.toThrow('Sign in');
  world.premise='Travel where the tide remembers.';await expect(owner.mutation(save,{id,world})).rejects.toThrow('UPDATE_REQUIRED');
  const edit=await owner.query(makeFunctionReference<'query'>('masterBuilder:loadForEdit'),{id});
  expect(await owner.mutation(makeFunctionReference<'mutation'>('masterBuilder:saveForEdit'),{id,world,expectedRevision:edit.revision,expectedOwnerScope:edit.ownerScope})).toMatchObject({id,revision:2});
  expect((await owner.query(load,{id})).premise).toBe(world.premise);expect(await owner.query(list,{})).toHaveLength(1);
});

test('world edit guards preserve drafts across conflicts and account changes',async()=>{
 const t=convexTest(schema,modules),a=await t.run(ctx=>ctx.db.insert('users',{})),b=await t.run(ctx=>ctx.db.insert('users',{})),owner=t.withIdentity({subject:a}),other=t.withIdentity({subject:b});
 const editSave=makeFunctionReference<'mutation'>('masterBuilder:saveForEdit'),editLoad=makeFunctionReference<'query'>('masterBuilder:loadForEdit'),identity=makeFunctionReference<'query'>('masterBuilder:editorIdentity');
 expect(await t.query(identity,{})).toBeNull();expect(await owner.query(identity,{})).toBe(a);
 const world=newWorld();world.name='Guarded world';world.rules.base='savageWorlds';
 const created=await owner.mutation(editSave,{world,expectedOwnerScope:a});expect(created.revision).toBe(1);
 const current=await owner.query(editLoad,{id:created.id});expect(current).toMatchObject({ownerScope:a,revision:1,world});
 await expect(other.query(editLoad,{id:created.id})).rejects.toThrow('WORLD_UNAVAILABLE');
 await expect(other.mutation(editSave,{id:created.id,world,expectedOwnerScope:a,expectedRevision:1})).rejects.toThrow('ACCOUNT_CHANGED');
 await expect(owner.mutation(editSave,{id:created.id,world,expectedOwnerScope:a})).rejects.toThrow('UPDATE_REQUIRED');
 await owner.mutation(editSave,{id:created.id,world:{...world,premise:'New saved premise'},expectedOwnerScope:a,expectedRevision:1});
 await expect(owner.mutation(editSave,{id:created.id,world,expectedOwnerScope:a,expectedRevision:1})).rejects.toThrow('WORLD_CONFLICT');
 expect((await owner.query(load,{id:created.id})).premise).toBe('New saved premise');
});
test('server requires a named world and valid rule foundation, independent of client checks',async()=>{
  const t=convexTest(schema,modules),user=await t.run(ctx=>ctx.db.insert('users',{})),owner=t.withIdentity({subject:user});
  const world=newWorld();world.name='A world';await expect(owner.mutation(save,{world})).rejects.toThrow();
  world.rules.base='other';await expect(owner.mutation(save,{world})).rejects.toThrow('Name your rule set');
  world.rules.name='My system';world.customFields=[{id:'a',label:'',value:'Hidden detail'}];await expect(owner.mutation(save,{world})).rejects.toThrow('label');
  world.customFields=[];world.rules.notes='x'.repeat(10001);await expect(owner.mutation(save,{world})).rejects.toThrow('Invalid world');
  expect(await owner.query(list,{})).toEqual([]);
});

test('world archive final authorization is a fresh mutation and rejects sign-out, account changes and stale revisions',async()=>{
 const t=convexTest(schema,modules),ownerId=await t.run(ctx=>ctx.db.insert('users',{})),otherId=await t.run(ctx=>ctx.db.insert('users',{})),owner=t.withIdentity({subject:ownerId}),other=t.withIdentity({subject:otherId});
 const world=newWorld();world.name='Private archive';world.rules.base='original';world.rules.name='Coastal Tales';const id=await owner.mutation(save,{world});
 const args={id,expectedOwnerScope:ownerId,expectedRevision:1,expectedMapStamp:await stamp([])};
 expect(await owner.mutation(authorize,args)).toBe(true);
 await expect(t.mutation(authorize,args)).rejects.toThrow('SIGN_IN_REQUIRED');
 await expect(other.mutation(authorize,args)).rejects.toThrow('ACCOUNT_CHANGED');
 await expect(other.mutation(authorize,{...args,expectedOwnerScope:otherId})).rejects.toThrow('WORLD_UNAVAILABLE');
 await owner.mutation(makeFunctionReference<'mutation'>('masterBuilder:saveForEdit'),{id,world,expectedOwnerScope:ownerId,expectedRevision:1});
 await expect(owner.mutation(authorize,args)).rejects.toThrow('WORLD_CONFLICT');
 const current={...args,expectedRevision:2};expect(await owner.mutation(authorize,current)).toBe(true);
 await t.run(ctx=>ctx.db.patch(id,{ownerId:otherId}));await expect(owner.mutation(authorize,current)).rejects.toThrow('WORLD_UNAVAILABLE');
});

test('world archive gate checks current map metadata, storage bytes and map ownership without returning media URLs',async()=>{
 const t=convexTest(schema,modules),ownerId=await t.run(ctx=>ctx.db.insert('users',{})),otherId=await t.run(ctx=>ctx.db.insert('users',{})),owner=t.withIdentity({subject:ownerId});
 const world=newWorld();world.name='Private maps';world.rules.base='savageWorlds';const id=await owner.mutation(save,{world});
 const raw=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]),storageId=await t.run(ctx=>ctx.storage.store(new Blob([raw],{type:'image/png'})));
 await t.run(ctx=>(ctx.db as any).patch(storageId,{contentType:'image/png'}));
 const mapId=await t.run(ctx=>ctx.db.insert('worldMaps',{ownerId,worldId:id,storageId,name:'Coast',category:'Region',caption:'Private caption',type:'image/png',size:raw.byteLength,createdAt:0,atlas:newAtlas('atlas')}));
 const maps=await owner.query(makeFunctionReference<'query'>('worldMaps:list'),{worldId:id}),args={id,expectedOwnerScope:ownerId,expectedRevision:1,expectedMapStamp:await stamp(maps)};
 expect(await owner.mutation(authorize,args)).toBe(true);
 await t.run(ctx=>ctx.db.patch(mapId,{caption:'Changed caption'}));await expect(owner.mutation(authorize,args)).rejects.toThrow('EXPORT_CHANGED');
 await t.run(ctx=>ctx.db.patch(mapId,{caption:'Private caption',atlas:{...maps[0].atlas,publicTitle:'Changed atlas'}}));await expect(owner.mutation(authorize,args)).rejects.toThrow('EXPORT_CHANGED');
 await t.run(ctx=>ctx.db.patch(mapId,{atlas:maps[0].atlas,ownerId:otherId}));await expect(owner.mutation(authorize,args)).rejects.toThrow('EXPORT_CHANGED');
 await t.run(ctx=>ctx.db.patch(mapId,{ownerId}));await t.run(ctx=>ctx.storage.delete(storageId));await expect(owner.mutation(authorize,args)).rejects.toThrow('EXPORT_CHANGED');
 await t.run(ctx=>ctx.db.delete(mapId));await expect(owner.mutation(authorize,args)).rejects.toThrow('EXPORT_CHANGED');
});
