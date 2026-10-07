$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$helper='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\baseline\gateway-signed-compiled-extract03-20261007.ps1'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors);if($errors.Count){throw 'helper_parse_failed'}
foreach($name in @('Extract-Hash','Extract-WriteNew','Compiled-Inventory')){$definition=$ast.Find({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true);if(-not $definition){throw 'function_missing'};. ([scriptblock]::Create($definition.Extent.Text))}
$mappings='[{"key":"alerts","path":"E:/vw/veyviz-mobile-app-v2/services/alerts/dist"},{"key":"contracts","path":"E:/vw/veyviz-mobile-app-v2/libs/contracts/dist"},{"key":"shared","path":"E:/vw/veyviz-mobile-app-v2/libs/shared/dist"}]'|ConvertFrom-Json
Extract-WriteNew 'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/alerts-indeterminate-candidate-20261007-physical-before.json' @{files=@(Compiled-Inventory $mappings);runtimeExecuted=$false;DockerCalls=0}
