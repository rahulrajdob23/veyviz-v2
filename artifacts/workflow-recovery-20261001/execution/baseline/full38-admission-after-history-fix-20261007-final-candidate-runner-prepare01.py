from pathlib import Path
import json, hashlib
b=Path(__file__).parent
prefix='full38-admission-after-history-fix-20261007-'
s=(b/(prefix+'lpr-successor-authenticated-readonly01.ps1')).read_text(encoding='utf-8')
s="param([Parameter(Mandatory)][string]$ReadyCommandPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ReadyCommandSHA256)\n"+s
s=s.replace("$commandPath=Join-Path $base ($prefix+'lpr-successor-authenticated-ready-command01.json')", "$commandPath=$ReadyCommandPath")
s=s.replace("-cne 'ec829ed1d379f3acb1a4b5f6d9b0068dac61374db04e6315f8bb67b26f6df80e'", '-cne $ReadyCommandSHA256')
s=s.replace('$ready=Get-Content -LiteralPath $commandPath -Raw|ConvertFrom-Json', "$ready=Get-Content -LiteralPath $commandPath -Raw|ConvertFrom-Json\nif(-not $ready.rootReviewed -or $ready.rootExactPacketAdoptionPending){throw 'exact_final_ROOT_command_adoption_required'}\nif($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN'){throw 'reviewed_pwsh_7_6_5_en_IN_required'}")
s=s.replace('$ready.packet,$ready.compatibility,', '$ready.packet,$ready.manifest,$ready.compatibility,')
s=s.replace('1369dcfeab3d063053f39ce3081308d7a949a656','c7e7c7a235681b5e8f3da07a730035cf073a77ed').replace('sha256:1c54b550f56996800a28b7b29ac81ddf283134ed2bf7489f8011eb1745b171a1','sha256:dfef36d77e7dd80d13dd544b0d620901db824dfeca92b9c60c18c077ad364e9e').replace('Count -ne 8','Count -ne 9').replace('lpr-successor-authenticated-final-result01.json','final-candidate-authenticated-final-result01.json')
runner=b/(prefix+'final-candidate-authenticated-readonly01.ps1')
runner.open('x',encoding='utf-8',newline='').write(s)
pin=lambda p:{'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
review=json.loads((b/(prefix+'final-candidate-admission-review01.json')).read_text(encoding='utf-8'))
ready=json.loads((b/(prefix+'lpr-successor-authenticated-ready-command01.json')).read_text(encoding='utf-8'))
ready.update(kind='DRAFT-one-final-current-authenticated-admission-and-selected-proof38',rootReviewed=False,rootExactPacketAdoptionPending=True,executorCommit=review['executorCommit'],packet=review['packet'],manifest=review['manifest'],compatibility=review['compatibility'],executorConfigSnapshot=review['executorConfigSnapshot'],selectedPlan=review['selectedPlan'],sourcePins=review['sourcePins'],runner=pin(runner))
ready['acceptedSigningConfigDigests']=json.loads(Path(review['packet']['path']).read_text(encoding='utf-8'))['acceptedSigningConfigDigests']
ready['admissionDirectory']=str(b/(prefix+'final-candidate-authenticated-admission01'))
ready['proofRootDirectory']=str(b/(prefix+'final-candidate-authenticated-proof38-01'))
ready['futureRootDerivativeOnly']=True
ready['reportsSecurityDisclosure']=review['reportsSecurityDisclosure']
command=b/(prefix+'final-candidate-authenticated-command-DRAFT01.json')
command.open('x',encoding='utf-8').write(json.dumps(ready,indent=2)+'\n')
print(json.dumps({'runner':pin(runner),'commandDraft':pin(command),'rootReviewed':False,'gateLaunched':False}))
