// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';
import {newPreparationRecord,newScene,newSession} from '../campaign-preparation.mjs';

const connected=vi.hoisted(()=>({preparation:null,calls:[],masters:[],master:null,error:false}));
vi.mock('convex/react',async()=>{
  const {getFunctionName}=await import('convex/server');
  return {useConvexAuth:()=>({isAuthenticated:true}),useConvex:()=>({mutation:async(reference,args)=>{connected.calls.push({name:getFunctionName(reference),args});return {id:'new-db',portableId:'new-portable',revision:args.expectedRevision+1};}}),useQuery:(reference,args)=>{if(args==='skip')return undefined;const name=getFunctionName(reference);if(name==='campaignPreparation:getPreparation'&&connected.error)throw Error('Campaign preparation access denied');return name==='campaignPreparation:getPreparation'?connected.preparation:name==='campaignPreparation:listMasters'?connected.masters:connected.master;}};
});
import {CampaignPreparation,PreparationEditor,PlayerRecordPreview} from '../campaign-preparation.jsx';

let root,p,api,sequence=0,props;
const record=(kind,title,extra={})=>({...newPreparationRecord(kind),id:'portable-'+title.toLowerCase().replaceAll(' ','-'),_id:'db-'+title.toLowerCase().replaceAll(' ','-'),title,...extra});
function fixture(){
  const npc=record('npc','Ferryman',{body:'SECRET BODY',gmNotes:'SECRET GM NOTES',summary:'SECRET SUMMARY',statBlock:{system:'savageWorlds',edition:'Adventure Edition',text:'SECRET REFERENCE STATS'},fields:[{id:'role',label:'SECRET DETAIL LABEL',value:'SECRET DETAIL VALUE'}],playerText:'A patient guide waits by the river.',visibility:'party'}),location=record('location','Riverbank'),encounter=record('encounter','River crossing',{participants:[{recordId:npc.id,count:2,notes:'SECRET ACTOR NOTES'}]});
  return {campaignId:'campaign-'+(++sequence),requesterScope:'owner',revision:3,isGM:true,isOwner:true,archived:false,rules:{base:'savageWorlds',name:'Savage Worlds',edition:'Adventure Edition'},sourceMaster:null,records:[npc,location,encounter],adventures:[{id:'adventure-portable',_id:'adventure-db',title:'Across the river'}],scenes:[{...newScene('adventure-portable',0),id:'scene-a',_id:'scene-db-a',adventureDbId:'adventure-db',title:'Arrival',notes:'SECRET SCENE PLAN',recordIds:[npc.id],locationId:location.id,nextSceneIds:['scene-b']},{...newScene('adventure-portable',1),id:'scene-b',_id:'scene-db-b',adventureDbId:'adventure-db',title:'Crossing',recordIds:[encounter.id],mapId:'map-id'}],sessions:[{...newSession('adventure-portable'),id:'session-a',_id:'session-db',title:'First evening',date:'2026-10-18',notes:'SECRET SESSION OUTCOMES',recap:'The party reached the river.',published:true}],maps:[{id:'map-id',name:'River map',category:'Region'}]};
}
beforeEach(()=>{
  p=fixture();connected.preparation=p;connected.calls=[];connected.masters=[];connected.master=null;connected.error=false;sessionStorage.clear();
  api=Object.fromEntries(['saveRecord','archiveRecord','saveScene','reorderScenes','saveSession','saveMaster','startRun','setArchived'].map(name=>[name,vi.fn(async args=>name==='saveMaster'?{masterId:'master-db',masterRevisionId:'master-revision',number:1}:name==='startRun'?{campaignId:'new-run',worldId:null,revision:1}:name==='setArchived'?{revision:args.expectedRevision+1,archived:args.archived}:{id:args.id||'new-db',portableId:'new-portable',revision:args.expectedRevision+1})]));
  props={preparation:p,adventureId:'adventure-db',campaignName:'River campaign',api,masters:[{id:'master-db',name:'River Tome',latestRevision:2,latestRevisionId:'master-rev-two'}],master:{revisions:[{id:'master-rev-one',number:1,createdAt:1},{id:'master-rev-two',number:2,createdAt:2}]},selectedMasterId:'master-db',onMasterSelect:vi.fn(),onRunCreated:vi.fn(),onCampaignArchived:vi.fn()};
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('confirm',vi.fn(()=>true));vi.spyOn(navigator,'onLine','get').mockReturnValue(true);document.body.innerHTML='<div id="test-root"></div>';root=createRoot(document.getElementById('test-root'));localStorage.setItem('savage-master-character-v1','CHARACTER SENTINEL');
});
afterEach(async()=>{await act(()=>root.unmount());expect(localStorage.getItem('savage-master-character-v1')).toBe('CHARACTER SENTINEL');vi.restoreAllMocks();vi.unstubAllGlobals();});
const render=(next={})=>{props={...props,...next};return act(async()=>root.render(<PreparationEditor {...props}/>));};
const form=name=>document.querySelector('form[aria-label="'+name+'"]');
const button=(text,scope=document)=>[...scope.querySelectorAll('button')].find(node=>node.textContent.trim()===text);
async function click(text,scope=document){const node=button(text,scope);expect(node,text).toBeTruthy();await act(async()=>node.click());}
function labelInput(label,scope=document){const node=[...scope.querySelectorAll('label')].find(node=>node.querySelector('span')?.textContent===label);expect(node,label).toBeTruthy();return node.querySelector('input,textarea,select');}
async function input(label,value,scope=document){const node=labelInput(label,scope),prototype=node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:node.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(prototype,'value').set;await act(()=>{setter.call(node,String(value));node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));});}
async function check(label,scope=document){await act(()=>labelInput(label,scope).click());}
const status=()=>document.querySelector('.preparation-status')?.textContent||'';
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};

