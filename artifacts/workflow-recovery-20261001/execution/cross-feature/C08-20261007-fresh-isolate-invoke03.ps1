param([string]$DescriptorPath,[string]$DescriptorSHA256,[string]$Freeze,[string]$FreezeSHA256,[string]$Prefix,[ValidateSet('business')][string]$Mode='business',[switch]$PreparationCheck)
$ErrorActionPreference='Stop'
$taskC08InvocationPath=$PSCommandPath
$taskC08Directory=$PSScriptRoot
$taskC08Entry=Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-entry03.cjs'
$taskC08Part=if($Freeze){'monitor'}else{'launcher'}
$taskC08Descriptor=if($Freeze){$Freeze}else{$DescriptorPath}
$taskC08SHA=if($Freeze){$FreezeSHA256}else{$DescriptorSHA256}
if(!$taskC08Descriptor -or !$taskC08SHA){throw 'C08_exact_parent_descriptor_required'}
$taskC08Arguments=@($taskC08Entry,'--emit-source','--part',$taskC08Part,'--freeze',$taskC08Descriptor,'--freeze-sha',$taskC08SHA)
if(!$PreparationCheck){$taskC08Arguments+='--launch'}
$taskC08Source=(& node @taskC08Arguments | Out-String)
if($LASTEXITCODE -ne 0){throw 'C08_parent_source_admission_refused'}
$taskC08Errors=$null;$taskC08Tokens=$null
[void][Management.Automation.Language.Parser]::ParseInput($taskC08Source,[ref]$taskC08Tokens,[ref]$taskC08Errors)
if($taskC08Errors.Count){throw 'C08_inherited_invocation_parser_error'}
if($PreparationCheck){@{sourceOnly=$true;part=$taskC08Part;parserErrors=0;owners=0;runtimeLaunches=0}|ConvertTo-Json -Compress;exit 0}
if($env:C01_C02_RUNTIME_LEASE -cne 'exclusive'){throw 'C08_ROOT_exclusive_local_lease_required'}
$taskC08Body=[scriptblock]::Create($taskC08Source)
if($Freeze){& $taskC08Body -Freeze $Freeze -FreezeSHA256 $FreezeSHA256 -Prefix $Prefix -Mode $Mode}
else{
 $taskC08Lease=Get-Content -LiteralPath $DescriptorPath -Raw | ConvertFrom-Json
 foreach($taskC08Number in @('04','05','06','07','08','09','10')){
  $taskC08Property='image'+$taskC08Number+'Admission';$taskC08PacketSHA=$taskC08Lease.$taskC08Property.sha256
  if(!$taskC08PacketSHA){throw ('C08_missing_packet_selection:'+ $taskC08Property)}
  $taskC08Variable=if($taskC08Number -in @('04','05')){'C06_C07_C05_IMAGE'+$taskC08Number+'_PACKET_SHA'}else{'C06_C07_C05_C08_IMAGE'+$taskC08Number+'_PACKET_SHA'}
  [Environment]::SetEnvironmentVariable($taskC08Variable,$taskC08PacketSHA,'Process')
 }
 $env:C06_C07_ATTACH='approved';$env:C08_IMAGE06_ATTACH='approved'
 & $taskC08Body -DescriptorPath $DescriptorPath -DescriptorSHA256 $DescriptorSHA256
}
