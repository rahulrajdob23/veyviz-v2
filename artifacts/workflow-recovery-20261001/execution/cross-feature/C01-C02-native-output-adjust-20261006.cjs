'use strict';
const fs=require('node:fs'),path=require('node:path');
const auth=fs.readFileSync(path.join(__dirname,'../applying-human/Applying-human-auth.cjs'),'utf8').replace("require('./Applying-human-common.cjs')","require('./C01-C02-native-common-20261006.cjs')");
fs.writeFileSync(path.join(__dirname,'C01-C02-native-auth-20261006.cjs'),auth,{flag:'wx'});
const http=fs.readFileSync(path.join(__dirname,'../applying-human/Applying-human-http.cjs'),'utf8').replace("require('./Applying-human-common.cjs')","require('./C01-C02-native-common-20261006.cjs')").replace("path.join(__dirname,'Applying-human-gateway.cjs')","path.join(__dirname,'../applying-human/Applying-human-gateway.cjs')").replace("'Applying-human-http-'","'C01-C02-http-'");
fs.writeFileSync(path.join(__dirname,'C01-C02-native-http-20261006.cjs'),http,{flag:'wx'});
for(const[name,from,to]of [['C01-C02-native-graph-20261006.cjs',"require('../applying-human/Applying-human-http.cjs')","require('./C01-C02-native-http-20261006.cjs')"],['C01-C02-native-prefix-main-20261006.cjs',"require('../applying-human/Applying-human-auth.cjs')","require('./C01-C02-native-auth-20261006.cjs')"]]){const file=path.join(__dirname,name);fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace(from,to));}
console.log(JSON.stringify({newOutputLeaves:2,originalEdits:0,runtimeStarted:false}));
