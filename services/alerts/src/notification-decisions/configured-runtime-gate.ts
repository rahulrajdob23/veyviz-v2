/** Release configuration only; tenant control and authentic drain receipts remain separately mandatory. */
export function configuredRuntimeQualified(value=process.env.I4_CONFIGURED_PATH_QUALIFIED):boolean{
  if(value===undefined||value==='false')return false;
  if(value==='true')return true;
  throw new Error('configured_runtime_qualification_configuration_invalid');
}
