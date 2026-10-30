import {Zip, ZipPassThrough, UnzipInflate, UnzipPassThrough} from 'fflate';
import {CAMPAIGN_LIMITS, validateCampaignDocument} from './campaign-model.mjs';
import {validMapHeader} from './map-files.mjs';
import {worldSections} from './builder-model.mjs';

const encode=value=>new TextEncoder().encode(value);
const decode=value=>new TextDecoder('utf-8',{fatal:true}).decode(value);
const json=value=>JSON.stringify(value,null,2)+'\n';
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const digest=async bytes=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
function check(signal){if(signal?.aborted)throw new DOMException('Campaign archive cancelled.','AbortError');}
function progress(options,phase,completed,total){check(options.signal);options.onProgress?.({phase,completed,total});check(options.signal);}
const strict=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&fields.every(k=>Object.hasOwn(value,k));
const same=(a,b)=>json(a)===json(b);
function entryLimit(path){return path==='manifest.json'?200000:path==='campaign.json'?CAMPAIGN_LIMITS.documentBytes:path.startsWith('assets/')?CAMPAIGN_LIMITS.mapBytes:CAMPAIGN_LIMITS.textFileBytes;}
function checkEntrySize(path,size){
 if(size>entryLimit(path))throw new Error(path==='reader/index.html'?'The generated campaign reader exceeds the 20 MB per-file archive limit. Export fewer character sources or a smaller campaign, then try again. Your existing work is unchanged.':`Campaign file ${path} exceeds its archive size limit. Export a smaller selection, then try again. Your existing work is unchanged.`);
}
function pathAllowed(path){return ['manifest.json','campaign.json','reader/index.html','documents/overview.md','documents/world.md','attribution.md','import-guide.md','loss-report.json'].includes(path)||/^(?:documents\/(?:adventure|scene|record|session)-[A-Za-z0-9_-]{1,120}\.md|characters\/[A-Za-z0-9_-]{1,120}\/source\.json|assets\/maps\/[A-Za-z0-9_-]{1,120}\.(?:png|jpg|webp))$/.test(path);}
function textBlock(title,text){return `## ${title}\n\n${text}\n\n`;}
function markdownText(value){return String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/([\\`*_{}\[\]()#+.!|~-])/g,'\\$1');}
const md=value=>markdownText(value);
function documentCounts(doc){const counts={adventures:doc.adventures.length,scenes:doc.scenes.length,maps:doc.maps.length,characters:doc.characters.length};return doc.version===2?{...counts,records:doc.records.length,sessions:doc.sessions.length}:counts;}
function lossReport(doc){if(doc.version===2)return {version:2,audience:'gm-private',scope:'canonical-archive',nativeVttImport:false,losses:[],limitations:['This entire archive is GM private, including record bodies, GM notes, encounter preparation, session outcomes, and unpublished recaps. Party visibility and published flags do not make this ZIP safe to share.','System-tagged stat blocks are user-entered reference text, without mechanical conversion or VTT automation.','Preparation master/run ownership, membership, and source-revision authority are not transferred by this document.','Player packets, field-scoped character grants, and native VTT campaign importers are outside this archive version.','Raster maps and atlas travel routes do not contain walls, doors, lights, or VTT scene geometry.','Character source files are included; open them using the existing character backup tools.'],counts:documentCounts(doc)};return {version:1,audience:'gm-private',scope:'canonical-archive',nativeVttImport:false,losses:[],limitations:['This private archive includes the entire selected world, scene preparation, map annotations, and owned character sources.','Library records, reusable masters/runs, sessions, player packets, and character grants are outside this archive version.','Raster maps and atlas travel routes do not contain walls, doors, lights, or VTT scene geometry.','Character source files are included; open them using the existing character backup tools.','No native VTT campaign importer is included or qualified.'],counts:{adventures:doc.adventures.length,scenes:doc.scenes.length,maps:doc.maps.length,characters:doc.characters.length}};}
export function campaignArchivePreflight(document){
 validateCampaignDocument(document,{draft:true});
 return {audience:'gm-private',assetResolutionRequired:document.maps.length>0,counts:documentCounts(document),assetBytes:document.maps.reduce((sum,map)=>sum+map.size,0),warnings:lossReport(document).limitations,losses:[]};
}
async function validateNativeSources(document,signal){
 for(const row of document.characters){
  check(signal);
  if(row.system==='dnd5e'){const {validateDndCharacter}=await import('./dnd-validation.mjs');check(signal);validateDndCharacter(row.snapshot.character);}
  else if(row.system==='pathfinder2e'){
   const [{validate,issues},{pfChoiceError}]=await Promise.all([import('./pathfinder-model.mjs'),import('./pathfinder-choice-limits.mjs')]);check(signal);const c=row.snapshot.character;validate(c);
   if(issues(c).length||[{ranks:c.ranks},{feats:c.feats},{spellbook:c.spellbook},...(c.castingState?[{castingState:c.castingState}]:[])].some(p=>pfChoiceError(c,p)))throw new Error('Incomplete Pathfinder character source.');
  }
  await pause();
 }
}
function readableFiles(doc){
 if(doc.version===2)return readableFilesV2(doc);
 const files=new Map(),rules=[doc.rules.name||doc.rules.base,doc.rules.edition,doc.rules.setting].filter(Boolean).join(' · ');
 const add=(path,value)=>files.set(path,encode(value));
 let overview=`# ${md(doc.name||'Campaign draft')}\n\nGM PRIVATE — contains private preparation and character notes.\n\nRules: ${md(rules||'Not chosen')}\n\n`;
 overview+=textBlock('Adventures',doc.adventures.map(a=>`- [${md(a.title||'Untitled adventure')}](adventure-${a.id}.md)`).join('\n'));
 overview+=textBlock('Maps',doc.maps.map(m=>`- [${md(m.name)}](../${m.assetPath}) — ${md(m.caption)}`).join('\n'));
 overview+=textBlock('Character sources',doc.characters.map(c=>`- [${md(c.name)}](../characters/${c.id}/source.json) — ${md(c.system)}, current play state`).join('\n'));
 add('documents/overview.md',overview);
 let worldMd='# World reference — GM PRIVATE\n\n';
 if(doc.world){worldMd+=`# ${md(doc.world.name||'World draft')}\n\n`;for(const [field,label] of worldSections)worldMd+=textBlock(label,md(doc.world[field]));worldMd+=textBlock('Rules profile',md(json(doc.world.rules)));worldMd+=textBlock('Play style',md(json(doc.world.playStyle)));for(const row of doc.world.houseRules)worldMd+=textBlock(row.name||'House rule',md(row.category)+'\n\n'+md(row.text));for(const row of doc.world.customFields)worldMd+=textBlock(row.label||'Custom field',md(row.value));}else worldMd+='No world copy was selected.\n';
 add('documents/world.md',worldMd);
 for(const a of doc.adventures)add(`documents/adventure-${a.id}.md`,`# ${md(a.title||'Untitled adventure')}\n\nGM PRIVATE\n\n`+doc.scenes.filter(s=>s.adventureId===a.id).map(s=>`- [${md(s.title||'Untitled scene')}](scene-${s.id}.md)`).join('\n')+'\n');
 for(const s of doc.scenes)add(`documents/scene-${s.id}.md`,`# ${md(s.title||'Untitled scene')}\n\nGM PRIVATE\n\n`+textBlock('Private GM preparation',md(s.notes))+textBlock('Player-facing text (still part of this private archive)',md(s.playerText)));
 for(const c of doc.characters)add(`characters/${c.id}/source.json`,json(c.snapshot));
 const paragraph=(title,value)=>`<h3>${escape(title)}</h3><div class="text">${escape(value)}</div>`;
 let content=`<header><p class="eyebrow">Savage Master · Campaign archive</p><h1>${escape(doc.name||'Campaign draft')}</h1><p class="private">GM PRIVATE · This entire archive includes private lore, preparation, annotations, and owned character notes. Share only after reviewing every file.</p><p>${escape(rules||'Rules not chosen')}</p><p>Read offline. Use your browser’s Print command to print or save a PDF.</p></header><nav aria-label="Campaign contents"><a href="#world">World</a><a href="#adventures">Adventures and scenes</a><a href="#maps">Maps and annotations</a><a href="#characters">Character sources</a><a href="../import-guide.md">Import guide</a></nav>`;
 content+='<section id="world"><h2>World reference</h2>';
 if(doc.world){content+=`<h3>${escape(doc.world.name||'World draft')}</h3>`;for(const [key,label] of worldSections)content+=paragraph(label,doc.world[key]);content+=paragraph('Rule foundation and table notes',json(doc.world.rules))+paragraph('Play style',json(doc.world.playStyle));for(const row of doc.world.houseRules)content+=paragraph('House rule: '+row.name,row.category+'\n'+row.text);for(const row of doc.world.customFields)content+=paragraph(row.label,row.value);}else content+='<p>No world copy was selected.</p>';
 content+='</section><section id="adventures"><h2>Adventures and scenes</h2>';
 for(const a of doc.adventures){content+=`<article id="adventure-${a.id}"><h3>${escape(a.title||'Untitled adventure')}</h3>`;for(const s of doc.scenes.filter(row=>row.adventureId===a.id))content+=`<article id="scene-${s.id}"><h4>${escape(s.title||'Untitled scene')}</h4>${paragraph('Private GM preparation',s.notes)}${paragraph('Player-facing text',s.playerText)}</article>`;content+='</article>';}
 content+='</section><section id="maps"><h2>Maps and annotations</h2>';
 for(const map of doc.maps){content+=`<article id="map-${map.atlas.id}"><h3>${escape(map.name)}</h3><p>${escape(map.category)}</p><a href="../${map.assetPath}"><img src="../${map.assetPath}" alt="${escape(map.name)}"></a><p>${escape(map.caption)}</p>${paragraph('Atlas source (includes private layers, markers, and routes)',json(map.atlas))}</article>`;}
 content+='</section><section id="characters"><h2>Owned character sources</h2><p>Full native sources contain private biography and notes. Current play state is retained. Open source files using the existing character backup tools; importing this campaign never opens or saves a character editor.</p>';
 for(const c of doc.characters)content+=`<article><h3>${escape(c.name)}</h3><p>${escape(c.system)} · Current play state</p><a href="../characters/${c.id}/source.json">Download editable native source</a>${paragraph('Biography and notes',c.snapshot.character.concept+'\n\n'+c.snapshot.character.notes)}${paragraph('Complete native source',json(c.snapshot))}</article>`;
 content+='</section><footer><p>No native VTT campaign import support is claimed. See the import guide and loss report. Keep this private archive secure.</p></footer>';
 const css=':root{--sm-bg:#f5f0e6;--sm-surface:#fffdf8;--sm-text:#263d3e;--sm-muted:#586766;--sm-line:#c9c7b9;--sm-gold:#825b24;--sm-teal:#27665b}*{box-sizing:border-box}body{margin:0;background:var(--sm-bg);color:var(--sm-text);font:17px/1.65 Georgia,serif}main{max-width:1000px;margin:auto;padding:32px 20px}h1,h2,h3,h4{line-height:1.25;overflow-wrap:anywhere}h1{font-size:clamp(30px,6vw,48px)}h2{color:var(--sm-teal)}a{color:var(--sm-gold);overflow-wrap:anywhere}a:focus-visible{outline:3px solid var(--sm-teal);outline-offset:4px}nav{display:flex;flex-wrap:wrap;gap:16px;padding:20px 0;border-block:1px solid var(--sm-line)}nav a{padding:8px 0;min-height:44px}section{background:var(--sm-surface);border:1px solid var(--sm-line);border-top:3px solid var(--sm-gold);padding:24px;margin:24px 0;border-radius:12px}article{border-top:1px solid var(--sm-line);margin-top:20px;padding-top:12px}.eyebrow{color:var(--sm-gold);letter-spacing:1px}.private{border-left:4px solid var(--sm-gold);padding:12px;background:#eee7d9}.text{white-space:pre-wrap;overflow-wrap:anywhere}img{display:block;max-width:100%;height:auto}footer{color:var(--sm-muted)}@media print{body{background:white;color:black}main{max-width:none;padding:0}nav{display:none}section{box-shadow:none;border-radius:0;break-inside:auto}h2,h3,h4{break-after:avoid}a{color:inherit}img{max-height:90vh;object-fit:contain}}';
 add('reader/index.html','<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src \'self\' file:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>'+escape(doc.name||'Campaign draft')+' — GM PRIVATE</title><style>'+css+'</style></head><body><main>'+content+'</main></body></html>\n');
 add('attribution.md','# Attribution and rights — GM PRIVATE\n\nThis archive contains selected user-authored preparation, existing native character sources, and original uploaded map bytes. No new license or redistribution permission is granted by exporting. Retain the notices and permissions supplied with your own source material. No sourcebook text or VTT importer is added by this exporter.\n\nAsset captions supplied by the author:\n\n'+doc.maps.map(m=>`- ${md(m.name)}: ${md(m.caption||'No attribution supplied; review your original license before sharing.')}`).join('\n')+'\n');
 add('import-guide.md','# Import and recovery guide\n\nGM PRIVATE — review every file before sharing.\n\n1. Extract this ZIP using your device’s archive tool. Open reader/index.html offline, or read documents/overview.md and documents/world.md. Original images are in assets/maps/. Use browser Print to print or save a PDF.\n2. In Savage Master, preview the canonical campaign ZIP and restore as a new owned copy or a new local world draft. Existing campaigns, maps, and open character drafts are never overwritten by the archive reader. Account restore requires a connection.\n3. Character source files are included; open them using the existing character backup tools. Choose deliberately before replacing a current draft. Importing a campaign does not insert cloud characters or open an editor.\n4. For a VTT, read/copy preparation, upload the original map images, and recreate scenes and permissions manually. This archive is a readable/manual kit; it is not a native VTT campaign import file. No adapter has been qualified by this export. Atlas travel routes are not walls or lighting geometry.\n5. Keep manifest.json, campaign.json, character sources, and original assets together for validated recovery. Do not edit archive files in place: hashes detect corruption, and validation rejects unknown schemas or unsafe content.\n\nThe archive is a frozen GM-private selection. Private character notes and world lore are intentionally included. It contains no account authority, invite credentials, membership, or private author journals from the campaign service.\n');
 add('loss-report.json',json(lossReport(doc)));
 return files;
}
function readableFilesV2(doc){
 // Reuse the frozen v1 serializer without altering its generated bytes. The v2
 // additions are selected by the document version, including on old imports.
 const legacy={...doc,version:1,records:[],sessions:[],scenes:doc.scenes.map(({id,adventureId,title,notes,playerText})=>({id,adventureId,title,notes,playerText}))},files=readableFiles(legacy),byRecord=new Map(doc.records.map(r=>[r.id,r])),byScene=new Map(doc.scenes.map(s=>[s.id,s])),byMap=new Map(doc.maps.map(m=>[m.id,m]));
 const add=(path,value)=>files.set(path,encode(value));
 const recordMd=id=>`[${md(byRecord.get(id).title||'Untitled record')}](record-${id}.md)`,sceneMd=id=>`[${md(byScene.get(id).title||'Untitled scene')}](scene-${id}.md)`,mapMd=id=>`[${md(byMap.get(id).name)}](../${byMap.get(id).assetPath})`;
 const recordHtml=id=>`<a href="#record-${id}">${escape(byRecord.get(id).title||'Untitled record')}</a>`,sceneHtml=id=>`<a href="#scene-${id}">${escape(byScene.get(id).title||'Untitled scene')}</a>`,mapHtml=id=>`<a href="#map-${byMap.get(id).atlas.id}">${escape(byMap.get(id).name)}</a>`;
 const block=(title,value)=>`<h3>${escape(title)}</h3><div class="text">${escape(value)}</div>`;
 let attributionMd='',attributionHtml='';
 if(doc.provenance){const p=doc.provenance,when=new Date(p.createdAt).toISOString(),notice='This is informational source attribution. It grants no account access, ownership, or permission to open or change a preparation master.';attributionMd=textBlock('Preparation source attribution',`${md(p.name)} · revision ${p.revision}\n\nPortable master UUID: ${p.masterUuid}\n\nSource time: ${when}\n\n${notice}`);attributionHtml=`<section id="provenance"><h2>Preparation source attribution</h2><p>${escape(p.name)} · revision ${p.revision}</p><p>Portable master UUID: ${p.masterUuid}</p><p>Source time: ${when}</p><p>${notice}</p></section>`;}
 let extra=attributionHtml+'<section id="records"><h2>Preparation library — GM PRIVATE</h2><p>Body, summary, fields, stat references, and GM notes are private source. Only deliberately reviewed player text can be shared through a separate player view. This ZIP includes all source.</p>';
 for(const r of doc.records){
  let source=`# ${md(r.title||'Untitled record')}\n\nGM PRIVATE\n\nKind: ${r.kind} · ${r.archived?'Archived':'Active'} · Visibility flag: ${r.visibility} (this archive remains private)\n\n`;
  source+=textBlock('Summary',md(r.summary))+textBlock('Private source body',md(r.body))+textBlock('Private GM notes',md(r.gmNotes))+textBlock('Reviewed player text',md(r.playerText))+textBlock('Tags',r.tags.map(md).join(', '));
  for(const f of r.fields)source+=textBlock(f.label,md(f.value));
  if(r.statBlock)source+=textBlock('Reference stats — user-entered text only',md(r.statBlock.system+' · '+r.statBlock.edition+'\n'+r.statBlock.text));
  source+=textBlock('Linked records',r.links.map(id=>'- '+recordMd(id)).join('\n'));if(r.mapId)source+=textBlock('Map',mapMd(r.mapId));
  if(r.participants.length)source+=textBlock('Encounter participants',r.participants.map(p=>`- ${recordMd(p.recordId)} × ${p.count}: ${md(p.notes)}`).join('\n'));
  add(`documents/record-${r.id}.md`,source);
  extra+=`<article id="record-${r.id}"><h3>${escape(r.title||'Untitled record')}</h3><p>${r.kind} · ${r.archived?'Archived':'Active'} · Visibility flag: ${r.visibility}; archive is GM private.</p>${block('Summary',r.summary)}${block('Private source body',r.body)}${block('Private GM notes',r.gmNotes)}${block('Reviewed player text',r.playerText)}${block('Tags',r.tags.join(', '))}`;
  for(const f of r.fields)extra+=block(f.label,f.value);if(r.statBlock)extra+=block('Reference stats — user-entered text only',r.statBlock.system+' · '+r.statBlock.edition+'\n'+r.statBlock.text);
  extra+='<h4>Linked records</h4><ul>'+r.links.map(id=>'<li>'+recordHtml(id)+'</li>').join('')+'</ul>';if(r.mapId)extra+='<p>Map: '+mapHtml(r.mapId)+'</p>';if(r.participants.length)extra+='<h4>Encounter participants</h4><ul>'+r.participants.map(p=>`<li>${recordHtml(p.recordId)} × ${p.count}<div class="text">${escape(p.notes)}</div></li>`).join('')+'</ul>';extra+='</article>';
 }
 extra+='</section><section id="scene-links"><h2>Scene order, purpose, and branches — GM PRIVATE</h2>';
 for(const s of doc.scenes){
  let details=textBlock('Order and state',`${s.position} · ${s.status}`)+textBlock('Purpose',md(s.purpose));if(s.locationId)details+=textBlock('Location',recordMd(s.locationId));if(s.mapId)details+=textBlock('Map',mapMd(s.mapId));details+=textBlock('Records and encounters',s.recordIds.map(id=>'- '+recordMd(id)).join('\n'))+textBlock('Next scenes and branches',s.nextSceneIds.map(id=>'- '+sceneMd(id)).join('\n'));
  add(`documents/scene-${s.id}.md`,decode(files.get(`documents/scene-${s.id}.md`))+details);
  extra+=`<article><h3>${sceneHtml(s.id)}</h3><p>Position ${s.position} · ${s.status}</p>${block('Purpose',s.purpose)}`;if(s.locationId)extra+='<p>Location: '+recordHtml(s.locationId)+'</p>';if(s.mapId)extra+='<p>Map: '+mapHtml(s.mapId)+'</p>';extra+='<h4>Records and encounters</h4><ul>'+s.recordIds.map(id=>'<li>'+recordHtml(id)+'</li>').join('')+'</ul><h4>Next scenes and branches</h4><ul>'+s.nextSceneIds.map(id=>'<li>'+sceneHtml(id)+'</li>').join('')+'</ul></article>';
 }
 extra+='</section><section id="sessions"><h2>Session outcomes — GM PRIVATE</h2><p>Actual outcomes remain separate from scene preparation. Published flags identify reviewed recap text; this archive still includes private notes and unpublished recaps.</p>';
 for(const s of doc.sessions){
  add(`documents/session-${s.id}.md`,`# ${md(s.title||'Untitled session')}\n\nGM PRIVATE\n\nDate: ${s.date||'Not recorded'} · Recap status: ${s.published?'Reviewed and published':'Unpublished'}\n\n`+textBlock('Private actual outcomes and notes',md(s.notes))+textBlock('Reviewed recap text',md(s.recap))+textBlock('Played scenes',s.sceneIds.map(id=>'- '+sceneMd(id)).join('\n')));
  extra+=`<article id="session-${s.id}"><h3>${escape(s.title||'Untitled session')}</h3><p>${s.date||'Date not recorded'} · Recap status: ${s.published?'Reviewed and published':'Unpublished'}</p>${block('Private actual outcomes and notes',s.notes)}${block('Reviewed recap text',s.recap)}<h4>Played scenes</h4><ul>${s.sceneIds.map(id=>'<li>'+sceneHtml(id)+'</li>').join('')}</ul></article>`;
 }
 extra+='</section>';
 const html=decode(files.get('reader/index.html')).replace('<a href="../import-guide.md">','<a href="#records">Preparation library</a><a href="#sessions">Session outcomes</a><a href="../import-guide.md">').replace('<footer>',extra+'<footer>');add('reader/index.html',html);
 add('documents/overview.md',decode(files.get('documents/overview.md'))+attributionMd+textBlock('Preparation library',doc.records.map(r=>'- '+recordMd(r.id)).join('\n'))+textBlock('Session outcomes',doc.sessions.map(s=>`- [${md(s.title||'Untitled session')}](session-${s.id}.md)`).join('\n')));
 add('import-guide.md',decode(files.get('import-guide.md'))+'\nVersion 2 preparation includes typed records, linked scenes and encounters, and actual session outcomes. All record source and session notes are GM private in this ZIP, even when a party visibility or published recap flag is set. The separate player view shares only reviewed player text and published recap text. Template creation strips sessions and character sources, creates fresh preparation identities, and resets scene play state; archive recovery preserves the included history as a new copy. System-tagged stat blocks remain readable reference text, without mechanical or VTT conversion.\n');
 add('loss-report.json',json(lossReport(doc)));return files;
}

/** The resolver receives only a validated portable map, and must return its original Blob or bytes. */
export async function createCampaignArchive(document,assetResolver,{signal,onProgress}={}){
 const options={signal,onProgress};check(signal);validateCampaignDocument(document,{draft:true});
 const doc=structuredClone(document);await validateNativeSources(doc,signal);const files=readableFiles(doc);files.set('campaign.json',encode(json(doc)));
 const manifestFor=entries=>({version:doc.version,kind:'savage-master-campaign-archive',audience:'gm-private',campaignId:doc.id,rules:doc.rules,documentSha256:entries.find(e=>e.path==='campaign.json').sha256,counts:documentCounts(doc),files:entries});
 // Check the generated file closure before starting ZIP output. Escaping can
 // make the offline reader much larger than its otherwise valid source JSON.
 if(files.size+doc.maps.length+1>CAMPAIGN_LIMITS.files)throw new Error('This campaign exceeds the archive file limit. Export a smaller selection.');
 let predictedBytes=0;const predictedEntries=[];
 for(const [path,bytes] of files){check(signal);checkEntrySize(path,bytes.length);predictedBytes+=bytes.length;predictedEntries.push({path,size:bytes.length,sha256:'0'.repeat(64)});}
 for(const map of doc.maps){checkEntrySize(map.assetPath,map.size);predictedBytes+=map.size;predictedEntries.push({path:map.assetPath,size:map.size,sha256:'0'.repeat(64)});}
 const predictedManifest=encode(json(manifestFor(predictedEntries)));checkEntrySize('manifest.json',predictedManifest.length);
 if(predictedBytes+predictedManifest.length>CAMPAIGN_LIMITS.expandedBytes)throw new Error('Generated campaign files exceed the archive size limit. Export fewer maps or character sources, then try again.');
 const chunks=[],entries=[];let zipError,finished=false,zipBytes=0,totalBytes=0;
 const zip=new Zip((error,chunk,final)=>{if(error){zipError=error;return;}zipBytes+=chunk.length;if(zipBytes>CAMPAIGN_LIMITS.archiveBytes){zipError=new Error('Campaign ZIP exceeds the archive size limit.');return;}chunks.push(chunk);if(final)finished=true;});
 const append=async(path,bytes)=>{
  check(signal);if(zipError)throw zipError;checkEntrySize(path,bytes.length);totalBytes+=bytes.length;if(totalBytes>CAMPAIGN_LIMITS.expandedBytes)throw new Error('Campaign files exceed the archive limit.');
  entries.push({path,size:bytes.length,sha256:await digest(bytes)});check(signal);
  const stream=new ZipPassThrough(path);zip.add(stream);
  for(let i=0;i<bytes.length;i+=65536){check(signal);stream.push(bytes.subarray(i,Math.min(bytes.length,i+65536)),i+65536>=bytes.length);if(zipError)throw zipError;if(i%1048576===0)await pause();}
  if(!bytes.length)stream.push(bytes,true);
 };
 try{
  let completed=0;const total=files.size+doc.maps.length+1;
  for(const [path,bytes] of files){await append(path,bytes);progress(options,'Writing documents',++completed,total);await pause();}
  for(const map of doc.maps){progress(options,'Resolving map assets',completed,total);if(typeof assetResolver!=='function')throw new Error(`Missing original map bytes: ${map.name}.`);const source=await assetResolver(map,{signal});check(signal);let bytes;
   if(source instanceof Blob){if(source.size!==map.size||source.size>CAMPAIGN_LIMITS.mapBytes)throw new Error(`Map byte size changed: ${map.name}.`);bytes=new Uint8Array(await source.arrayBuffer());}
   else if(source instanceof Uint8Array)bytes=source;
   else if(source instanceof ArrayBuffer)bytes=new Uint8Array(source);
   else throw new Error(`Missing original map bytes: ${map.name}.`);
   if(bytes.length!==map.size||!validMapHeader(bytes,map.type))throw new Error(`Invalid original map bytes: ${map.name}.`);
   await append(map.assetPath,bytes);progress(options,'Writing original maps',++completed,total);await pause();
  }
  const manifest=manifestFor(entries),manifestBytes=encode(json(manifest));checkEntrySize('manifest.json',manifestBytes.length);totalBytes+=manifestBytes.length;if(totalBytes>CAMPAIGN_LIMITS.expandedBytes)throw new Error('Campaign files exceed the archive limit.');
  const stream=new ZipPassThrough('manifest.json');zip.add(stream);stream.push(manifestBytes,true);zip.end();if(zipError)throw zipError;if(!finished)throw new Error('Campaign ZIP did not finish.');progress(options,'Complete',total,total);return new Blob(chunks,{type:'application/zip'});
 }catch(error){zip.terminate();chunks.length=0;throw error;}
}

function inputSource(input){
 if(input instanceof Uint8Array)return {size:input.length,read:async(start,end)=>input.subarray(start,end)};
 if(input instanceof ArrayBuffer){const bytes=new Uint8Array(input);return {size:bytes.length,read:async(start,end)=>bytes.subarray(start,end)};}
 if(input instanceof Blob)return {size:input.size,read:async(start,end)=>new Uint8Array(await input.slice(start,end).arrayBuffer())};
 throw new Error('Choose a campaign ZIP file.');
}
const u16=(bytes,offset)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint16(offset,true);
const u32=(bytes,offset)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(offset,true);
async function inspectZip(source,options){
 const {signal}=options;check(signal);if(source.size<22||source.size>CAMPAIGN_LIMITS.archiveBytes)throw new Error('Campaign ZIP is empty or exceeds the 240 MB archive limit.');
 const tail=await source.read(Math.max(0,source.size-65557),source.size);let end=-1;
 for(let i=tail.length-22;i>=0;i--)if(u32(tail,i)===0x06054b50&&i+22+u16(tail,i+20)===tail.length){end=i;break;}
 if(end<0||u16(tail,end+20)!==0||u16(tail,end+4)||u16(tail,end+6)||u16(tail,end+8)!==u16(tail,end+10))throw new Error('Unsupported or malformed campaign ZIP directory.');
 const count=u16(tail,end+10),size=u32(tail,end+12),offset=u32(tail,end+16),endOffset=source.size-tail.length+end;
 if(!count||count>CAMPAIGN_LIMITS.files||size>1024*1024||offset+size!==endOffset)throw new Error('Campaign ZIP file count or directory limit exceeded.');
 const central=await source.read(offset,offset+size),entries=[],names=new Set();let cursor=0,expanded=0,nextOffset=0;
 for(let n=0;n<count;n++){
  check(signal);if(cursor+46>central.length||u32(central,cursor)!==0x02014b50)throw new Error('Malformed campaign ZIP directory.');
  const flags=u16(central,cursor+8),method=u16(central,cursor+10),compressed=u32(central,cursor+20),original=u32(central,cursor+24),nameLength=u16(central,cursor+28),extra=u16(central,cursor+30),comment=u16(central,cursor+32),localOffset=u32(central,cursor+42),attrs=u32(central,cursor+38),mode=(attrs>>>16)&0xf000;
  if(cursor+46+nameLength+extra+comment>central.length||!nameLength||nameLength>240||extra||comment||u16(central,cursor+34)||flags&~0x080e||flags&1||![0,8].includes(method)||![0,0x8000].includes(mode)||attrs&0x10)throw new Error('Unsupported campaign ZIP entry, attributes, or compression.');
  const name=decode(central.subarray(cursor+46,cursor+46+nameLength));cursor+=46+nameLength+extra+comment;
  if(!pathAllowed(name)||names.has(name.toLowerCase()))throw new Error('Unsafe, duplicate, or unexpected campaign ZIP path.');names.add(name.toLowerCase());
  const limit=entryLimit(name);
  if(original>limit||compressed>CAMPAIGN_LIMITS.archiveBytes||method===0&&compressed!==original)throw new Error('Campaign ZIP entry exceeds its size limit.');expanded+=original;if(expanded>CAMPAIGN_LIMITS.expandedBytes)throw new Error('Campaign ZIP expanded size exceeds its limit.');
  const local=await source.read(localOffset,Math.min(localOffset+30,offset));
  if(local.length!==30||u32(local,0)!==0x04034b50||u16(local,6)!==flags||u16(local,8)!==method||u16(local,26)!==nameLength||u16(local,28)||localOffset!==nextOffset)throw new Error('Campaign ZIP local headers do not match its directory.');
  const nameBytes=await source.read(localOffset+30,localOffset+30+nameLength);if(decode(nameBytes)!==name)throw new Error('Campaign ZIP entry names do not match.');
  const dataOffset=localOffset+30+nameLength,dataEnd=dataOffset+compressed;if(dataEnd>offset)throw new Error('Truncated campaign ZIP entry.');
  if(flags&8){const descriptor=await source.read(dataEnd,Math.min(dataEnd+16,offset));if(descriptor.length!==16||u32(descriptor,0)!==0x08074b50||u32(descriptor,4)!==u32(central,cursor-(46+nameLength+extra+comment)+16)||u32(descriptor,8)!==compressed||u32(descriptor,12)!==original)throw new Error('Invalid campaign ZIP data descriptor.');nextOffset=dataEnd+16;}
  else {if(u32(local,14)!==u32(central,cursor-(46+nameLength+extra+comment)+16)||u32(local,18)!==compressed||u32(local,22)!==original)throw new Error('Inconsistent campaign ZIP sizes.');nextOffset=dataEnd;}
  entries.push({name,method,compressed,original,dataOffset,crc:u32(central,cursor-(46+nameLength+extra+comment)+16)});
  if(n%20===0){progress(options,'Checking archive directory',n,count);await pause();}
 }
 if(cursor!==central.length||nextOffset!==offset)throw new Error('Campaign ZIP contains hidden or missing entries.');
 return entries;
}
const crcTable=(()=>{const table=new Uint32Array(256);for(let i=0;i<256;i++){let n=i;for(let j=0;j<8;j++)n=n&1?0xedb88320^(n>>>1):n>>>1;table[i]=n>>>0;}return table;})();
function crcUpdate(crc,bytes){for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8);return crc;}
async function extractEntry(source,entry,budget,options){
 let size=0,crc=0xffffffff,finished=false,error;const chunks=[],stream=entry.method===8?new UnzipInflate():new UnzipPassThrough();
 stream.ondata=(err,chunk,final)=>{if(error)return;if(err){error=err;return;}size+=chunk.length;budget.bytes+=chunk.length;if(size>entry.original||size>entryLimit(entry.name)||budget.bytes>CAMPAIGN_LIMITS.expandedBytes){error=new Error('Campaign ZIP decompression exceeded its declared size or limit.');return;}crc=crcUpdate(crc,chunk);chunks.push(chunk);if(final)finished=true;};
 // Small compressed chunks bound transient DEFLATE expansion before its callback can stop a bomb.
 const chunkSize=entry.method===8?1024:65536;
 for(let i=0;i<entry.compressed;i+=chunkSize){check(options.signal);const chunk=await source.read(entry.dataOffset+i,entry.dataOffset+Math.min(entry.compressed,i+chunkSize));stream.push(chunk,i+chunkSize>=entry.compressed);if(error)throw error;if(i%(chunkSize*64)===0)await pause();}
 if(!entry.compressed)stream.push(new Uint8Array(),true);
 check(options.signal);if(error)throw error;if(!finished||size!==entry.original||((crc^0xffffffff)>>>0)!==entry.crc)throw new Error('Campaign ZIP entry is truncated or corrupt.');
 const output=new Uint8Array(size);let offset=0;for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.length;}return output;
}
function parse(bytes){try{return JSON.parse(decode(bytes));}catch{throw new Error('Campaign ZIP contains malformed UTF-8 JSON.');}}
function validateManifest(manifest,entries){
 if(!strict(manifest,['version','kind','audience','campaignId','rules','documentSha256','counts','files'])||![1,2].includes(manifest.version)||manifest.kind!=='savage-master-campaign-archive'||manifest.audience!=='gm-private'||!strict(manifest.counts,manifest.version===2?['adventures','scenes','maps','characters','records','sessions']:['adventures','scenes','maps','characters'])||!Array.isArray(manifest.files)||manifest.files.length!==entries.length-1)throw new Error('Choose a supported version 1 or 2 GM-private campaign archive.');
 const names=new Set();for(const f of manifest.files){if(!strict(f,['path','size','sha256'])||typeof f.path!=='string'||f.path==='manifest.json'||!pathAllowed(f.path)||names.has(f.path)||!Number.isSafeInteger(f.size)||f.size<0||!/^[a-f0-9]{64}$/.test(f.sha256)||!entries.some(e=>e.name===f.path&&e.original===f.size))throw new Error('Campaign manifest file list is invalid.');names.add(f.path);}
 if(!/^[a-f0-9]{64}$/.test(manifest.documentSha256))throw new Error('Campaign manifest checksum is invalid.');
}
export async function readCampaignArchive(input,{signal,onProgress}={}){
 const options={signal,onProgress},source=inputSource(input),entries=await inspectZip(source,options),byName=new Map(entries.map(e=>[e.name,e])),budget={bytes:0};
 const manifestEntry=byName.get('manifest.json');if(!manifestEntry||manifestEntry.original>200000)throw new Error('Campaign ZIP has no bounded manifest.');
 const manifest=parse(await extractEntry(source,manifestEntry,budget,options));validateManifest(manifest,entries);
 const documentEntry=byName.get('campaign.json');if(!documentEntry||documentEntry.original>CAMPAIGN_LIMITS.documentBytes)throw new Error('Campaign document is missing or too large.');
 const documentBytes=await extractEntry(source,documentEntry,budget,options),documentHash=await digest(documentBytes),document=parse(documentBytes);check(signal);validateCampaignDocument(document,{draft:true});await validateNativeSources(document,signal);
 if(documentHash!==manifest.documentSha256||documentHash!==manifest.files.find(f=>f.path==='campaign.json')?.sha256||manifest.version!==document.version||manifest.campaignId!==document.id||!same(manifest.rules,document.rules)||!same(manifest.counts,campaignArchivePreflight(document).counts))throw new Error('Campaign document does not match its manifest.');
 const expected=readableFiles(document);expected.set('campaign.json',documentBytes);for(const m of document.maps)expected.set(m.assetPath,null);
 if(expected.size!==manifest.files.length||[...expected.keys()].some(path=>!byName.has(path)))throw new Error('Campaign ZIP has missing or unreferenced files.');
 const assets=new Map();let completed=0;
 for(const item of manifest.files){
  check(signal);const bytes=item.path==='campaign.json'?documentBytes:await extractEntry(source,byName.get(item.path),budget,options);if(await digest(bytes)!==item.sha256)throw new Error(`Campaign checksum mismatch: ${item.path}.`);check(signal);
  if(item.path.startsWith('assets/')){const map=document.maps.find(m=>m.assetPath===item.path);if(!map||bytes.length!==map.size||!validMapHeader(bytes,map.type))throw new Error('Campaign map source is invalid.');assets.set(item.path,new Blob([bytes],{type:map.type}));}
  else if(item.path!=='campaign.json'){const generated=expected.get(item.path);if(!generated||generated.length!==bytes.length||generated.some((byte,i)=>byte!==bytes[i]))throw new Error(`Campaign readable/source file contains unexpected content: ${item.path}.`);}
  progress(options,'Validating campaign files',++completed,manifest.files.length);await pause();
 }
 progress(options,'Complete',manifest.files.length,manifest.files.length);return {document,assets,manifest};
}