test('a valid kind link preselects a staged record form without creating anything',async()=>{
  await render({initialKind:'npc'});expect(labelInput('Record type').value).toBe('npc');expect(document.querySelector('.preparation-section').open).toBe(true);expect(api.saveRecord).not.toHaveBeenCalled();expect(document.body.textContent).toContain('they do not change character calculations');
});

test('actual player views and previews expose only reviewed text and published recaps',async()=>{
  await act(()=>root.render(<PlayerRecordPreview record={p.records[0]}/>));expect(document.body.textContent).toContain('A patient guide waits');expect(document.body.textContent).not.toContain('SECRET');
  await render({preparation:{...p,isGM:false,isOwner:false,records:[...p.records,record('lore','Hidden lore',{body:'SECRET HIDDEN SOURCE'})],sessions:[...p.sessions,{...newSession('adventure-portable'),id:'session-private',title:'SECRET PRIVATE SESSION',notes:'SECRET NOTES'}]}});
  expect(document.body.textContent).toContain('Ferryman');expect(document.body.textContent).toContain('The party reached the river.');expect(document.body.textContent).not.toContain('SECRET');expect(document.body.textContent).not.toContain('Hidden lore');expect(document.querySelectorAll('form,button,input,textarea,select')).toHaveLength(0);
});

test('record save sends complete private source with a separate explicitly reviewed player preview',async()=>{
  await render();await click('Edit Ferryman');const recordForm=form('Preparation record');expect(recordForm.querySelector('.preparation-player-preview').textContent).not.toContain('SECRET');await input('Reviewed player text','The guide offers a safe crossing.',recordForm);await click('Save library record');
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Share only the reviewed player preview'));expect(api.saveRecord).toHaveBeenCalledWith(expect.objectContaining({campaignId:p.campaignId,id:'db-ferryman',expectedRevision:3,expectedRequesterScope:'owner',record:expect.objectContaining({body:'SECRET BODY',gmNotes:'SECRET GM NOTES',playerText:'The guide offers a safe crossing.',visibility:'party'})}));expect(api.saveRecord.mock.calls[0][0].record.id).toBeUndefined();
});

