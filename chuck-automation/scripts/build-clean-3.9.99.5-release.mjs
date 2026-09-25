import { access, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const stageRoot='/mnt/data/chuck-3.9.99.5-package';
const stage=path.join(stageRoot,'Chuck-3.9.99.5');
const artifact='/mnt/data/Chuck-3.9.99.5-CURRENT-CLEAN.zip';
await rm(stageRoot,{recursive:true,force:true});await rm(artifact,{force:true});await mkdir(stage,{recursive:true});
for(const name of ['package.json','package-lock.json','wrangler.jsonc','README.md']){const src=path.join(root,name);await access(src,constants.R_OK);await cp(src,path.join(stage,name));}
for(const name of ['src','migrations','office-scripts','assets','scripts','tests']){const src=path.join(root,name);await access(src,constants.R_OK);await cp(src,path.join(stage,name),{recursive:true,filter(source){const parts=path.relative(root,source).split(path.sep);return !parts.includes('node_modules')&&!parts.includes('.git')&&!parts.includes('.superpowers')&&!parts.includes('dist')&&!parts.includes('dist-release');}});}
await writeFile(path.join(stage,'BASE-VERSION.txt'),'Base architecture: 3.9.99\nRouting stabilization: 3.9.99.2\nMapping admin repair: 3.9.99.3\nCurrent build: 3.9.99.5\n');
for(const name of ['TEST-REPORT-3.9.99.5.txt']){try{await access(path.join(root,name));await cp(path.join(root,name),path.join(stage,name));}catch{}}
const zipped=spawnSync('zip',['-qr',artifact,'.'],{cwd:stage,stdio:'inherit'});if(zipped.status!==0)throw new Error(`zip failed with status ${zipped.status}`);
console.log(`Created ${artifact}`);
