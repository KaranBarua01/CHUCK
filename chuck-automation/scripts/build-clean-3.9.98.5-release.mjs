import {cp, mkdir, rm, access} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const scriptDir=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(scriptDir,'..');
const stage=path.join(root,'dist-release','chuck-3.9.98.5');
const rootFiles=[
  'package.json','package-lock.json','wrangler.jsonc','README.md',
  'BASE-VERSION.txt','TEST-REPORT-3.9.98.5.txt'
];
const directories=['src','migrations','office-scripts','assets','scripts','tests'];

await rm(stage,{recursive:true,force:true});
await mkdir(stage,{recursive:true});

for(const name of rootFiles){
  const source=path.join(root,name);
  await access(source,constants.R_OK);
  await cp(source,path.join(stage,name));
}
for(const name of directories){
  const source=path.join(root,name);
  await access(source,constants.R_OK);
  await cp(source,path.join(stage,name),{
    recursive:true,
    filter(sourcePath){
      const relative=path.relative(root,sourcePath).split(path.sep).join('/');
      return !relative.split('/').includes('dist-release')
        && !relative.split('/').includes('node_modules')
        && !relative.split('/').includes('.git');
    }
  });
}

console.log(`Clean Chuck 3.9.98.5 release staged at ${stage}`);
