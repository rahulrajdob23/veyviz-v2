import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
let body=fs.readFileSync(path.join(here,'check-controller-v2.ps1'),'utf8');
body=body.replace('controller-pair-check-v2.actual.json','controller-pair-check-diagnostic.actual.json');
body=body.replace('} catch { $stopped=$_.Exception.Message }',()=>`} catch {
    $stopped=$_.Exception.Message
    if ($stopped -ceq 'Reports/Web inherited authority changed.') {
      $m=Get-Content -LiteralPath $c.finalCandidate.path -Raw|ConvertFrom-Json
      $p=Get-Content -LiteralPath $m.predecessor.path -Raw|ConvertFrom-Json
      $pm=Get-Content -LiteralPath $p.finalCandidate.path -Raw|ConvertFrom-Json
      $r=Get-Content -LiteralPath $m.reportsWebReadback.path -Raw|ConvertFrom-Json
      @{actualIam=(ConvertTo-SigningContinuationCanonicalJson $m.iamSuccessor);expectedIam=(ConvertTo-SigningContinuationCanonicalJson $pm.iamSuccessor);count=@($r.images).Count;actualKeys=(ConvertTo-SigningContinuationCanonicalJson @($r.images.key|Sort-Object));expectedKeys=(ConvertTo-SigningContinuationCanonicalJson @('reports-service','web'))}|ConvertTo-Json -Compress|Write-Host
    }
  }`);
fs.writeFileSync(path.join(here,'check-controller-diagnostic.ps1'),body,{flag:'wx'});
