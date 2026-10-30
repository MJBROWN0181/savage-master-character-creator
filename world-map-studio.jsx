import React,{useEffect,useRef,useState} from 'react';
import {useAction,useMutation,useQuery} from 'convex/react';
import {makeFunctionReference as ref} from 'convex/server';
import {listLocalMaps,saveLocalMap,removeLocalMap,updateLocalMap,updateLocalMapDetails,validateMapDetails,validateMapFile,mapArchiveState} from './map-files.mjs';
import {atlasFor} from './map-atlas.mjs';
import {MapAtlasEditor} from './map-atlas-editor.jsx';

const tools=[
  {name:'Inkarnate',url:'https://inkarnate.com/',kind:'Worlds, cities & battle maps',description:'A browser editor with illustrated map styles. Start with a free plan or choose a paid tier.',workflow:'Export your finished map as an image, then upload it here.',source:'https://inkarnate.com/faq/'},
  {name:'Azgaar’s Fantasy Map Generator',url:'https://azgaar.github.io/Fantasy-Map-Generator/',kind:'Worlds & regions',description:'A free, open source world generator with cultures, states, terrain, and settlements.',workflow:'Export as PNG or JPEG. Keep the .map project in Azgaar for future editing.',source:'https://github.com/Azgaar/Fantasy-Map-Generator/wiki/Knowledge-Base'},
  {name:'Dungeondraft',url:'https://dungeondraft.net/',kind:'Dungeons & battle maps',description:'A paid desktop editor with dungeon generation, terrain tools, and lighting. Works offline.',workflow:'Upload a rendered image here. Universal VTT data is a possible future import.',source:'https://dungeondraft.net/'},
  {name:'Wonderdraft',url:'https://wonderdraft.net/',kind:'Worlds & continents',description:'A paid desktop editor for coastlines, rivers, roads, and illustrated world maps. Works offline.',workflow:'Export your finished world map as an image, then upload it here.',source:'https://wonderdraft.net/'},
];
export function MapTools(){return <details className="map-tools"><summary>Recommended map-making tools</summary><p>Create a map in one of these tools, export a PNG, JPEG, or WebP image, and upload it to your world. Editors open in a new tab.</p><div className="map-tools-grid">{tools.map(t=><article key={t.name}><small>{t.kind}</small><h3>{t.name}</h3><p>{t.description}</p><p className="builder-caption">{t.workflow}</p><a href={t.url} target="_blank" rel="noopener noreferrer">Open {t.name} ↗</a><a className="map-source" href={t.source} target="_blank" rel="noopener noreferrer">Official details</a></article>)}</div><p className="builder-caption">Tools checked October 2, 2026. Visit the official sites for current plans and export options.</p></details>;}
function MapLibrary({worldKey,world,cloud=null,disabled=false,onBusy,readOnly=false}){
  const [local,setLocal]=useState([]),[localState,setLocalState]=useState('loading'),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[name,setName]=useState(''),[category,setCategory]=useState(''),[caption,setCaption]=useState(''),[selected,setSelected]=useState(null),[preview,setPreview]=useState(null),[editing,setEditing]=useState(null),[moveReceipts,setMoveReceipts]=useState({});
  const input=useRef(null),detailsDialog=useRef(null),working=useRef(false),receipts=useRef(new Map());
  const localRows=rows=>rows.map(row=>({...row,url:URL.createObjectURL(row.blob)}));
  useEffect(()=>{let active=true,urls=[];setLocal([]);setLocalState('loading');setSelected(null);setPreview(null);setEditing(null);setStatus('');receipts.current.clear();setMoveReceipts({});
    listLocalMaps(worldKey).then(rows=>{if(!active)return;setLocal(rows.map(row=>{const url=URL.createObjectURL(row.blob);urls.push(url);return {...row,url};}));setLocalState('ready');}).catch(()=>{if(active){setLocalState('failed');setStatus('Browser map storage is unavailable. Use account saving or keep your original map files.');}});
    return ()=>{active=false;urls.forEach(url=>URL.revokeObjectURL(url));};
  },[worldKey]);
  useEffect(()=>()=>{local.forEach(row=>URL.revokeObjectURL(row.url));},[local]);
  useEffect(()=>{if(!editing)return;const node=detailsDialog.current;node.showModal();return()=>node.close();},[editing?.key]);
  async function refresh(){const rows=localRows(await listLocalMaps(worldKey));setLocal(rows);setLocalState('ready');return rows;}
  async function run(fn){if(working.current||disabled)return;working.current=true;setBusy(true);onBusy?.(true);setStatus('');try{await fn();}catch(e){const message=typeof e?.message==='string'?e.message:typeof e==='string'?e:'';setStatus(message.includes('[CONVEX')?'Could not confirm this account map request. Your edits are still here. Check the account library and connection before retrying.':message||'Could not store this map. Keep the original file and try again.');}finally{working.current=false;setBusy(false);onBusy?.(false);}}
  const locked=busy||disabled;
  async function upload(e){e.preventDefault();if(!selected)return;await run(async()=>{await validateMapFile(selected);const details={name:name.trim()||selected.name.slice(0,160),category,caption};if(cloud){await cloud.upload(selected,details);setStatus('Map saved to this world in your account.');}else{await saveLocalMap(worldKey,selected,details);await refresh();setStatus('Map saved in this browser. Keep your original file as a backup.');}setName('');setCategory('');setCaption('');setSelected(null);if(input.current)input.current.value='';});}
  function show(map){if(editing){setStatus('Save or cancel your map details before opening the atlas.');return;}setPreview(map);}
  function editDetails(map){if(editing&&editing.key!==map.key){setStatus('Save or cancel the map details you are editing first.');return;}setEditing({key:map.key,target:{id:map.id,_id:map._id,local:map.local,name:map.name,category:map.category,caption:map.caption},name:map.name,category:map.category,caption:map.caption});setStatus('');}
  async function saveDetails(e,map){e.preventDefault();if(!map.local&&cloud?.maps!==undefined&&!cloud.maps.some(row=>row._id===map._id)){setStatus('This account map is no longer available. Your detail draft is still here.');return;}await run(async()=>{const details=validateMapDetails(editing);if(map.local){await updateLocalMapDetails(worldKey,map.id,details);await refresh();}else await cloud.updateDetails(map._id,details);setEditing(null);setStatus('Map details saved.');});}
  async function moveToAccount(map){await run(async()=>{
    let receipt=receipts.current.get(map.id);
    if(!receipt){
      if(cloud.maps?.some(row=>atlasFor(row).id===atlasFor(map).id)){setStatus('An account copy of this map already exists. Compare it with the browser copy before deleting either copy.');return;}
      const id=await cloud.upload(map.blob,{name:map.name,category:map.category,caption:map.caption,atlas:atlasFor(map)});
      if(typeof id!=='string'||!id)throw new Error('Could not confirm the account copy. Your browser map is still here. Check the account library before retrying.');
      receipt={id,source:mapArchiveState([map])};receipts.current.set(map.id,receipt);setMoveReceipts(values=>({...values,[map.id]:true}));
    }
    try{
      const rows=await listLocalMaps(worldKey),current=rows.find(row=>row.id===map.id);
      if(current&&mapArchiveState([current])!==receipt.source)throw new Error('Your browser copy changed and has been kept.');
      if(current)await removeLocalMap(map.id);
      setLocal(localRows(rows.filter(row=>row.id!==map.id)));setLocalState('ready');setStatus('Map moved to your account world.');
    }catch(error){throw new Error('The account copy was saved. '+(error?.message==='Your browser copy changed and has been kept.'?error.message:'The browser copy could not be removed. Use Finish account move to retry without uploading again.'));}
  });}
  async function saveAnnotations(atlas){
    if(preview.local){await updateLocalMap(worldKey,preview.id,atlas);const rows=await refresh();setPreview({...rows.find(row=>row.id===preview.id),key:preview.key,local:true});}
    else{await cloud.update(preview._id,atlas);setPreview({...preview,atlas});}
    setStatus('Map annotations saved.');
  }
  const cards=[...local.map(row=>({...row,key:row.id,local:true})),...(cloud?.maps||[]).map(row=>({...row,key:row._id,local:false}))];
  const editingUnavailable=!!editing&&!cards.some(map=>map.key===editing.key)&&(editing.target.local?localState==='ready':cloud?.maps!==undefined);
  return <div className="map-studio"><p>Upload maps for your world, regions, towns, cities, dungeons, or encounters. Open a map to add locations, lore, routes, borders, and printable handouts.</p><p className="builder-caption">PNG, JPEG, or WebP · up to 20 MB per map · 50 maps / 200 MB per world in each library. {cloud?'New uploads save to this account world.':'Uploads stay in this browser. Save or open an account world to keep maps across devices.'} Use Complete world archive to keep world text, original images, and atlas annotations together in one private ZIP. You can also download originals and annotation backups separately.</p>
    {!readOnly&&<form className="map-upload-form" onSubmit={upload}><fieldset disabled={locked}><label>Choose a map image<input ref={input} type="file" required accept="image/png,image/jpeg,image/webp" onChange={e=>setSelected(e.target.files?.[0]||null)}/></label><div className="builder-grid"><label>Map name (optional)<input maxLength={160} value={name} onChange={e=>setName(e.target.value)} placeholder="Defaults to the filename"/></label><label>Map category (optional)<input maxLength={160} value={category} onChange={e=>setCategory(e.target.value)} list="map-categories" placeholder="World, region, city, dungeon…"/><datalist id="map-categories">{['World','Region','Town','City','Dungeon','Battle map','Other'].map(v=><option key={v} value={v}/>)}</datalist></label></div><label>Map notes (optional)<textarea maxLength={2000} value={caption} onChange={e=>setCaption(e.target.value)} placeholder="Location, scale, source, or private GM notes"/></label><button disabled={!selected||locked}>{busy?'Saving map…':'Upload map'}</button></fieldset></form>}
    {!editing&&<p role="status" aria-live="polite">{status}</p>}{localState==='loading'&&<p>Loading browser maps…</p>}{cloud&&cloud.maps===undefined&&<p>Loading account maps…</p>}
    {cards.length===0&&localState==='ready'&&(!cloud||cloud.maps!==undefined)&&<div className="map-empty"><h3>Your atlas starts here</h3><p>Upload your first map, or use one of the recommended editors below.</p></div>}
    <div className="map-gallery">{cards.map(map=><article key={map.key}>
      <button type="button" className="map-preview" disabled={locked||!map.url} onClick={()=>show(map)} aria-label={'Preview '+map.name}><img loading="lazy" src={map.url||undefined} alt={map.name}/></button>
      <h3>{map.name}</h3><small>{map.category||'Map'} · {(map.size/1048576).toFixed(1)} MB · {map.local?'This browser':'Account world'}</small>
      {map.caption&&<p className="notes">{map.caption}</p>}
      <div className="map-actions">
        {map.url&&<a href={map.url} target="_blank" rel="noopener noreferrer" download={map.filename||map.name}>Open / download</a>}
        {!readOnly&&<button type="button" className="secondary" disabled={locked||!!editing||!!moveReceipts[map.id]} onClick={()=>editDetails(map)}>Edit map details</button>}
        {!readOnly&&map.local&&cloud&&<button type="button" className="secondary" disabled={locked||!!editing} onClick={()=>moveToAccount(map)}>{moveReceipts[map.id]?'Finish account move':'Save map to account'}</button>}
        {!readOnly&&<button type="button" className="secondary" disabled={locked||!!editing} onClick={()=>{if(confirm('Delete '+map.name+' from '+(map.local?'this browser':'this account world')+'? Keep a downloaded copy if you need it.'))run(async()=>{if(map.local){await removeLocalMap(map.id);await refresh();}else await cloud.remove(map._id);setStatus('Map deleted.');});}}>Delete map</button>}
      </div>
    </article>)}</div>
      {editing&&<dialog ref={detailsDialog} className="map-dialog map-details-dialog" aria-label={'Edit map details for '+editing.target.name} onCancel={e=>{e.preventDefault();if(!locked&&(editing.name===editing.target.name&&editing.category===editing.target.category&&editing.caption===editing.target.caption||confirm('Discard unsaved map detail changes?')))setEditing(null);}}><form className="map-upload-form" onSubmit={e=>saveDetails(e,editing.target)}><fieldset disabled={locked}>
        <legend>Edit map details</legend>
        {editingUnavailable&&<p role="alert">This map is no longer available in the library. Your detail draft is kept here. Copy any text you need, then cancel to close.</p>}
        <p role="status" aria-live="polite">{busy?'Saving map details…':status}</p>
        <label>Map name<input required maxLength={160} value={editing.name} onChange={e=>setEditing({...editing,name:e.target.value})}/></label>
        <label>Map category<input maxLength={160} value={editing.category} onChange={e=>setEditing({...editing,category:e.target.value})}/></label>
        <label>Private map notes<textarea maxLength={2000} value={editing.caption} onChange={e=>setEditing({...editing,caption:e.target.value})}/></label>
        <p className="builder-caption">These notes are GM reference. Player map exports use the approved atlas notes.</p>
        <div className="map-actions"><button type="submit" disabled={editingUnavailable}>Save map details</button><button type="button" className="secondary" onClick={()=>{setEditing(null);setStatus('Map detail edits cancelled.');}}>Cancel map details</button></div>
      </fieldset></form></dialog>}
    {preview&&<MapAtlasEditor key={preview.key} map={preview} maps={cards} world={world} readOnly={readOnly} onSave={saveAnnotations} onClose={next=>setPreview(next||null)} onBusy={value=>{setBusy(value);onBusy?.(value);}}/>}
    {!readOnly&&<MapTools/>}
  </div>;
}
export function LocalWorldMaps(props){return <MapLibrary {...props}/>;}
export function AccountWorldMaps({worldId,...props}){
  const maps=useQuery(ref('worldMaps:list'),{worldId}),uploadUrl=useMutation(ref('worldMaps:uploadUrl')),finish=useAction(ref('worldMaps:finishUpload')),remove=useMutation(ref('worldMaps:remove')),update=useMutation(ref('worldMaps:updateAtlas')),updateDetails=useMutation(ref('worldMaps:updateDetails'));
  async function upload(file,details){await validateMapFile(file);const {url,ticket}=await uploadUrl({worldId});const response=await fetch(url,{method:'POST',headers:{'Content-Type':file.type},body:file});if(!response.ok)throw new Error('Map upload failed. Try again.');const {storageId}=await response.json();return finish({ticket,storageId,...details});}
  return <MapLibrary {...props} cloud={{maps,upload,remove:id=>remove({id}),update:(id,atlas)=>update({id,atlas}),updateDetails:(id,details)=>updateDetails({id,...details})}}/>;
}
