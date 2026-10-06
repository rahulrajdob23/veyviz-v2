'use strict';
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict');
const stage=process.argv[2];assert(['prepare','save'].includes(stage));
const filename=path.join(__dirname,stage==='prepare'?'prepare-preservation-checkpoint-20261005.cjs':'save-preservation-checkpoint-20261005.cjs');
let source=fs.readFileSync(filename,'utf8');for(const suffix of ['paths.nul','manifest.json','receipt.json'])source=source.replaceAll('preservation-checkpoint-20261005-'+suffix,'preservation-checkpoint-20261006-'+suffix);
const child=new Module(filename,module);child.filename=filename;child.paths=Module._nodeModulePaths(__dirname);child._compile(source,filename);
