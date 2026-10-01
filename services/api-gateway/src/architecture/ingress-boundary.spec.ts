import * as fs from 'node:fs';
import * as path from 'node:path';

const SRC_ROOT = path.resolve(__dirname, '..');
const ALLOWED_REDIS_FILES = new Set([
  path.normalize('auth/iam-authorization-revocation-subscriber.service.ts'),
  path.normalize('common/rate-limit.service.ts'),
  path.normalize('ws/dashboard-stats-subscriptions.ts'),
  path.normalize('ws/realtime-ws.service.ts'),
  path.normalize('ws/ws-ticket-store.ts'),
]);

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop() as string;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (
        entry.isFile() &&
        full.endsWith('.ts') &&
        !full.endsWith('.spec.ts')
      ) {
        out.push(full);
      }
    }
  }
  return out;
}

describe('api-gateway ingress boundary', () => {
  const files = listTsFiles(SRC_ROOT);

  it('does not use mongo/mongoose persistence APIs in ingress runtime', () => {
    const violations: string[] = [];
    for (const file of files) {
      const rel = path.relative(SRC_ROOT, file);
      const source = fs.readFileSync(file, 'utf8');
      const hasMongoImport =
        source.includes("from 'mongoose'") ||
        source.includes('from "mongoose"') ||
        source.includes("from 'mongodb'") ||
        source.includes('from "mongodb"') ||
        source.includes('InjectModel(');
      if (hasMongoImport) {
        violations.push(rel);
      }
    }
    expect(violations).toEqual([]);
  });

  it('limits Redis usage to websocket/ticket and ingress rate-limit paths only', () => {
    const violations: string[] = [];
    for (const file of files) {
      const rel = path.normalize(path.relative(SRC_ROOT, file));
      const source = fs.readFileSync(file, 'utf8');
      const usesRedis =
        source.includes("from 'ioredis'") ||
        source.includes('from "ioredis"') ||
        /\bnew\s+Redis\s*\(/.test(source);
      if (usesRedis && !ALLOWED_REDIS_FILES.has(rel)) {
        violations.push(rel);
      }
    }
    expect(violations).toEqual([]);
  });
});
