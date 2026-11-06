/** Release configuration only; tenant control and authentic drain receipts remain separately mandatory. */
export function configuredRuntimeQualified(value?:string):boolean{
  if(value===undefined||value==='false')return false;
  if(value==='true')return true;
  throw new Error('configured_runtime_qualification_configuration_invalid');
}
