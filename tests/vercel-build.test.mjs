import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const previewUrl='https://preview-build-fixture.convex.cloud';
const productionUrl='https://striped-jaguar-856.convex.cloud';
const releaseFile='campaign-world-reference-release-build.mjs';
const production={VERCEL_ENV:'production',VITE_CONVEX_URL:productionUrl,CONVEX_DEPLOY_KEY:'prod:striped-jaguar-856|fixture-not-a-secret',SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE:'deploy'};

// Every child launched by a build entry point is intercepted before import.
// No npm, Convex CLI, build, or moderation process can execute in these fixtures.
function runScript(file,env={},failure={}){
  const url=new URL('../scripts/'+file,import.meta.url).href;
  const program=`
    import childProcess from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    const calls=[];
    process.on('exit',()=>console.log('SM_BUILD_CALLS='+JSON.stringify(calls)));
    childProcess.spawnSync=(command,args)=>{
      calls.push({command,args});
      if(calls.length===${JSON.stringify(failure.at??null)})return ${JSON.stringify(failure.error?{error:{message:failure.error}}:{status:Object.hasOwn(failure,'status')?failure.status:23})};
      return {status:0};
    };
    syncBuiltinESMExports();
    await import(${JSON.stringify(url)});
  `;
  const base=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(path|systemroot|temp|tmp|comspec|pathext)$/i.test(key)));
  const result=spawnSync(process.execPath,['--input-type=module','--eval',program],{env:{...base,...env},encoding:'utf8',windowsHide:true});
  if(result.error)throw result.error;
  const record=result.stdout.match(/^SM_BUILD_CALLS=(.*)$/m);
  assert.ok(record,`Fixture did not record calls: ${result.stderr}`);
  assert.doesNotMatch(result.stdout+result.stderr,/fixture-not-a-secret/);
  return {...result,calls:JSON.parse(record[1])};
}

test('Vercel uses the environment-specific entry point',()=>{
  const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
  assert.equal(config.buildCommand,'node scripts/vercel-build.mjs');
});

test('preview and development build the frontend without a deploy key or release mode',()=>{
  for(const environment of ['preview','development']){
    const result=runScript('vercel-build.mjs',{VERCEL_ENV:environment,VITE_CONVEX_URL:previewUrl});
    assert.equal(result.status,0,result.stderr);
    assert.deepEqual(result.calls,[{command:'npm',args:['run','build']}]);
  }
});

test('production release variables cannot send a preview through backend deployment or moderation',()=>{
  const result=runScript('vercel-build.mjs',{...production,VERCEL_ENV:'preview',VITE_CONVEX_URL:previewUrl});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.calls,[{command:'npm',args:['run','build']}]);
});

test('nonproduction builds reject missing, malformed, and known production backend URLs before any command',()=>{
  for(const environment of ['preview','development'])for(const url of [undefined,'',productionUrl,productionUrl+'/',productionUrl+'/api','http://preview-build-fixture.convex.cloud','https://example.com','https://preview-build-fixture.convex.cloud/','https://user:pass@preview-build-fixture.convex.cloud']){
    const env={VERCEL_ENV:environment};if(url!==undefined)env.VITE_CONVEX_URL=url;
    const result=runScript('vercel-build.mjs',env);
    assert.equal(result.status,1);
    assert.match(result.stderr,/explicitly selected nonproduction Convex deployment/);
    assert.deepEqual(result.calls,[]);
  }
});

test('missing or unknown Vercel environments fail closed',()=>{
  for(const environment of [undefined,'','staging','Production']){
    const env={...production};if(environment===undefined)delete env.VERCEL_ENV;else env.VERCEL_ENV=environment;
    const result=runScript('vercel-build.mjs',env);
    assert.equal(result.status,1);
    assert.match(result.stderr,/Set VERCEL_ENV explicitly/);
    assert.deepEqual(result.calls,[]);
  }
});

test('production delegates to the existing guarded release script',()=>{
  // The wrapper delegates even without credentials; the release script owns its guards.
  const result=runScript('vercel-build.mjs',{VERCEL_ENV:'production'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.calls,[{command:process.execPath,args:['scripts/'+releaseFile]}]);
});

test('build entry point preserves child failures, signals, and spawn errors',()=>{
  for(const environment of ['production','preview']){
    const env={VERCEL_ENV:environment,VITE_CONVEX_URL:previewUrl};
    for(const failure of [{at:1,status:17},{at:1,status:null},{at:1,error:'fixture spawn failure'}]){
      const result=runScript('vercel-build.mjs',env,failure);
      assert.equal(result.status,failure.status===17?17:1);
      assert.equal(result.calls.length,1);
      if(failure.error)assert.match(result.stderr,/fixture spawn failure/);
    }
  }
});

test('production target, frontend URL, and explicit backend mode guards still stop all commands',()=>{
  for(const patch of [
    {CONVEX_DEPLOY_KEY:''},
    {CONVEX_DEPLOY_KEY:'dev:another-deployment|fixture-not-a-secret'},
    {VITE_CONVEX_URL:previewUrl},
    {VITE_CONVEX_URL:''},
    {SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE:''},
    {SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE:'skip'},
  ]){
    const result=runScript(releaseFile,{...production,...patch});
    assert.equal(result.status,1);
    assert.match(result.stderr,/target mismatch|URL mismatch|Set SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE/);
    assert.deepEqual(result.calls,[]);
  }
});

test('production deploy and dry-run retain backend-first ordering and moderation preparation',()=>{
  for(const mode of ['deploy','dry-run']){
    const result=runScript(releaseFile,{...production,SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE:mode});
    assert.equal(result.status,0,result.stderr);
    const args=['convex','deploy','--yes','--codegen','disable','--typecheck','enable','--message','Show pinned world lore and maps in the private campaign reference'];
    if(mode==='dry-run')args.push('--dry-run');
    assert.deepEqual(result.calls,[{command:'npx',args},{command:'npm',args:['run','build']},{command:'node',args:['scripts/prepare-moderation.mjs']}]);
  }
});

test('production release stops later steps after backend, build, or preparation failure',()=>{
  for(const at of [1,2,3]){
    const result=runScript(releaseFile,production,{at,status:19});
    assert.equal(result.status,19);
    assert.equal(result.calls.length,at);
  }
});
