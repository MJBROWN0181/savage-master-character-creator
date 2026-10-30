import React,{useEffect,useRef,useState} from 'react';
import {useConvex,useQuery} from 'convex/react';
import {makeFunctionReference as ref} from 'convex/server';
import {readCampaignArchive} from './campaign-package.mjs';
import {archiveWorld,exportAccountCampaign,restoreBrowserWorld,restoreAccountCampaign,transferMessage,checkTransfer,assetHash,awaitTransferServer} from './campaign-transfer.mjs';
import {fingerprint} from './character-editor.mjs';
import {listLocalMaps,mapArchiveState} from './map-files.mjs';
import {CampaignDestinations} from './campaign-destinations.jsx';
import {CampaignWorldReference} from './campaign-world-reference.jsx';
import './campaign-transfer.css';

function requestDownload(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=(name||'my-campaign').replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,80)+'.zip';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
const mapFingerprint=mapArchiveState;
function useTransfer(context,{disabled=false,onBusy}={}){
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[progress,setProgress]=useState(null);
  const state=useRef({context,busy:false,generation:0,controller:null}),busyCallback=useRef(onBusy);busyCallback.current=onBusy;
  if(state.current.context!==context){state.current.controller?.abort();state.current={context,busy:false,generation:state.current.generation+1,controller:null};}
  useEffect(()=>{const current=state.current;setBusy(false);setStatus('');setProgress(null);return()=>{current.controller?.abort();current.generation++;if(current.busy){current.busy=false;busyCallback.current?.(false);}};},[context]);
  async function run(action){
    if(disabled||state.current.busy)return;
    const current=state.current,token=++current.generation,controller=new AbortController();current.busy=true;current.controller=controller;
    const active=()=>state.current===current&&current.generation===token;
    setBusy(true);setStatus('');setProgress(null);busyCallback.current?.(true);
    try{await action({signal:controller.signal,active,progress:value=>{if(active())setProgress(value);},message:value=>{if(active())setStatus(value);}});}
    catch(error){if(active())setStatus(transferMessage(error));}
    finally{if(active()){current.busy=false;current.controller=null;setBusy(false);setProgress(null);busyCallback.current?.(false);}}
  }
  return {busy,status,progress,run,cancel:()=>state.current.controller?.abort()};
}
function TransferStatus({transfer}){
  const p=transfer.progress;
  return <><p className="transfer-status" role="status" aria-live="polite">{transfer.busy?(p?.phase||'Preparing your campaign copy…'):transfer.status}</p>{transfer.busy&&<div className="transfer-progress"><progress aria-label="Campaign transfer" {...(p?.total?{max:p.total,value:p.completed||0}:{})}/><button type="button" className="secondary" onClick={transfer.cancel}>Cancel transfer</button></div>}</>;
}
export function ArchivePreview({archive}){
  const d=archive.document;
  return <div className="transfer-preview"><h3>{d.name||'Untitled world'}</h3><p>{d.maps.length} maps · {d.adventures.length} adventures · {d.scenes.length} scenes · {d.records.length} library records · {d.sessions.length} sessions · {d.characters.length} character source files</p><p>This is a private GM archive. It can contain hidden lore and character notes. Restore creates a new copy.</p>{d.characters.length>0&&<p>Character source files stay in this ZIP. Open them through the existing character backup tools when you choose.</p>}</div>;
}
export function WorldArchiveTools({world,onRestore,disabled=false,onBusy,accountWorldId=null,cloud=null}){
  const [preview,setPreview]=useState(null),source=useRef(world);source.current=world;
  const transfer=useTransfer(world.mapKey+'|'+(accountWorldId||'browser')+'|'+(cloud?.ownerScope||''),{disabled,onBusy});
  useEffect(()=>setPreview(null),[world.mapKey,accountWorldId,cloud?.ownerScope]);
  const locked=disabled||transfer.busy;
  return <details className="campaign-transfer"><summary>Complete world archive</summary><p>Keep world text, original map images and atlas annotations together in a private ZIP. The included reader opens offline.</p>
    <p className="builder-caption">{accountWorldId?'Includes browser maps and maps saved to this account world.':'Includes this browser world and its browser maps. Open an account world to include its account maps.'} Up to 50 maps / 200 MB per archive. Character drafts are kept in their own workshops.</p>
    <div className="transfer-actions"><button type="button" disabled={locked} onClick={()=>transfer.run(async op=>{
      const frozen=structuredClone(source.current),before=fingerprint(frozen),localMaps=await listLocalMaps(frozen.mapKey);let accountMaps=[],record=null;
      if(accountWorldId){record=await cloud.load(accountWorldId);accountMaps=await cloud.loadMaps(accountWorldId);}
      const result=await archiveWorld(frozen,{accountMaps,listMaps:async()=>localMaps,signal:op.signal,onProgress:op.progress,finalCheck:async()=>{
        if(fingerprint(source.current)!==before)throw new Error('Your world draft changed. Make a fresh archive before downloading.');
        if(accountWorldId){
          op.progress({phase:'Confirming current account access',completed:0,total:1});
          const expectedMapStamp=await assetHash(new Blob([mapArchiveState(accountMaps)]));
          if(await awaitTransferServer(cloud.authorizeArchive({id:accountWorldId,expectedOwnerScope:record.ownerScope,expectedRevision:record.revision,expectedMapStamp}),{signal:op.signal})!==true)throw new Error('Your account world or maps changed. Make a fresh archive.');
        }
        if(fingerprint(source.current)!==before)throw new Error('Your world draft changed. Make a fresh archive before downloading.');
        if(mapFingerprint(await listLocalMaps(frozen.mapKey))!==mapFingerprint(localMaps))throw new Error('Your browser maps changed. Make a fresh archive.');
      }});
      checkTransfer(op.signal);if(op.active()){requestDownload(result.blob,result.document.name);op.message('Private world ZIP download requested. Keep the saved file as your complete backup.');}
    })}>Download private world ZIP</button>
    <label className="transfer-file">Inspect world ZIP<input type="file" accept=".zip,application/zip" disabled={locked} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)transfer.run(async op=>{const archive=await readCampaignArchive(file,{signal:op.signal,onProgress:op.progress});if(op.active()){setPreview(archive);op.message('Archive checked. Review it before opening a new world copy.');}});}}/></label></div>
    {preview&&<><ArchivePreview archive={preview}/><button type="button" disabled={locked||!preview.document.world} onClick={()=>transfer.run(async op=>{
      if(!window.confirm('Open a new world copy from this archive and replace this world draft? Download the current draft first if you want to keep it.'))return;
      const restored=await restoreBrowserWorld(preview,{signal:op.signal});if(op.active()){if(onRestore(restored)===false){op.message('Map copy restored, but the world draft could not be saved on this device. Keep the ZIP and free browser storage before retrying.');return;}setPreview(null);op.message('New browser world restored with its maps. Existing account records and character drafts are unchanged.');}
    })}>Open a new browser world copy</button><button type="button" className="secondary" disabled={locked} onClick={()=>setPreview(null)}>Close archive preview</button></>}
    <CampaignDestinations rules={world.rules} name={world.name}/>
    <TransferStatus transfer={transfer}/>
  </details>;
}
export function CampaignTransfer({data,characters=[],onRestored}){
  const client=useConvex(),isOwner=data?.isOwner===true,campaignId=data?.campaignId||'';
  const linked=useQuery(ref('campaignBuilder:load'),isOwner?{campaignId}:'skip');
  const worlds=useQuery(ref('masterBuilder:list'),isOwner?{}:'skip');
  const [worldId,setWorldId]=useState(''),[selected,setSelected]=useState([]),[preview,setPreview]=useState(null);
  const transfer=useTransfer(campaignId+'|'+(linked?.ownerScope||''));
  useEffect(()=>{setWorldId('');setSelected([]);setPreview(null);},[campaignId,linked?.ownerScope]);
  const eligible=characters.filter(c=>(['dnd5e','pathfinder2e'].includes(c.setting)?c.setting:'savageWorlds')===data?.system);
  return <section className="campaign-transfer"><span className="sm-kicker">Your world, ready to travel</span><h2>Campaign archive</h2>
    {isOwner?<><p>{linked?.world?`World: ${linked.world.name} · linked revision ${linked.worldRevision}`:'Connect an owned world, or archive this campaign’s existing preparation.'}</p><p className="builder-caption">The linked world and account maps are copied at this revision. Later changes to the source world do not change this campaign.</p>
      <form onSubmit={e=>{e.preventDefault();transfer.run(async op=>{
        const world=await client.query(ref('masterBuilder:loadForEdit'),{id:worldId});checkTransfer(op.signal);
        const local=await listLocalMaps(world.world.mapKey);
        if(local.length&&!window.confirm(`${local.length} maps are still in this browser. Move them to the account world first to include them. Link the saved account maps only?`))return;
        if(linked?.world&&!window.confirm('Replace this campaign’s linked world and maps with the selected saved revision? Existing source worlds and scene notes remain unchanged.'))return;
        await client.mutation(ref('campaignBuilder:linkWorld'),{campaignId,worldId,expectedWorldRevision:world.revision,expectedCampaignRevision:linked.revision});
        if(op.active())op.message('World revision and its saved maps linked to this campaign.');
      });}}><label>Saved world<select value={worldId} onChange={e=>setWorldId(e.target.value)} disabled={transfer.busy}><option value="">Choose an owned world</option>{worlds?.map(w=><option key={w._id} value={w._id}>{w.name}</option>)}</select></label><button disabled={transfer.busy||!linked||!worldId}>Link saved world revision</button></form>
      <CampaignWorldReference isOwner={isOwner} campaignId={campaignId} ownerScope={linked?.ownerScope} world={linked?.world} worldRevision={linked?.worldRevision} maps={linked?.maps}/>
      <fieldset className="transfer-characters" disabled={transfer.busy}><legend>Your character source files (optional)</legend><p>Selected complete backups include your character's story and notes. Other players' characters and all private journals stay out.</p>{eligible.length?eligible.map(c=><label key={c._id}><input type="checkbox" checked={selected.includes(c._id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,c._id]:ids.filter(id=>id!==c._id))}/>{c.name}</label>):<p>No matching saved characters in your account. You can still archive campaign preparation.</p>}</fieldset>
      <button type="button" disabled={transfer.busy||!linked} onClick={()=>transfer.run(async op=>{const result=await exportAccountCampaign(client,{campaignId,characterIds:selected},{signal:op.signal,onProgress:op.progress});if(op.active()){requestDownload(result.blob,result.document.name);op.message('Private campaign ZIP download requested. Keep its original source files and offline reader.');}})}>Download private campaign ZIP</button>
      <CampaignDestinations name={data.name} rules={data.rulesProfile||{base:data.system||'',name:'',edition:linked?.world?.rules.edition||'',setting:''}}/>
    </>:<p>{data?'The campaign owner manages its world and private preparation archive.':'Choose an owned campaign to link its world or download preparation.'} You can restore an existing archive as a new campaign below.</p>}
    <details className="transfer-import"><summary>Restore a campaign archive</summary><p>Inspect a private Savage Master ZIP, then restore it to a new account campaign. Existing campaigns and character drafts stay in place.</p><label className="transfer-file">Choose campaign ZIP<input type="file" accept=".zip,application/zip" disabled={transfer.busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)transfer.run(async op=>{const archive=await readCampaignArchive(file,{signal:op.signal,onProgress:op.progress});if(op.active()){setPreview({...archive,requestId:crypto.randomUUID()});op.message('Archive checked. No account records have been changed.');}});}}/></label>
      {preview&&<><ArchivePreview archive={preview}/><button type="button" disabled={transfer.busy} onClick={()=>transfer.run(async op=>{const result=await restoreAccountCampaign(client,preview,{requestId:preview.requestId,signal:op.signal,onProgress:op.progress});if(op.active()){setPreview(null);onRestored?.(result.campaignId);op.message('New account campaign restored. Character source files remain in your archive.');}})}>Restore as a new account campaign</button><button type="button" className="secondary" disabled={transfer.busy} onClick={()=>setPreview(null)}>Close archive preview</button></>}
    </details><TransferStatus transfer={transfer}/>
  </section>;
}
