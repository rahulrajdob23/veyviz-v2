"""Check execution records, not application/provider or human acceptance."""
import csv
import json
from collections import Counter, defaultdict, deque
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / 'execution'
checks = []

def check(name, ok):
    checks.append({'check': name, 'passed': bool(ok)})

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

source = list(csv.DictReader((ROOT / 'controls/SOURCE_JOB_TEST_TRACE.csv').open(encoding='utf-8-sig')))
rows = read(HERE / 'SOURCE_RECONCILIATION.json')['rows']
check('318 source IDs reconciled exactly once', Counter(r['source_id'] for r in source) == Counter(r['source_id'] for r in rows))
check('169 jobs and 149 cases retained', Counter(r['kind'] for r in rows) == {'implementation_job': 169, 'verification_case': 149})
check('all rows have disposition, reason, lane, evidence and test state', all(
    r['disposition'] in {'KEEP','REBASE','TEST-ONLY','REIMPLEMENT','DROP'} and r.get('reason') and
    r.get('assignedLane') and r.get('evidence') and r.get('tests') for r in rows))
check('DROP requires reason', all(r['reason'] for r in rows if r['disposition'] == 'DROP'))
graph = read(ROOT / 'controls/IMPLEMENTATION_GRAPH.json')
adj, deg = defaultdict(list), {n: 0 for n in graph['nodes']}
valid = all(a in deg and b in deg for a,b in graph['edges'])
check('graph references known nodes', valid)
if valid:
    for a,b in graph['edges']:
        adj[a].append(b)
        deg[b] += 1
    queue, order = deque(n for n in deg if deg[n] == 0), []
    while queue:
        n = queue.popleft()
        order.append(n)
        for child in adj[n]:
            deg[child] -= 1
            if deg[child] == 0:
                queue.append(child)
    check('execution graph acyclic', len(order) == len(deg))
    check('handoffs precede Dashboard', ['R1D-GATE','R2-START'] in graph['edges'])

def resource_collision(leases):
    held = set()
    for lease in leases:
        if lease.get('mode') != 'write' or lease.get('status') in {'released','frozen'}:
            continue
        resources = set(lease.get('resources', []))
        if held & resources:
            return True
        held |= resources
    return False

leases = read(HERE / 'LEASES.json')['leases']
check('active exclusive resources do not collide', not resource_collision(leases))
check('deliberate competing Analytics writers refused', resource_collision([
    {'mode':'write','resources':['analytics']}, {'mode':'write','resources':['analytics']}]))
check('independent contracts and Analytics allowed', not resource_collision([
    {'mode':'write','resources':['contracts']}, {'mode':'write','resources':['analytics']}]))
decisions = read(HERE / 'DECISIONS.json')['decisions']
check('all 28 source decisions registered exactly once', Counter(d['id'] for d in decisions) == Counter(f'DEC-{i:02}' for i in range(1,29)))
check('decisions preserve original disposition and execution evidence', all(d.get('sourceDisposition') and d.get('executionDisposition') and d.get('evidence') for d in decisions))
fixtures = read(HERE / 'FIXTURE_BINDINGS.json')['bindings']
check('all seven source families paired', {f['family'] for f in fixtures} == {'base','review','measurement','health','fact','receipt','track'})
check('fixture gaps are explicit, not provider proof', all(f.get('status') and f.get('source') and f.get('applicationBinding') for f in fixtures))
state = read(HERE / 'PROGRAM_STATE.json')
check('P0 closed and payments held', state['p0'] == 'CLOSED_OWNER_CONFIRMED' and state['selfServicePayments'] == 'HELD_OWNER_ORDER')
check('manual result requires a human record', state['manualTesting'] != 'MANUAL_VERIFIED' or bool(state.get('humanVerificationRecord')))
check('release cannot pass with open activation gates', state['releaseStatus'] != 'COMPLETE' or all(g['status'] == 'PASS' for g in state['activationGates']))
result = {'evidenceClass':'EXECUTION_RECORD_CHECK_ONLY','checks':checks,'passed':sum(c['passed'] for c in checks),'failed':sum(not c['passed'] for c in checks)}
(HERE / 'EXECUTION_CHECK_RESULTS.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result,indent=2))
raise SystemExit(1 if result['failed'] else 0)
