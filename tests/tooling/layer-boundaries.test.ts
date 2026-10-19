import {it,expect} from 'vitest';
import {readdirSync,readFileSync} from 'node:fs';
import {join,dirname,normalize,sep} from 'node:path';

const repositoryRoot=join(import.meta.dirname,'..','..');
const forbiddenLayers:Readonly<Record<string,readonly string[]>>={
 domain:['app','server','db','scripts','experiments','tests'],
 app:['server','db','scripts','experiments','tests'],
 server:['app','scripts','experiments','tests'],
 db:['app','server','domain','scripts','experiments','tests'],
};
const sourceExtension=/\.(ts|tsx|mts|js|mjs)$/;
const importSpecifier=/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bnew\s+URL\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

type Violation={file:string;specifier:string;targetLayer:string};

function layerOf(repositoryPath:string){return repositoryPath.split('/')[0];}

function sourceFiles(directory:string):string[]{
 return readdirSync(join(repositoryRoot,directory),{withFileTypes:true}).flatMap(entry=>{
  const path=`${directory}/${entry.name}`;
  if(entry.isDirectory())return sourceFiles(path);
  return sourceExtension.test(entry.name)?[path]:[];
 });
}

function layerViolations(file:string,source:string):Violation[]{
 const forbidden=forbiddenLayers[layerOf(file)]??[];
 return [...source.matchAll(importSpecifier)].flatMap(([,specifier])=>{
  const target=normalize(join(dirname(file),specifier)).split(sep).join('/');
  const targetLayer=layerOf(target);
  return forbidden.includes(targetLayer)?[{file,specifier,targetLayer}]:[];
 });
}

it('flags an import that points against the layer direction',()=>{
 expect(layerViolations('domain/ledger.ts',"import {Store} from '../server/store';")).toEqual([{file:'domain/ledger.ts',specifier:'../server/store',targetLayer:'server'}]);
 expect(layerViolations('app/model/local-model.ts',"const model=await import('../../server/model/model');")).toHaveLength(1);
 expect(layerViolations('app/import/read-statement-file.ts',"new Worker(new URL('../../server/worker.ts',import.meta.url))")).toHaveLength(1);
 expect(layerViolations('db/migrations.ts',"import {categorySchema} from '../domain/contracts';")).toHaveLength(1);
 expect(layerViolations('server/auth/service.ts',"import {ledger} from '../../domain/ledger';")).toEqual([]);
});

it('keeps app, server, domain and db imports pointing in their allowed directions',()=>{
 const violations=Object.keys(forbiddenLayers).flatMap(sourceFiles).flatMap(file=>layerViolations(file,readFileSync(join(repositoryRoot,file),'utf8')));
 expect(violations.map(violation=>`${violation.file} imports ${violation.specifier} (${violation.targetLayer})`)).toEqual([]);
});