test('private-only edits to a shared record save without renewed sharing confirmation',async()=>{
  await render();await click('Edit Ferryman');const recordForm=form('Preparation record');
  await input('Private GM notes','Updated SECRET GM NOTES',recordForm);await input('Private summary','Updated SECRET SUMMARY',recordForm);await input('Private description','Updated SECRET BODY',recordForm);await input('Tags, separated by commas','private tag',recordForm);await input('Stat or rules reference text','Updated SECRET STATS',recordForm);
  confirm.mockReturnValue(false);await click('Save library record');
  expect(confirm).not.toHaveBeenCalled();expect(api.saveRecord).toHaveBeenCalledWith(expect.objectContaining({expectedRevision:3,record:expect.objectContaining({gmNotes:'Updated SECRET GM NOTES',summary:'Updated SECRET SUMMARY',body:'Updated SECRET BODY',tags:['private tag'],visibility:'party',playerText:p.records[0].playerText})}));expect(recordForm.querySelector('.preparation-player-preview').textContent).not.toContain('SECRET');
  await input('Private GM notes','A second private update',recordForm);await click('Save library record');expect(confirm).not.toHaveBeenCalled();expect(api.saveRecord).toHaveBeenCalledTimes(2);expect(api.saveRecord.mock.calls[1][0].expectedRevision).toBe(4);
});

test.each([['Record title','Reviewed new title'],['Reviewed player text','Reviewed new player text']])('changing shared %s still requires confirmation and Cancel preserves the complete draft',async(label,value)=>{
  await render();await click('Edit Ferryman');const recordForm=form('Preparation record');await input('Private GM notes','Retained SECRET notes',recordForm);await input(label,value,recordForm);const before=[...recordForm.querySelectorAll('input,textarea,select')].map(node=>[node.value,node.checked]);
  confirm.mockReturnValue(false);await click('Save library record');expect(confirm).toHaveBeenCalledTimes(1);expect(api.saveRecord).not.toHaveBeenCalled();expect([...recordForm.querySelectorAll('input,textarea,select')].map(node=>[node.value,node.checked])).toEqual(before);
  confirm.mockReturnValue(true);await click('Save library record');expect(api.saveRecord).toHaveBeenCalledTimes(1);confirm.mockClear();confirm.mockReturnValue(false);await input('Private GM notes','Private edit after approved sharing',recordForm);await click('Save library record');expect(confirm).not.toHaveBeenCalled();expect(api.saveRecord).toHaveBeenCalledTimes(2);
});

test('a new shared record requires confirmation once and acknowledged IDs do not reprompt private edits',async()=>{
  await render();const recordForm=form('Preparation record');await input('Record title','New shared lore',recordForm);await input('Reviewed player text','Reviewed lore',recordForm);await check('Share only the reviewed player preview with the party',recordForm);confirm.mockReturnValue(false);await click('Save library record');expect(api.saveRecord).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);await click('Save library record');expect(api.saveRecord).toHaveBeenCalledTimes(1);confirm.mockClear();confirm.mockReturnValue(false);await input('Private GM notes','New SECRET after acknowledgment',recordForm);await click('Save library record');expect(confirm).not.toHaveBeenCalled();expect(api.saveRecord.mock.calls[1][0]).toMatchObject({id:'new-db',expectedRevision:4,record:{gmNotes:'New SECRET after acknowledgment',visibility:'party'}});
});

test('removing party visibility needs no sharing prompt but sharing the same text again does',async()=>{
  await render();await click('Edit Ferryman');const recordForm=form('Preparation record');await check('Share only the reviewed player preview with the party',recordForm);await click('Save library record');expect(confirm).not.toHaveBeenCalled();expect(api.saveRecord.mock.calls[0][0].record.visibility).toBe('gm');
  await check('Share only the reviewed player preview with the party',recordForm);confirm.mockReturnValue(false);await click('Save library record');expect(confirm).toHaveBeenCalledTimes(1);expect(api.saveRecord).toHaveBeenCalledTimes(1);expect(labelInput('Share only the reviewed player preview with the party',recordForm).checked).toBe(true);
});

