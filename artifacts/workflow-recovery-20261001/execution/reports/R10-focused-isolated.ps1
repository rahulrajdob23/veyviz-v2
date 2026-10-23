param([ValidateSet('alerts','reports')][string]$Service)
$ErrorActionPreference = 'Stop'
$taskRoot = 'E:/vw/wf-r17'
$taskPrimary = 'E:/vw/veyviz-mobile-app-v2'
$taskEvidence = "$taskPrimary/artifacts/workflow-recovery-20261001/execution/reports"
$taskConfig = @{
  rootDir = "$taskRoot/services/$Service/src"
  testEnvironment = 'node'
  transform = @{ '^.+\.(t|j)s$' = @('ts-jest', @{ tsconfig = "$taskRoot/services/$Service/tsconfig.json"; isolatedModules = $true }) }
  moduleNameMapper = @{}
}
if ($Service -eq 'alerts') {
  # Unchanged metadata leaves only; changed producer/service and cursor remain current source.
  $taskConfig.moduleNameMapper['^(?:\.{1,2}/)+models/(alert|delivery-attempt|delivery-job)\.model$'] = "$taskPrimary/services/alerts/dist/models/`$1.model.js"
  $taskSpecs = @('services/alerts/src/services/alerts-incident-changes.service.spec.ts', 'services/alerts/src/domains/alerts/alerts.service.spec.ts')
} else {
  # Exclude the changed projection schema from compiled-leaf reuse.
  $taskConfig.moduleNameMapper['^(?:\.{1,2}/)+models/(?!incident-projection\.model$)(.*)$'] = "$taskPrimary/services/reports/dist/services/reports/src/models/`$1.js"
  $taskSpecs = @('services/reports/src/services/report-incident-projection.service.spec.ts', 'services/reports/src/services/report-history-owner.spec.ts', 'services/reports/src/services/report-history-consumer.spec.ts', 'services/reports/src/services/report-incident-facts.spec.ts')
}
$taskPriorNodeOptions = $env:NODE_OPTIONS
try {
  $env:NODE_OPTIONS = '--max-old-space-size=512'
  $taskArguments = @("$taskPrimary/node_modules/jest/bin/jest.js", '--config', ($taskConfig | ConvertTo-Json -Depth 8 -Compress), '--runInBand', '--runTestsByPath') + @($taskSpecs | ForEach-Object { "$taskRoot/$_" })
  $ErrorActionPreference = 'Continue' # Jest writes its diagnostics to stderr; actual exit remains authoritative.
  & node @taskArguments 2>&1 | Tee-Object -FilePath "$taskEvidence/R10-$Service-focused-after.log"
  $taskExit = $LASTEXITCODE
} finally { $env:NODE_OPTIONS = $taskPriorNodeOptions }
exit $taskExit
