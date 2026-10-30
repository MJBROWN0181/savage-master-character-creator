import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export function git(args,{cwd=process.cwd(),optional=false}={}){
  const result=spawnSync('git',args,{cwd,encoding:'utf8',windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0){if(optional)return null;throw new Error((result.stderr||result.stdout||'Git command failed.').trim());}
  return result.stdout.trim();
}
function clean(cwd){return git(['status','--porcelain=v1','--untracked-files=all'],{cwd})==='';}
function ref(name,cwd){return git(['rev-parse','--verify',name],{cwd,optional:true});}
export function worktrees(cwd=process.cwd()){
  return git(['worktree','list','--porcelain'],{cwd}).split(/\r?\n\r?\n/).filter(Boolean).map(block=>{
    const lines=block.split(/\r?\n/),directory=lines.find(x=>x.startsWith('worktree '))?.slice(9);
    return {directory,head:lines.find(x=>x.startsWith('HEAD '))?.slice(5),branch:lines.find(x=>x.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//,'')||'(detached)'};
  });
}
function receiptPath(cwd,sha){return path.join(cwd,'output','trunk',`check-${sha}.json`);}
export function requireApproval(approved,sha){
  if(!/^[a-f0-9]{40}$/.test(approved||'')||approved!==sha)throw new Error('Promotion requires --approve followed by the exact tested 40-character candidate SHA, after explicit owner approval.');
}
export async function promote(branch,approved,cwd=process.cwd()){
  if(!/^codex\/[a-z0-9][a-z0-9/_-]*$/.test(branch||''))throw new Error('Choose a codex/<task> feature branch.');
  git(['check-ref-format','--branch',branch],{cwd});
  const config=JSON.parse(await fs.readFile(path.join(cwd,'.config','trunk.json'),'utf8'));
  if(git(['branch','--show-current'],{cwd})!==config.trunk)throw new Error('Run promotion from the main worktree.');
  if(!clean(cwd))throw new Error('The main worktree has pending changes. Preserve them before promotion.');
  const candidate=ref(`refs/heads/${branch}`,cwd);if(!candidate)throw new Error('Feature branch not found.');
  requireApproval(approved,candidate);
  const feature=worktrees(cwd).find(row=>row.branch===branch);
  if(!feature)throw new Error('Open the feature in a worktree and run npm run trunk:check there.');
  if(!clean(feature.directory))throw new Error('The feature worktree has pending changes. Commit and recheck it.');
  let report;try{report=JSON.parse(await fs.readFile(receiptPath(feature.directory,candidate),'utf8'));}catch{throw new Error('A passing check receipt for this exact candidate is required.');}
  const trunk=ref(config.trunk,cwd),featureHead=ref('HEAD',feature.directory);
  const required=['whitespace','typecheck','vitest','node-tests','build','frontend-target'];
  if(report.version!==1||report.status!=='passed'||report.head!==candidate||featureHead!==candidate||report.branch!==branch||report.trunkHead!==trunk||report.cleanStart!==true||report.cleanEnd!==true||required.some(name=>!report.checks?.some(check=>check.name===name&&check.exitCode===0)))throw new Error('The candidate or trunk changed, or required checks are missing. Synchronize and run trunk:check again.');
  const age=Date.now()-Date.parse(report.finishedAt);
  if(!Number.isFinite(age)||age<0||age>config.receiptMaxAgeHours*3600000)throw new Error('The check receipt expired. Run trunk:check again.');
  if(git(['merge-base',trunk,candidate],{cwd})!==trunk)throw new Error('The feature is not based on the current main. Synchronize and recheck.');
  // Fast-forward only: never reset, rewrite, force, or discard another worktree.
  git(['merge','--ff-only',candidate],{cwd});
  return {status:'promoted locally',branch,head:candidate,remoteChanged:false,productionChanged:false};
}
function run(command,args,cwd,extraEnv={}){
  const result=spawnSync(command,args,{cwd,stdio:'inherit',windowsHide:true,env:{...process.env,...extraEnv}});
  if(result.error)throw result.error;
  return result.status??1;
}
async function check(cwd,config){
  if(!clean(cwd))throw new Error('Commit the intended changes first. Checks certify one clean commit; do not stage unrelated work.');
  const head=ref('HEAD',cwd),branch=git(['branch','--show-current'],{cwd})||(process.env.CI==='true'?'(CI detached checkout)':'');
  if(!branch)throw new Error('Check a named main or codex/<task> branch, not a detached worktree.');
  const trunkHead=ref(config.trunk,cwd)||ref(`origin/${config.trunk}`,cwd);
  const whitespaceBase=ref(config.trunk,cwd)&&trunkHead!==head?trunkHead:(ref(head+'^',cwd)||head);
  const npmCli=process.env.npm_execpath;
  if(!npmCli)throw new Error('Run this command through npm run trunk:check.');
  const files=(await fs.readdir(path.join(cwd,'tests'))).sort();
  const ui=files.filter(file=>/\.test\.(jsx|tsx)$/.test(file)).map(file=>'tests/'+file);
  const node=files.filter(file=>/\.test\.mjs$/.test(file)).map(file=>'tests/'+file);
  if(!ui.length||!node.length)throw new Error('Expected UI and Node tests are missing.');
  const steps=[['whitespace','git',['diff','--check',whitespaceBase,head]],['typecheck',process.execPath,[npmCli,'run','check']],['vitest',process.execPath,[npmCli,'exec','--','vitest','run','convex',...ui,'--exclude','output/**']],['node-tests',process.execPath,['--test',...node]],['build',process.execPath,[npmCli,'run','build']]];
  const report={version:1,status:'running',head,branch,trunkHead,whitespaceBase,cleanStart:true,startedAt:new Date().toISOString(),checks:[]};
  const dest=receiptPath(cwd,head);await fs.mkdir(path.dirname(dest),{recursive:true});
  try{
    for(const [name,command,args]of steps){const exitCode=run(command,args,cwd,name==='build'?{VITE_CONVEX_URL:config.production.frontendBackendUrl}:{});report.checks.push({name,exitCode});if(exitCode)throw new Error(`${name} failed. Resolve it before promotion.`);}
    const html=await fs.readFile(path.join(cwd,'dist','builder.html'),'utf8');
    const entry=[...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match=>match[1]).find(src=>/^\/assets\/builder-[a-zA-Z0-9_-]+\.js$/.test(src));
    const target=config.production.frontendBackendUrl;
    if(!entry||target!==`https://${config.production.convexDeployment}.convex.cloud`||!(await fs.readFile(path.join(cwd,'dist',entry.slice(1)),'utf8')).includes(target))throw new Error('The built Builder does not contain the configured production backend URL.');
    report.checks.push({name:'frontend-target',exitCode:0});
    report.cleanEnd=clean(cwd);
    if(!report.cleanEnd||ref('HEAD',cwd)!==head||(ref(config.trunk,cwd)||ref(`origin/${config.trunk}`,cwd))!==trunkHead)throw new Error('Source or main changed while checks ran. Run checks again on the exact clean commit.');
    report.status='passed';
  }catch(error){report.status='failed';report.error=error.message;throw error;}
  finally{report.finishedAt=new Date().toISOString();await fs.writeFile(dest,JSON.stringify(report,null,2)+'\n');console.log(`Check receipt: ${dest}`);}
  console.log(`PASSED: ${head}. This is validation, not approval to publish or deploy.`);
}
export async function main(args=process.argv.slice(2)){
  const cwd=git(['rev-parse','--show-toplevel']),config=JSON.parse(await fs.readFile(path.join(cwd,'.config','trunk.json'),'utf8'));
  const [command,...rest]=args;
  if(command==='status'&&rest.length===0){
    const rows=worktrees(cwd).map(row=>({...row,dirty:!clean(row.directory)}));
    const trunk=ref(config.trunk,cwd),remote=ref(`origin/${config.trunk}`,cwd);
    console.log(JSON.stringify({trunk:config.trunk,localTrunk:trunk,remoteTrackingTrunk:remote,remoteTrackingMayBeStale:true,worktrees:rows,policy:config.approval},null,2));
  }else if(command==='check'&&rest.length===0)await check(cwd,config);
  else if(command==='promote'&&rest.length===3&&rest[1]==='--approve')console.log(JSON.stringify(await promote(rest[0],rest[2],cwd),null,2));
  else if(command==='sync'&&rest.length===0){
    const branch=git(['branch','--show-current'],{cwd});
    if(!branch.startsWith(config.featurePrefix))throw new Error('Run sync from a codex/<task> worktree.');
    if(!clean(cwd))throw new Error('Preserve pending feature changes before synchronization.');
    git(['merge','--ff-only',config.trunk],{cwd});console.log('Synchronized without rewriting commits. Run trunk:check before promotion.');
  }else throw new Error('Use trunk:status, trunk:check, trunk:sync, or trunk:promote -- codex/<task> --approve <full-sha>.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