test('a dirty record retains its original sharing baseline across competing query updates',async()=>{
  await render();await click('Edit Ferryman');await input('Record title','Locally reviewed title');await render({preparation:{...p,revision:4,records:p.records.map(row=>row.id===p.records[0].id?{...row,title:'Locally reviewed title'}:row)}});confirm.mockReturnValue(false);await click('Save library record');expect(confirm).toHaveBeenCalledTimes(1);expect(api.saveRecord).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);api.saveRecord.mockRejectedValueOnce({data:{code:'PREPARATION_CONFLICT'}});await click('Save library record');expect(api.saveRecord.mock.calls[0][0].expectedRevision).toBe(3);expect(labelInput('Record title').value).toBe('Locally reviewed title');confirm.mockClear();confirm.mockReturnValue(false);await click('Save library record');expect(confirm).toHaveBeenCalledTimes(1);expect(api.saveRecord).toHaveBeenCalledTimes(1);
});

test('a clean opened record adopts the latest saved player projection before private editing',async()=>{
  await render();await click('Edit Ferryman');await render({preparation:{...p,revision:4,records:p.records.map(row=>row.id===p.records[0].id?{...row,title:'Latest saved title',playerText:'Latest reviewed text'}:row)}});expect(labelInput('Record title').value).toBe('Latest saved title');await input('Private GM notes','SECRET after clean refresh');confirm.mockReturnValue(false);await click('Save library record');expect(confirm).not.toHaveBeenCalled();expect(api.saveRecord.mock.calls[0][0]).toMatchObject({expectedRevision:4,record:{title:'Latest saved title',playerText:'Latest reviewed text',gmNotes:'SECRET after clean refresh'}});
  await input('Record title','Another public title');await click('Save library record');expect(confirm).toHaveBeenCalledTimes(1);expect(api.saveRecord).toHaveBeenCalledTimes(1);
});

test('private edits to an archived shared record do not ask to publish its hidden preview',async()=>{
  p.records[0].archived=true;await render();await click('Edit Ferryman');await input('Private GM notes','SECRET archived notes');confirm.mockReturnValue(false);await click('Save library record');expect(confirm).not.toHaveBeenCalled();expect(api.saveRecord.mock.calls[0][0].record).toMatchObject({archived:true,visibility:'party',gmNotes:'SECRET archived notes'});expect(form('Preparation record').querySelector('.preparation-player-preview').textContent).toContain('The party sees no record');
});

test('stale record mutations retain the full form and captured campaign revision across query updates',async()=>{
  await render();await click('Edit Ferryman');await input('Record title','My unsaved ferryman');await input('Private description','Entire local description');api.saveRecord.mockRejectedValue({data:{code:'PREPARATION_CONFLICT'}});await render({preparation:{...p,revision:4,records:p.records.map(row=>row.id===p.records[0].id?{...row,title:'Other device ferryman'}:row)}});await click('Save library record');
  expect(status()).toContain('form draft is still here');expect(labelInput('Record title').value).toBe('My unsaved ferryman');expect(labelInput('Private description').value).toBe('Entire local description');expect(api.saveRecord.mock.calls[0][0].expectedRevision).toBe(3);confirm.mockReturnValue(false);await click('Edit Other device ferryman');expect(labelInput('Record title').value).toBe('My unsaved ferryman');
});

test('synchronous operation guards block duplicate record submissions',async()=>{
  await render();await input('Record title','New clue');const pending=deferred();api.saveRecord.mockReturnValue(pending.promise);await act(async()=>{button('Save library record').click();button('Save library record').click();});expect(api.saveRecord).toHaveBeenCalledTimes(1);expect(form('Preparation record').querySelector('fieldset').disabled).toBe(true);await act(async()=>pending.resolve({id:'record-db',portableId:'record-portable',revision:4}));expect(status()).toContain('saved to your account');
});

test('scene order has keyboard buttons and uses a single guarded atomic ordering request',async()=>{
  await render();const down=document.querySelector('button[aria-label="Move Arrival down"]');expect(down).toBeTruthy();expect(document.querySelector('button[aria-label="Move Arrival up"]').disabled).toBe(true);await act(async()=>down.click());expect(api.reorderScenes).toHaveBeenCalledWith({campaignId:p.campaignId,expectedRevision:3,expectedRequesterScope:'owner',adventureId:'adventure-db',sceneIds:['scene-db-b','scene-db-a']});expect(p.scenes[0].position).toBe(0);expect(api.saveScene).not.toHaveBeenCalled();
});

