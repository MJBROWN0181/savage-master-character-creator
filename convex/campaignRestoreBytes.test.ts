import {expect,test,vi} from 'vitest';
import {finishRestoreAsset} from './campaignBuilder';

const CHUNK_BYTES=2*1024*1024;
const NativeBlob=Blob;
const header=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
const hash=async(raw:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw as BufferSource)),n=>n.toString(16).padStart(2,'0')).join('');
function image(size:number){const raw=Uint8Array.from({length:size},(_,i)=>(i*31+17)%251+1);raw.set(header);return raw;}

// Model the deployed isolate's one-consumption Blobs. Node's reusable Blobs in
// convex-test hide reading for a checksum and then storing that same Blob.
class ConsumedBlob extends NativeBlob {
 reads=0;
 async arrayBuffer(){this.reads++;return this.reads===1?super.arrayBuffer():new ArrayBuffer(this.size);}
}
async function fixture(raw:Uint8Array){
 const asset:any={size:raw.byteLength,type:'image/png',sha256:await hash(raw)};
 const chunks=Array.from({length:Math.ceil(raw.length/CHUNK_BYTES)},(_,index)=>({index,size:Math.min(CHUNK_BYTES,raw.length-index*CHUNK_BYTES),storageId:'chunk-'+index}));
 const blobs=new Map(chunks.map(chunk=>[chunk.storageId,new ConsumedBlob([raw.slice(chunk.index*CHUNK_BYTES,(chunk.index+1)*CHUNK_BYTES)],{type:'application/octet-stream'})]));
 const stored:{bytes:Uint8Array,type:string}[]=[];
 const ctx:any={runQuery:vi.fn(async()=>({asset,chunks})),runMutation:vi.fn(async()=>true),storage:{
  get:vi.fn(async(id:string)=>blobs.get(id)??null),
  store:vi.fn(async(blob:Blob)=>{stored.push({bytes:new Uint8Array(await blob.arrayBuffer()),type:blob.type});return 'finished-map';}),
  delete:vi.fn(async()=>{})
 }};
 return {asset,chunks,blobs,stored,ctx,run:()=>(finishRestoreAsset as any)._handler(ctx,{ticket:'qa-ticket'})};
}

test.each([97,CHUNK_BYTES+97])('finalization stores exact %i image bytes with one-consumption storage Blobs',async(size)=>{
 const raw=image(size),f=await fixture(raw);vi.stubGlobal('Blob',ConsumedBlob);
 try{
  expect(await f.run()).toEqual({ready:true});
  expect(f.stored).toHaveLength(1);expect(f.stored[0].type).toBe('image/png');
  expect(await hash(f.stored[0].bytes)).toBe(f.asset.sha256);expect(f.stored[0].bytes.length===raw.length&&f.stored[0].bytes.every((value,index)=>value===raw[index])).toBe(true);
  for(const blob of f.blobs.values())expect(blob.reads).toBe(1);
  expect(f.ctx.runMutation).toHaveBeenCalledWith(expect.anything(),{ticket:'qa-ticket',storageId:'finished-map',sha256:f.asset.sha256});
 }finally{vi.unstubAllGlobals();}
});

test('finalization of an already sealed ticket does not consume or store more bytes',async()=>{
 const f=await fixture(image(97));f.asset.storageId='already-finished';
 expect(await f.run()).toEqual({ready:true});expect(f.ctx.storage.get).not.toHaveBeenCalled();expect(f.ctx.storage.store).not.toHaveBeenCalled();expect(f.ctx.runMutation).not.toHaveBeenCalled();
});

test.each(['missing','truncated','wrong-checksum','invalid-header'])('finalization rejects %s media before storing or sealing',async(kind)=>{
 const raw=image(97);if(kind==='invalid-header')raw[0]=0;
 const f=await fixture(raw);
 if(kind==='missing')f.blobs.clear();
 if(kind==='truncated')f.blobs.set('chunk-0',new ConsumedBlob([raw.slice(0,-1)]));
 if(kind==='wrong-checksum')f.asset.sha256='0'.repeat(64);
 await expect(f.run()).rejects.toThrow();expect(f.ctx.storage.store).not.toHaveBeenCalled();expect(f.ctx.runMutation).not.toHaveBeenCalled();
});

test('failed seal deletes only the newly assembled file',async()=>{
 const f=await fixture(image(97));f.ctx.runMutation.mockRejectedValueOnce(new Error('Lost restore ticket'));
 await expect(f.run()).rejects.toThrow('Lost restore ticket');expect(f.ctx.storage.delete).toHaveBeenCalledExactlyOnceWith('finished-map');
});
