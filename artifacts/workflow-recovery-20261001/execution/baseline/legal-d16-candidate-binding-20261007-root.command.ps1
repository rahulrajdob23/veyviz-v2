param([switch]$Execute,[string]$ClosedGraphReceiptPath,[ValidatePattern('^[a-f0-9]{64}$')][string]$ClosedGraphReceiptSha256)
$ErrorActionPreference='Stop'
$extractor=Join-Path $PSScriptRoot 'legal-d16-candidate-binding-20261007-extract.ps1'
if((Get-FileHash -LiteralPath $extractor).Hash.ToLowerInvariant() -cne '8fd186b36cfc98a19ee087c29d5a019cffb62be1daf63ebda7931440fa78f0be'){throw 'reviewed_legal_extractor_changed'}
$invokeParams=@{RequestPath=(Join-Path $PSScriptRoot 'legal-d16-candidate-binding-20261007-request.json');RequestSha256='6154f8fb0524ce4fb018842bc2b8fd69b294793b9e4b0d2225c89c9ba053875f'}
if($Execute){$invokeParams.Execute=$true;$invokeParams.ClosedGraphReceiptPath=$ClosedGraphReceiptPath;$invokeParams.ClosedGraphReceiptSha256=$ClosedGraphReceiptSha256}
& $extractor @invokeParams
