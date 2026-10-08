import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const body=fs.readFileSync(path.join(here,'check-controller.ps1'),'utf8').replace('Final candidate requires exactly three reviewed services.','Final candidate requires exactly reviewed LPR/Web/Reports.').replace('controller-pair-check.actual.json','controller-pair-check-v2.actual.json');
fs.writeFileSync(path.join(here,'check-controller-v2.ps1'),body,{flag:'wx'});
fs.writeFileSync(path.join(here,'controller-first-check-stop.json'),JSON.stringify({passed:false,reason:'Expected refusal text used a paraphrase; actual frozen controller correctly refused the schema5 review with Final candidate requires exactly reviewed LPR/Web/Reports. V2 matches the exact message. Candidate code and original check remain unchanged.'},null,2)+'\n',{flag:'wx'});
