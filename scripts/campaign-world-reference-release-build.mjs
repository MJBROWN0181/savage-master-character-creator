import {spawnSync} from 'node:child_process';
import './verify-production-target.mjs';
const mode=process.env.SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE;
if(!['dry-run','deploy'].includes(mode))throw new Error('Set SM_CAMPAIGN_WORLD_REFERENCE_BACKEND_MODE explicitly to dry-run or deploy.');
function run(command,args){const result=spawnSync(command,args,{stdio:'inherit',shell:process.platform==='win32'});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1);}
const args=['convex','deploy','--yes','--codegen','disable','--typecheck','enable','--message','Show pinned world lore and maps in the private campaign reference'];
if(mode==='dry-run')args.push('--dry-run');
run('npx',args);
run('npm',['run','build']);
run('node',['scripts/prepare-moderation.mjs']);
