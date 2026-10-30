import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {git,promote} from '../scripts/trunk.mjs';

async function fixture(t){
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'savage-trunk-fixture-'));
  t.after(async()=>{if(!path.resolve(base).startsWith(path.resolve(os.tmpdir())+path.sep+'savage-trunk-fixture-'))throw new Error('Unexpected fixture cleanup path.');await fs.rm(base,{recursive:true,force:true});});
  const root=path.join(base,'main'),feature=path.join(base,'feature');await fs.mkdir(root);
  const g=args=>git(args,{cwd:root}),f=args=>git(args,{cwd:feature});
  g(['init','--initial-branch=main']);g(['config','user.name','Trunk Test']);g(['config','user.email','trunk-test@example.invalid']);g(['config','commit.gpgsign','false']);
  await fs.mkdir(path.join(root,'.config'));await fs.writeFile(path.join(root,'.config','trunk.json'),JSON.stringify({version:1,trunk:'main',featurePrefix:'codex/',receiptMaxAgeHours:24}));
  await fs.writeFile(path.join(root,'.gitignore'),'output/\n');await fs.writeFile(path.join(root,'baseline.txt'),'verified baseline\n');g(['add','.']);g(['commit','-m','Baseline']);const trunkHead=g(['rev-parse','HEAD']);
  g(['worktree','add','-b','codex/feature',feature]);await fs.writeFile(path.join(feature,'creature.txt'),'feature work\n');f(['add','.']);f(['commit','-m','Feature']);const head=f(['rev-parse','HEAD']);
  const receipt=path.join(feature,'output','trunk',`check-${head}.json`);
  const report={version:1,status:'passed',head,branch:'codex/feature',trunkHead,cleanStart:true,cleanEnd:true,finishedAt:new Date().toISOString(),checks:['whitespace','typecheck','vitest','node-tests','build','frontend-target'].map(name=>({name,exitCode:0}))};
  const save=async patch=>{await fs.mkdir(path.dirname(receipt),{recursive:true});await fs.writeFile(receipt,JSON.stringify({...report,...patch}));};
  return {root,feature,g,f,head,trunkHead,report,save};
}

test('promotion requires exact approval and a passing receipt before moving main',async t=>{
  const x=await fixture(t);await x.save();
  await assert.rejects(()=>promote('codex/feature',undefined,x.root),/exact tested/);
  await assert.rejects(()=>promote('codex/feature',x.trunkHead,x.root),/exact tested/);
  await fs.unlink(path.join(x.feature,'output','trunk',`check-${x.head}.json`));
  await assert.rejects(()=>promote('codex/feature',x.head,x.root),/passing check receipt/);
  assert.equal(x.g(['rev-parse','main']),x.trunkHead);
});

test('dirty main or feature worktrees are preserved and block promotion',async t=>{
  const x=await fixture(t);await x.save();
  await fs.writeFile(path.join(x.root,'keep.txt'),'unfinished main work');
  await assert.rejects(()=>promote('codex/feature',x.head,x.root),/main worktree has pending changes/);
  assert.equal(await fs.readFile(path.join(x.root,'keep.txt'),'utf8'),'unfinished main work');
  await fs.unlink(path.join(x.root,'keep.txt'));await fs.writeFile(path.join(x.feature,'keep.txt'),'unfinished feature work');
  await assert.rejects(()=>promote('codex/feature',x.head,x.root),/feature worktree has pending changes/);
  assert.equal(await fs.readFile(path.join(x.feature,'keep.txt'),'utf8'),'unfinished feature work');assert.equal(x.g(['rev-parse','main']),x.trunkHead);
});

test('expired, incomplete, failed, and mismatched receipts cannot promote',async t=>{
  const x=await fixture(t);
  for(const patch of [{finishedAt:new Date(Date.now()-48*3600000).toISOString()},{checks:[]},{status:'failed'},{head:x.trunkHead},{cleanEnd:false}]){
    await x.save(patch);await assert.rejects(()=>promote('codex/feature',x.head,x.root));assert.equal(x.g(['rev-parse','main']),x.trunkHead);
  }
});

test('a moved main or candidate invalidates earlier checks',async t=>{
  const x=await fixture(t);await x.save();
  await fs.writeFile(path.join(x.root,'new-main.txt'),'another approved change');x.g(['add','.']);x.g(['commit','-m','Move main']);const moved=x.g(['rev-parse','main']);
  await assert.rejects(()=>promote('codex/feature',x.head,x.root),/changed/);assert.equal(x.g(['rev-parse','main']),moved);
  await fs.writeFile(path.join(x.feature,'later.txt'),'untested change');x.f(['add','.']);x.f(['commit','-m','Move feature']);
  await assert.rejects(()=>promote('codex/feature',x.head,x.root),/exact tested/);assert.equal(x.g(['rev-parse','main']),moved);
});

test('a current approved candidate fast-forwards only local main',async t=>{
  const x=await fixture(t);await x.save();const result=await promote('codex/feature',x.head,x.root);
  assert.equal(result.remoteChanged,false);assert.equal(result.productionChanged,false);assert.equal(x.g(['rev-parse','main']),x.head);assert.equal(x.f(['rev-parse','HEAD']),x.head);assert.equal(x.f(['status','--porcelain']),'');
});

test('synchronization refuses divergent history and preserves the feature',async t=>{
  const x=await fixture(t);await fs.writeFile(path.join(x.root,'main-only.txt'),'main work');x.g(['add','.']);x.g(['commit','-m','Advance main']);
  const script=fileURLToPath(new URL('../scripts/trunk.mjs',import.meta.url));const result=spawnSync(process.execPath,[script,'sync'],{cwd:x.feature,encoding:'utf8',windowsHide:true});
  assert.equal(result.status,1);assert.equal(x.f(['rev-parse','HEAD']),x.head);assert.equal(await fs.readFile(path.join(x.feature,'creature.txt'),'utf8'),'feature work\n');
});
