function Invoke-SigningContinuationReadbackBatch {
  param($Continuation, [object[]]$Jobs, [string]$AttemptDirectory)
  if ($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion -lt [version]'7.3') { throw 'Signing parallel readback requires the admitted PowerShell Core engine.' }
  # Two complete readbacks include all nested validator reads/downloads; no inner fan-out.
  $session = [Management.Automation.Runspaces.InitialSessionState]::CreateDefault()
  foreach ($name in @('Format-CommandArgument','Write-PlannedCommand','Invoke-NativeProcess','Invoke-NativeCommand','Invoke-NativeCapture','Get-SigningContinuationHash','Get-SigningContinuationRetiredSubmission','Assert-SigningContinuationJob','Resolve-RecordSourceRevision','Invoke-SigningContinuationReadback')) {
    $definition = (Get-Command -Name $name -CommandType Function -ErrorAction Stop).ScriptBlock.ToString()
    $session.Commands.Add([Management.Automation.Runspaces.SessionStateFunctionEntry]::new($name, $definition))
  }
  $bindings = [ordered]@{
    project=$project; region=$region; RunId=$RunId; gcloudCommand=$gcloudCommand; preview=[bool]$preview
    redactedPrivateValues=@($script:RedactedPrivateValues); location=(Get-Location).Path
    culture=[Globalization.CultureInfo]::CurrentCulture.Name; uiCulture=[Globalization.CultureInfo]::CurrentUICulture.Name
    edition=$PSVersionTable.PSEdition; version=$PSVersionTable.PSVersion.ToString()
    engine=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
    nativeArgumentPassing=$PSNativeCommandArgumentPassing.ToString(); nativeErrorPreference=$PSNativeCommandUseErrorActionPreference
  } | ConvertTo-Json -Depth 100 -Compress
  $continuationJson = $Continuation | ConvertTo-Json -Depth 100 -Compress
  $paths = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $jobJson = @(foreach ($job in $Jobs) {
    $prefix = [IO.Path]::GetFullPath((Join-Path $AttemptDirectory "$($job.key).$($job.id)"))
    if (-not $paths.Add($prefix)) { throw 'Signing parallel readback output paths are not unique.' }
    $job | ConvertTo-Json -Depth 100 -Compress
  })
  $worker = {
    param($Index, [string]$ContinuationJson, [string]$JobJson, [string]$AttemptDirectory, [string]$BindingsJson)
    $ErrorActionPreference = 'Stop'
    Set-StrictMode -Version 2.0
    $job = $JobJson | ConvertFrom-Json
    try {
      $bindings = $BindingsJson | ConvertFrom-Json
      if ($PSVersionTable.PSEdition -cne $bindings.edition -or $PSVersionTable.PSVersion.ToString() -cne $bindings.version -or
          [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName -cne $bindings.engine) { throw 'Signing parallel readback engine mismatch.' }
      [Threading.Thread]::CurrentThread.CurrentCulture = [Globalization.CultureInfo]::GetCultureInfo($bindings.culture)
      [Threading.Thread]::CurrentThread.CurrentUICulture = [Globalization.CultureInfo]::GetCultureInfo($bindings.uiCulture)
      Set-Location -LiteralPath $bindings.location
      $global:project=$bindings.project; $global:region=$bindings.region; $global:RunId=$bindings.RunId
      $global:gcloudCommand=$bindings.gcloudCommand; $global:preview=$bindings.preview
      $global:RedactedPrivateValues=@($bindings.redactedPrivateValues)
      $global:PSNativeCommandArgumentPassing=$bindings.nativeArgumentPassing
      $global:PSNativeCommandUseErrorActionPreference=$bindings.nativeErrorPreference
      $global:LASTEXITCODE=-1
      $continuation = $ContinuationJson | ConvertFrom-Json
      $result = @(Invoke-SigningContinuationReadback $continuation $job $AttemptDirectory)
      if ($result.Count -ne 1) { throw 'Signing parallel readback did not return exactly one result.' }
      [pscustomobject]@{index=$Index;result=$result[0];error=$null} | ConvertTo-Json -Depth 100 -Compress
    } catch {
      [pscustomobject]@{index=$Index;result=$null;error="$($job.id): $($_.Exception.Message)"} | ConvertTo-Json -Depth 100 -Compress
    }
  }
  $pool = [RunspaceFactory]::CreateRunspacePool($session)
  $null = $pool.SetMaxRunspaces(2)
  $null = $pool.SetMinRunspaces(1)
  $rows = @()
  try {
    $pool.Open()
    # Fixed pairs avoid an extra scheduler; every started worker is joined, even on refusal.
    for ($offset = 0; $offset -lt $Jobs.Count; $offset += 2) {
      $running = @()
      for ($index = $offset; $index -lt [Math]::Min($offset + 2, $Jobs.Count); $index++) {
        $shell = [PowerShell]::Create()
        try {
          $shell.RunspacePool = $pool
          $null = $shell.AddScript($worker.ToString()).AddArgument($index).AddArgument($continuationJson).AddArgument($jobJson[$index]).AddArgument($AttemptDirectory).AddArgument($bindings)
          $running += [pscustomobject]@{index=$index;shell=$shell;handle=$shell.BeginInvoke()}
        } catch {
          $rows += [pscustomobject]@{index=$index;result=$null;error="$($Jobs[$index].id): $($_.Exception.Message)"}
          $shell.Dispose()
        }
      }
      foreach ($item in $running) {
        try {
          $output = @($item.shell.EndInvoke($item.handle))
          if ($output.Count -ne 1) { throw 'Signing parallel worker output count mismatch.' }
          $row = $output[0] | ConvertFrom-Json
          if ($row.index -ne $item.index) { throw 'Signing parallel worker result index mismatch.' }
          $rows += $row
        } catch {
          $rows += [pscustomobject]@{index=$item.index;result=$null;error="$($Jobs[$item.index].id): $($_.Exception.Message)"}
        } finally { $item.shell.Dispose() }
      }
    }
  } finally { $pool.Dispose() }
  $ordered = @($rows | Sort-Object index)
  return [pscustomobject]@{
    results=@($ordered | Where-Object { $null -eq $_.error } | ForEach-Object { $_.result })
    errors=@($ordered | Where-Object { $null -ne $_.error } | ForEach-Object { $_.error })
  }
}
