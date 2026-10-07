param([Parameter(Mandatory)][ValidatePattern('^veyviz-staging-premium-cell-[A-Za-z0-9_-]+$')][string]$SecretName)
$ErrorActionPreference='Continue'
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN'){throw 'native_engine_required'}
$taskGcloud=(Get-Command gcloud -ErrorAction Stop).Source
$taskArguments=@('secrets','versions','access','latest',"--secret=$SecretName",'--project=veyviz-staging')
& $taskGcloud @taskArguments
exit $LASTEXITCODE
