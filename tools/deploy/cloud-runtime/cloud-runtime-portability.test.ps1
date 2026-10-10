param([Parameter(Mandatory)][string]$SourcePath)
$ErrorActionPreference='Stop'
if ([IO.Path]::DirectorySeparatorChar -ne '/') { throw 'This qualification must execute in Linux Cloud Build.' }
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($SourcePath,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Canonical source parse failed.'}
$definition=@($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Assert-ReviewedRuntimePrivateParent'},$true))
if($definition.Count-ne1){throw 'Actual canonical private-boundary helper missing.'}
Invoke-Expression $definition[0].Extent.Text
$root='/run/veyviz-private';[IO.Directory]::CreateDirectory($root)|Out-Null;[IO.File]::SetUnixFileMode($root,[IO.UnixFileMode]448)
$test=Join-Path $root ('qualification-'+[Guid]::NewGuid().ToString('N'));[IO.Directory]::CreateDirectory($test)|Out-Null;[IO.File]::SetUnixFileMode($test,[IO.UnixFileMode]448)
function Refuses([ScriptBlock]$Action){$refused=$false;try{&$Action}catch{$refused=$true};if(!$refused){throw 'Private boundary admitted an exposed or linked path.'}}
try{
 Assert-ReviewedRuntimePrivateParent $test
 Refuses {Assert-ReviewedRuntimePrivateParent '/tmp'}
 [IO.File]::SetUnixFileMode($test,[IO.UnixFileMode]511)
 Refuses {Assert-ReviewedRuntimePrivateParent $test}
 [IO.File]::SetUnixFileMode($test,[IO.UnixFileMode]448)
 $child=Join-Path $test 'child';[IO.Directory]::CreateDirectory($child)|Out-Null;[IO.File]::SetUnixFileMode($child,[IO.UnixFileMode]448)
 Assert-ReviewedRuntimePrivateParent $child
 [IO.File]::SetUnixFileMode($test,[IO.UnixFileMode]493)
 Refuses {Assert-ReviewedRuntimePrivateParent $child}
 [IO.File]::SetUnixFileMode($test,[IO.UnixFileMode]448)
 $link=Join-Path $test 'linked';[IO.Directory]::CreateSymbolicLink($link,$child)|Out-Null
 $nested=Join-Path $child 'nested';[IO.Directory]::CreateDirectory($nested)|Out-Null;[IO.File]::SetUnixFileMode($nested,[IO.UnixFileMode]448)
 Refuses {Assert-ReviewedRuntimePrivateParent $link}
 Refuses {Assert-ReviewedRuntimePrivateParent ($link+'/nested')}
 Write-Output 'Actual canonical Linux private-boundary qualification passed (valid, outside, exposed leaf, exposed ancestor, symbolic-link refusal).'
}finally{Remove-Item -LiteralPath $test -Recurse -Force}
