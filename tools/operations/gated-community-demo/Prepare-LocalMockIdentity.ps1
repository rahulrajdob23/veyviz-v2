param([string]$CredentialPath='C:/secure/Credentials/staging-creds.txt',
      [string]$PrivateRoot='C:/secure/veyviz-gated-local-mock-20261029')
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$clientId='gated-local-mock-20261029'
$publisherId=$clientId
$root=[IO.Path]::GetFullPath($PrivateRoot)
if(-not $root.StartsWith('C:\secure\',[StringComparison]::OrdinalIgnoreCase)){throw 'Private credentials must remain in C:/secure.'}
$null=[IO.Directory]::CreateDirectory($root)
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$null=& icacls $root /inheritance:r /grant:r "*$($sid):(OI)(CI)F" /grant:r 'SYSTEM:(OI)(CI)F'
if($LASTEXITCODE){throw 'Cannot protect publisher credential directory.'}
function Protect-LocalSecret([byte[]]$Bytes,[string]$Name){
  $protected=[Security.Cryptography.ProtectedData]::Protect($Bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  [IO.File]::WriteAllBytes((Join-Path $root $Name),$protected)
}
$stage='admin_signin'
try{
  $null=Connect-GatedCommunity -CredentialPath $CredentialPath
  $stage='register_service_client'
  try{$existing=Invoke-GatedCommunityApi -Path "/web-api/service-clients/$clientId"}
  catch{if($_.Exception.Message -notmatch '\(404\)'){throw};$existing=$null}
  if(-not $existing){
    $null=Invoke-GatedCommunityApi -Method POST -Path '/web-api/service-clients' -Body @{
      clientId=$clientId;displayName='SIMULATED LOCAL AI - Floor Entrance';
      description='Human-authorized simulated data from this operator machine. Not physical camera measurements.';
      environment='staging';requestedPurposes=@('ai_rule_measurements_ingest','recordings_ingest','self_cert_rotation');adminStatus='active'
    }
  }
  $certPath=Join-Path $root 'client.crt.pem'
  if(-not [IO.File]::Exists($certPath)){
    $certificates=Invoke-GatedCommunityApi -Path "/web-api/service-clients/$clientId/certificates"
    if(@($certificates.data | Where-Object {$_.status -eq 'active'}).Count){throw 'Active certificate already exists; recover it before issuing another.'}
    $stage='issue_bootstrap_token'
    $token=Invoke-GatedCommunityApi -Method POST -Path '/web-api/service-clients/bootstrap-token' -Body @{clientId=$clientId;ttlMinutes=15}
    $rsa=[Security.Cryptography.RSA]::Create(2048)
    try{
      if([IO.File]::Exists((Join-Path $root 'client.key.pem'))){
        $passwordUtf8=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes((Join-Path $root 'client.passphrase.dpapi')),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
        $password=[Text.Encoding]::UTF8.GetString($passwordUtf8)
        $start=[Diagnostics.ProcessStartInfo]::new((Get-Command openssl -ErrorAction Stop).Source)
        $start.UseShellExecute=$false;$start.CreateNoWindow=$true
        $start.RedirectStandardInput=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
        foreach($arg in @('req','-new','-key',(Join-Path $root 'client.key.pem'),'-passin','stdin','-subj',"/CN=$clientId")){$start.ArgumentList.Add($arg)}
        $process=[Diagnostics.Process]::Start($start)
        $process.StandardInput.WriteLine($password);$process.StandardInput.Close()
        $csr=$process.StandardOutput.ReadToEnd();$null=$process.StandardError.ReadToEnd();$process.WaitForExit()
        if($process.ExitCode -or $csr -notmatch 'BEGIN CERTIFICATE REQUEST'){throw 'Retained enrollment key CSR failed.'}
        $process.Dispose()
      }else{
      $request=[Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=$clientId",$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
      $csr=$request.CreateSigningRequestPem()
      $passwordBytes=[Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
      $password=[Convert]::ToBase64String($passwordBytes)
      $passwordUtf8=[Text.Encoding]::UTF8.GetBytes($password)
      $pbe=[Security.Cryptography.PbeParameters]::new([Security.Cryptography.PbeEncryptionAlgorithm]::Aes256Cbc,[Security.Cryptography.HashAlgorithmName]::SHA256,100000)
      $encrypted=$rsa.ExportEncryptedPkcs8PrivateKey($passwordUtf8,$pbe)
      [IO.File]::WriteAllText((Join-Path $root 'client.key.pem'),[Security.Cryptography.PemEncoding]::WriteString('ENCRYPTED PRIVATE KEY',$encrypted),[Text.UTF8Encoding]::new($false))
      Protect-LocalSecret $passwordUtf8 'client.passphrase.dpapi'
      }
      $stage='exchange_certificate'
      $body=@{clientId=$clientId;tenantId='gated-community';bootstrapToken=$token.data.bootstrapToken;csr=$csr}|ConvertTo-Json -Compress
      $issued=Invoke-RestMethod -Uri 'https://staging.veyviz.com/api/service-clients/bootstrap-cert' -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 60
      $certificate=$issued.data.certificatePem
      if(-not $certificate -or $certificate -notmatch 'BEGIN CERTIFICATE'){throw 'Certificate response did not contain expected PEM.'}
      [IO.File]::WriteAllText($certPath,$certificate,[Text.UTF8Encoding]::new($false))
      [IO.File]::WriteAllText((Join-Path $root 'client.ca.pem'),$token.data.caCertificatePem,[Text.UTF8Encoding]::new($false))
    }finally{$rsa.Dispose();$password=$null;$passwordBytes=$null;$passwordUtf8=$null;$token=$null;$body=$null;$issued=$null}
  }
  $stage='register_redis_publisher'
  $passwordPath=Join-Path $root 'redis.password.dpapi'
  if(-not [IO.File]::Exists($passwordPath)){
    $created=Invoke-GatedCommunityApi -Method POST -Path '/web-api/redis-publishers' -Body @{
      publisherId=$publisherId;displayName='SIMULATED LOCAL AI - Floor Entrance';environment='staging';
      allowedStreams=@('analytics:footfall');redisDb=0;expiresAt=[DateTime]::UtcNow.AddDays(1).ToString('o')
    }
    if(-not $created.data.oneTimePassword){throw 'Publisher response omitted one-time password.'}
    Protect-LocalSecret ([Text.Encoding]::UTF8.GetBytes($created.data.oneTimePassword)) 'redis.password.dpapi'
    $created=$null
  }
  $stage='read_safe_handoff'
  $handoff=Invoke-GatedCommunityApi -Path "/web-api/redis-publishers/$publisherId/handoff"
  $ca=Invoke-GatedCommunityApi -Path '/web-api/redis-publishers/ca-certificate'
  $hand=if($handoff.data){$handoff.data}else{$handoff}
  $caData=if($ca.data){$ca.data}else{$ca}
  [IO.File]::WriteAllText((Join-Path $root 'redis.ca.pem'),$caData.pem,[Text.UTF8Encoding]::new($false))
  $metadata=@{tenantId='gated-community';siteId='aluva-ekm';registryId='kgf-studio-cam-05';cameraId='cam-05';agentId='kgf-studio';zoneId='kgf-studio-entrance';clientId=$clientId;
    publisherId=$publisherId;publisherGeneration=$hand.producerGeneration;sourceStream="tenant:gated-community:publisher:$($hand.username):analytics:footfall";
    httpsEndpoint='https://ingest-staging.veyviz.com/ingest-api/api/topology/measurement-frames/v2';
    certificatePath=$certPath;encryptedKeyPath=(Join-Path $root 'client.key.pem');keyPassphraseDpapiPath=(Join-Path $root 'client.passphrase.dpapi');
    redis=@{host=$hand.redisHost;port=$hand.redisPort;username=$hand.username;db=$hand.redisDb;passwordDpapiPath=$passwordPath;caCertificatePath=(Join-Path $root 'redis.ca.pem')};
    projectionPath=(Join-Path $root 'projection.json');statePath=(Join-Path $root 'publisher-state.json');doorId='gated-dashboard-demo-door';startAt=$null;openingBalance=10;simulated=$true}
  [IO.File]::WriteAllText((Join-Path $root 'local-mock.json'),($metadata|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
  Write-Output (@{kind='local-mock-identity-prepared';tenantId='gated-community';clientId=$clientId;publisherId=$publisherId;generation=$hand.producerGeneration;certificateReady=[IO.File]::Exists($certPath);privateRoot=$root;feedStarted=$false}|ConvertTo-Json -Compress)
}catch{
  $status='local'
  if($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode}
  $safe=$_.Exception.Message
  if($safe.Length -gt 350 -or $safe -match '(?i)BEGIN |password|bootstrapToken|bearer|secret'){$safe='Details withheld.'}
  throw "Local mock preparation failed at $stage ($status; $($_.Exception.GetType().Name)): $safe"
}
