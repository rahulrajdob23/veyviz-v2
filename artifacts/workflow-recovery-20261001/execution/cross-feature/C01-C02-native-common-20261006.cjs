'use strict';
const fs=require('node:fs'),path=require('node:path'),base=require('../applying-human/Applying-human-common.cjs');
function save(label,value){const file=path.join(__dirname,'C01-C02-'+label+'-'+Date.now()+'-'+require('node:crypto').randomUUID()+'.json');fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});return file;}
module.exports={...base,save};