test('a title-only scene saves optional defaults while retaining linked records and branches when editing',async()=>{
  await render();const sceneForm=form('Linked scene');await input('Scene title','A quiet camp',sceneForm);await click('Save linked scene');expect(api.saveScene).toHaveBeenCalledWith(expect.objectContaining({adventureId:'adventure-db',expectedRevision:3,scene:expect.objectContaining({title:'A quiet camp',notes:'',recordIds:[],nextSceneIds:[],status:'prepared'})}));await click('Edit scene Arrival');await input('Scene title','The arrival revised',sceneForm);await click('Save linked scene');expect(api.saveScene.mock.calls[1][0]).toMatchObject({id:'scene-db-a',scene:{recordIds:[p.records[0].id],nextSceneIds:['scene-b'],locationId:p.records[1].id}});
});

test('publishing a session requires a reviewed recap and never puts private outcomes in its player preview',async()=>{
  await render();const sessionForm=form('Session outcomes');await input('Session title','The river session',sessionForm);await input('Private actual outcomes','SECRET ACTUAL OUTCOMES',sessionForm);await input('Player recap','The heroes crossed the river.',sessionForm);await check('Publish this recap to the party',sessionForm);expect(sessionForm.querySelector('.preparation-player-preview').textContent).not.toContain('SECRET');await click('Save session outcomes');expect(api.saveSession).not.toHaveBeenCalled();expect(status()).toContain('confirm it before publishing');await check('I reviewed the player recap and approve publishing it',sessionForm);await click('Save session outcomes');expect(api.saveSession).toHaveBeenCalledWith(expect.objectContaining({reviewedRecap:true,session:expect.objectContaining({notes:'SECRET ACTUAL OUTCOMES',recap:'The heroes crossed the river.',published:true,adventureId:'adventure-portable'})}));
  await input('Player recap','Changed recap requires another review.',sessionForm);await click('Save session outcomes');expect(api.saveSession).toHaveBeenCalledTimes(1);expect(status()).toContain('Review the player recap');
});

test('private master snapshots select preparation and clearly exclude sessions, members, character sources and journals',async()=>{
  await render();await click('Save private master revision');expect(api.saveMaster).toHaveBeenCalledWith({campaignId:p.campaignId,expectedRevision:3,expectedRequesterScope:'owner',name:'River campaign',selection:{includeWorld:true,recordIds:p.records.map(row=>row.id),adventureIds:['adventure-portable'],sceneIds:['scene-a','scene-b'],mapIds:['map-id']}});expect(document.body.textContent).toContain('exclude sessions, memberships, player character source files and all private journals');expect(props.onMasterSelect).toHaveBeenCalledWith('master-db');
});

test('starting a run guards duplicates and keeps a stable request ID when retrying an uncertain result',async()=>{
  await render();const runForm=form('Start independent run');await input('Source master revision','master-rev-two',runForm);await input('New run name','A second party',runForm);const pending=deferred();api.startRun.mockReturnValueOnce(pending.promise);await act(async()=>{button('Start independent run',runForm).click();button('Start independent run',runForm).click();});expect(api.startRun).toHaveBeenCalledTimes(1);const first=api.startRun.mock.calls[0][0];await act(async()=>pending.reject(Error('Connection lost before acknowledgment')));await click('Start independent run',runForm);expect(api.startRun).toHaveBeenCalledTimes(2);expect(api.startRun.mock.calls[1][0].requestId).toBe(first.requestId);expect(first).toMatchObject({masterRevisionId:'master-rev-two',name:'A second party',expectedRequesterScope:'owner'});expect(props.onRunCreated).toHaveBeenCalledTimes(1);expect(props.onRunCreated).toHaveBeenCalledWith('new-run');
});

test('switching campaign or account ignores late results and preserves the old form for its own context',async()=>{
  await render();await input('Record title','Old context draft');const pending=deferred();api.saveRecord.mockReturnValue(pending.promise);await act(async()=>button('Save library record').click());const original=p,other=fixture();other.requesterScope='another-owner';await render({preparation:other});expect(labelInput('Record title').value).toBe('');await act(async()=>pending.resolve({id:'late-db',portableId:'late-id',revision:4}));expect(labelInput('Record title').value).toBe('');expect(status()).not.toContain('record saved');await render({preparation:original});expect(labelInput('Record title').value).toBe('Old context draft');
});

