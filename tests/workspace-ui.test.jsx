import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect,test,vi} from 'vitest';

vi.stubGlobal('document',{getElementById:()=>null});
const {CampaignTable,CampaignJournal}=await import('../campaigns.jsx');
const data={name:'The Lantern Coast',system:'savageWorlds',isGM:false,party:[],adventures:[{_id:'a',title:'The First Voyage'}],scenes:[{_id:'s',adventureId:'a',title:'Secret betrayal',notes:'Hidden villain identity'}],journals:[]};
test('player table never renders GM scene notes even if supplied by a caller',()=>{
  const html=renderToStaticMarkup(<CampaignTable data={data} adventure="a"/>);
  expect(html).toContain('The First Voyage');expect(html).toContain('Ready for the adventure');
  expect(html).not.toContain('Secret betrayal');expect(html).not.toContain('Hidden villain identity');
  expect(html).toContain('href="/?game=savage"');
  expect(html).not.toContain('Open table tracker');
  expect(html).not.toContain('Table tracker');
});
test('GM table uses a valid fallback scene and identifies private reference',()=>{
  const html=renderToStaticMarkup(<CampaignTable data={{...data,isGM:true}} adventure="a" sceneId="stale"/>);
  expect(html).toContain('Hidden villain identity');expect(html).toContain('visible only to you');
});
test('GM table respects preparation order and exposes saved branches as scene choices',()=>{
  const scenes=[{_id:'first-db',portableId:'first',adventureId:'a',title:'First created',notes:'First notes',preparation:{position:1,nextSceneIds:[]}},{_id:'second-db',portableId:'second',adventureId:'a',title:'Second created',notes:'Second notes',preparation:{position:0,purpose:'Choose a route',nextSceneIds:['first']}}];
  const html=renderToStaticMarkup(<CampaignTable data={{...data,isGM:true,scenes}} adventure="a"/>);
  expect(html).toContain('<h2>Second created</h2>');expect(html).toContain('Choose a route');expect(html).toContain('aria-label="Next scenes and branches"');expect(html).toContain('>First created</button>');
  const player=renderToStaticMarkup(<CampaignTable data={{...data,isGM:false,scenes}} adventure="a"/>);
  expect(player).not.toContain('Choose a route');expect(player).not.toContain('First notes');expect(player).not.toContain('Next scenes and branches');
  expect(player).not.toContain('Open table tracker');
});
test('only the Game Master is offered the table tracker',()=>{
  const gm=renderToStaticMarkup(<CampaignTable data={{...data,isGM:true}} adventure="a" onOpenTracker={()=>{}}/>);
  const player=renderToStaticMarkup(<CampaignTable data={{...data,isGM:false}} adventure="a" onOpenTracker={()=>{}}/>);
  expect(gm).toContain('Open table tracker');
  expect(player).not.toContain('Open table tracker');
  expect(player).not.toContain('Bennies');
});
test('Savage Worlds players get a play sheet link and other games do not',()=>{
  const ready={...data,campaignId:'camp id',myCharacter:{state:'ready',system:'savageWorlds'}};
  const html=renderToStaticMarkup(<CampaignTable data={ready} adventure="a"/>);
  expect(html).toContain('href="/play?campaign=camp%20id"');
  expect(html).toContain('Open play sheet');
  const other=renderToStaticMarkup(<CampaignTable data={{...ready,system:'dnd5e',myCharacter:{state:'ready',system:'dnd5e'}}} adventure="a"/>);
  expect(other).not.toContain('/play?');
  expect(renderToStaticMarkup(<CampaignTable data={{...ready,myCharacter:{state:'NO_CHARACTER'}}} adventure="a"/>)).not.toContain('Open play sheet');
});
test('journal preserves draft text and escapes entry content',()=>{
  const html=renderToStaticMarkup(<CampaignJournal data={{...data,journals:[{_id:'j',updatedAt:0,text:'<script>secret</script>'}]}} draft="Unfinished memory" onDraft={()=>{}}/>);
  expect(html).toContain('Unfinished memory');expect(html).toContain('&lt;script&gt;secret&lt;/script&gt;');
  expect(html).toContain('Only you can read these entries');expect(html).not.toContain('<script>');
});
