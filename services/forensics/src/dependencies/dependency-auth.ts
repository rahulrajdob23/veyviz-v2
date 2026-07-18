import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { jwtVerify, SignJWT } from 'jose';

const ISSUER = 'veyviz-forensics-service';
const AUDIENCE = 'veyviz-forensics-dependency-facade';
const SUBJECT = 'forensics-owner';

export async function issueForensicsDependencyJwt(command: string, tenantId: string) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    tokenUse: 'internal_service',
    purpose: dependencyPurpose(command),
    tenantId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(SUBJECT)
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .setJti(randomUUID())
    .sign(readDependencySecret());
}

export async function verifyForensicsDependencyJwt(input: {
  token: string;
  command: string;
  tenantId: string;
}) {
  const { payload } = await jwtVerify(input.token, readDependencySecret(), {
    algorithms: ['HS256'],
    issuer: ISSUER,
    audience: AUDIENCE,
    subject: SUBJECT,
    clockTolerance: 10,
  });
  if (
    payload.tokenUse !== 'internal_service' ||
    payload.purpose !== dependencyPurpose(input.command) ||
    payload.tenantId !== input.tenantId
  ) {
    throw new Error('forensics dependency JWT claims are invalid');
  }
  return payload;
}

export function assertForensicsDependencyJwtConfig() {
  readDependencySecret();
}

function dependencyPurpose(command: string) {
  return `forensics.dependency.${command}`;
}

function readDependencySecret() {
  const direct = process.env.FORENSICS_DEPENDENCY_JWT_SECRET?.trim();
  const path = process.env.FORENSICS_DEPENDENCY_JWT_SECRET_FILE?.trim();
  const value = direct || (path && existsSync(path) ? readFileSync(path, 'utf8').trim() : '');
  if (!value) throw new Error('FORENSICS_DEPENDENCY_JWT_SECRET is required');
  return new TextEncoder().encode(value);
}
