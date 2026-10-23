$ErrorActionPreference='Stop'
Import-Module C:/Windows/System32/WindowsPowerShell/v1.0/Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1
$continuation='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/signing-retained14-ROOT-ADMITTED-native03-20261006.json'
$index='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/signing-retained14-root-current-index-native03-20261006.json'
if((Get-FileHash -LiteralPath $continuation).Hash.ToLowerInvariant() -cne '45fe432583275e14099ee42241bf2316141d7f105289b402958fa4b6f4b02d65'){throw 'root_continuation_changed'}
if((Get-FileHash -LiteralPath $index).Hash.ToLowerInvariant() -cne 'f17917e15b3c605ed55f65216450665437f91cb9cfd7e929e87bd33ec989bd4d'){throw 'root_retained_index_changed'}
& 'C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2/tools/deploy/invoke-veyviz-staging-deploy.ps1' `
 -Phase Signing `
 -RunId 'customer-native-44d8dfb14df7-20261004-prep01' `
 -SigningContinuationPath $continuation `
 -SigningContinuationSha256 '45fe432583275e14099ee42241bf2316141d7f105289b402958fa4b6f4b02d65' `
 -SigningRetainedProofIndexPath $index `
 -SigningRetainedProofIndexSha256 'f17917e15b3c605ed55f65216450665437f91cb9cfd7e929e87bd33ec989bd4d' `
 -SigningAttemptId 'native-retained14-20261006-attempt03' `
 -GoogleCredentialsPath 'C:/secure/veyviz-staging-terraform-sa.json' `
 -Execute