test('archive operations retain references and an archived campaign offers reversible restore',async()=>{
  p.records[0].archived=true;await render();expect(document.body.textContent).toContain('Ferryman (archived)');await click('Restore Ferryman');expect(api.archiveRecord).toHaveBeenCalledWith({campaignId:p.campaignId,expectedRevision:3,expectedRequesterScope:'owner',id:'db-ferryman',archived:false});await render({preparation:{...p,archived:true}});expect(form('Preparation record').querySelector('fieldset').disabled).toBe(true);await click('Restore campaign');expect(api.setArchived).toHaveBeenCalledWith({campaignId:p.campaignId,expectedRevision:3,expectedRequesterScope:'owner',archived:false});expect(props.onCampaignArchived).toHaveBeenCalledWith(false);
});

test('connected preparation routes saves through the guarded campaignPreparation API',async()=>{
  await act(()=>root.render(<CampaignPreparation campaignId={p.campaignId} adventureId="adventure-db" initialKind="clue" data={{name:'Connected river'}}/>));expect(labelInput('Record type').value).toBe('clue');await input('Record title','A connected clue');await click('Save library record');expect(connected.calls[0]).toMatchObject({name:'campaignPreparation:saveRecord',args:{campaignId:p.campaignId,expectedRevision:3,expectedRequesterScope:'owner',record:{kind:'clue',title:'A connected clue'}}});
});

test('offline saving leaves the full preparation draft ready for retry',async()=>{
  await render();await input('Record title','Offline draft');await input('Private description','Complete offline writing');vi.spyOn(navigator,'onLine','get').mockReturnValue(false);await click('Save library record');expect(api.saveRecord).not.toHaveBeenCalled();expect(status()).toContain('You are offline');expect(labelInput('Private description').value).toBe('Complete offline writing');
});

test('temporarily invalid encounter counts and tag lists stay editable without crashing player preview',async()=>{
  await render();await click('Edit River crossing');const recordForm=form('Preparation record');await input('Count of Ferryman','0',recordForm);const tags=Array.from({length:21},(_,index)=>'tag '+index).join(', ');await input('Tags, separated by commas',tags,recordForm);await input('Record title','Still editable after partial input',recordForm);expect(labelInput('Count of Ferryman',recordForm).value).toBe('0');expect(recordForm.querySelector('.preparation-player-preview')).toBeTruthy();await click('Save library record');expect(api.saveRecord).not.toHaveBeenCalled();expect(labelInput('Record title',recordForm).value).toBe('Still editable after partial input');expect(status()).toContain('Invalid preparation tags');
});

test('a temporarily unnamed rules profile with typed reference text does not break the editable preview',async()=>{
  await render({preparation:{...p,rules:{base:'',name:'',edition:''}}});await input('Record title','Rules being chosen');await input('Stat or rules reference text','An unfinished system reference');expect(form('Preparation record').querySelector('.preparation-player-preview')).toBeTruthy();await click('Save library record');expect(api.saveRecord).not.toHaveBeenCalled();expect(labelInput('Stat or rules reference text').value).toBe('An unfinished system reference');
});

test('a stale new form can deliberately review a newer campaign revision while preserving every field',async()=>{
  await render();await input('Record title','Unsaved original record');await input('Private description','Full original private draft');await render({preparation:{...p,revision:4}});confirm.mockReturnValue(false);await click('Keep new record form and use latest revision');api.saveRecord.mockRejectedValueOnce({data:{code:'CAMPAIGN_CONFLICT'}});await click('Save library record');expect(api.saveRecord.mock.calls[0][0].expectedRevision).toBe(3);
  confirm.mockReturnValue(true);await click('Keep new record form and use latest revision');expect(labelInput('Private description').value).toBe('Full original private draft');await click('Save library record');expect(api.saveRecord.mock.calls[1][0]).toMatchObject({expectedRevision:4,record:{title:'Unsaved original record',body:'Full original private draft'}});
});

