'use strict';
// Select actual native inventory rows using the unchanged product display-label contract.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module'),ts=require('typescript'),root=path.resolve(__dirname,'../../../..');
function source(file,dependencies={}){const resolved=path.join(root,file),owner=new Module(resolved,module);owner.filename=resolved;owner.paths=module.paths;const original=owner.require.bind(owner);owner.require=name=>Object.hasOwn(dependencies,name)?dependencies[name]:original(name);owner._compile(ts.transpileModule(fs.readFileSync(resolved,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,resolved);return owner.exports;}
const {humanizeLocationLabel}=source('apps/web/lib/location-label.ts',{'@/lib/normalize-id':source('apps/web/lib/normalize-id.ts')});
function rows(payload){const values=Array.isArray(payload)?payload:payload.items??payload.data?.items??payload.data;assert(Array.isArray(values),'actual_native_inventory_array_required');return values;}
function floorLabel(agents,id){const native=agents.find(row=>row.id===id);assert(native,'native_floor_missing:'+id);return humanizeLocationLabel(native.name??native.id,'Agent');}
function floorButton(page,agents,id){return page.getByRole('button',{name:floorLabel(agents,id),exact:true});}
function offline(){for(const ending of ['one','two']){const id='analytics-golden-26ad8a14-floor-'+ending,label=floorLabel([{id,name:id} ],id);assert.equal(label,'Analytics Golden 26ad8a14 Floor '+ending[0].toUpperCase()+ending.slice(1));assert.notEqual(label,id,'old_raw_id_selector_must_fail');}return{passed:true,oldRawIdSelectorFails:true,currentProductDisplayLabelCases:2,runtimeAcceptance:false};}
module.exports={rows,floorLabel,floorButton,offline};
