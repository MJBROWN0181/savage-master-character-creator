import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const environment=process.env.VERCEL_ENV;
let command,args;
if(environment==='production'){
  // Keep target verification, explicit backend mode, and release ordering together.
  command=process.execPath;
  args=['scripts/campaign-world-reference-release-build.mjs'];
}else if(environment==='preview'||environment==='development'){
  const {production}=JSON.parse(readFileSync(new URL('../.config/trunk.json',import.meta.url),'utf8'));
  const backendUrl=process.env.VITE_CONVEX_URL;
  if(!/^https:\/\/[a-z0-9-]+\.convex\.cloud$/.test(backendUrl||'')||backendUrl===production.frontendBackendUrl){
    throw new Error('Preview/development builds require VITE_CONVEX_URL for an explicitly selected nonproduction Convex deployment.');
  }
  // Frontend only: never deploy Convex or prepare production moderation here.
  command='npm';
  args=['run','build'];
}else{
  throw new Error('Set VERCEL_ENV explicitly to production, preview, or development. Use npm run build for a local frontend build.');
}

const result=spawnSync(command,args,{stdio:'inherit',windowsHide:true,shell:command==='npm'&&process.platform==='win32'});
if(result.error)throw result.error;
if(result.status!==0)process.exit(result.status??1);