test('a private form backup retains complete work and omits database mutation locators',async()=>{
  await render();await click('Edit Ferryman');await input('Private description','Full local description for recovery');let output;vi.spyOn(URL,'createObjectURL').mockImplementation(blob=>{output=blob;return 'blob:form-draft';});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});await click('Download record form draft');const saved=JSON.parse(await output.text());expect(saved).toMatchObject({version:1,kind:'savage-master-preparation-form',form:'record',draft:{body:'Full local description for recovery',gmNotes:'SECRET GM NOTES',playerText:'A patient guide waits by the river.'}});expect(saved.draft._id).toBeUndefined();expect(saved.campaignId).toBeUndefined();expect(labelInput('Private description').value).toBe('Full local description for recovery');
});

test('every published session projection change requires review while private notes can be saved separately',async()=>{
  await render();await click('Edit session First evening');const sessionForm=form('Session outcomes');await input('Private actual outcomes','Updated SECRET actual history',sessionForm);await click('Save session outcomes');expect(api.saveSession).toHaveBeenCalledTimes(1);expect(api.saveSession.mock.calls[0][0].reviewedRecap).toBe(false);
  await input('Session title','Changed published title',sessionForm);await click('Save session outcomes');expect(api.saveSession).toHaveBeenCalledTimes(1);await check('I reviewed the player recap and approve publishing it',sessionForm);await input('Session date','2026-10-19',sessionForm);expect(labelInput('I reviewed the player recap and approve publishing it',sessionForm).checked).toBe(false);await click('Save session outcomes');expect(api.saveSession).toHaveBeenCalledTimes(1);await check('I reviewed the player recap and approve publishing it',sessionForm);await click('Save session outcomes');expect(api.saveSession.mock.calls[1][0]).toMatchObject({reviewedRecap:true,session:{title:'Changed published title',date:'2026-10-19',notes:'Updated SECRET actual history'}});
});

test('a query error stays inside preparation and reopening recovers this tab’s original scoped form',async()=>{
  vi.spyOn(console,'error').mockImplementation(()=>{});await act(()=>root.render(<CampaignPreparation campaignId={p.campaignId} adventureId="adventure-db" data={{name:'River'}}/>));await input('Record title','Retained across unavailable query');await input('Private description','SECRET retained form');connected.error=true;await act(()=>root.render(<CampaignPreparation campaignId={p.campaignId} adventureId="adventure-db" data={{name:'River'}}/>));expect(document.querySelector('[role="alert"]').textContent).toContain('unavailable');expect(document.body.textContent).not.toContain('SECRET retained form');connected.error=false;await click('Try opening preparation again');expect(labelInput('Record title').value).toBe('Retained across unavailable query');expect(labelInput('Private description').value).toBe('SECRET retained form');
});

test('reload recovers the same scoped run request and changing the frozen source revision starts a new request',async()=>{
  await render();const runForm=form('Start independent run');await input('Source master revision','master-rev-two',runForm);await input('New run name','Reload-safe party',runForm);api.startRun.mockRejectedValueOnce(Error('Connection lost before acknowledgment'));await click('Start independent run',runForm);const first=api.startRun.mock.calls[0][0],stored=sessionStorage.getItem('savage-master-campaign-run-request-v1:'+encodeURIComponent(p.requesterScope+'|'+p.campaignId));expect(stored).not.toContain('SECRET');expect(JSON.parse(stored).run.requestId).toBe(first.requestId);
  await act(()=>root.unmount());vi.resetModules();const {PreparationEditor:Reloaded}=await import('../campaign-preparation.jsx');root=createRoot(document.getElementById('test-root'));await act(()=>root.render(<Reloaded {...props}/>));expect(labelInput('New run name').value).toBe('Reload-safe party');api.startRun.mockRejectedValueOnce(Error('Still uncertain'));await click('Start independent run',form('Start independent run'));expect(api.startRun.mock.calls[1][0]).toEqual(first);await input('Source master revision','master-rev-one',form('Start independent run'));await click('Start independent run',form('Start independent run'));expect(api.startRun.mock.calls[2][0].requestId).not.toBe(first.requestId);expect(api.startRun.mock.calls[2][0].masterRevisionId).toBe('master-rev-one');
});
