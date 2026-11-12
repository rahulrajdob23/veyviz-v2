import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import * as forge from 'node-forge';
import type {
  DeviceIdentityStore,
  IdentitySubjectKind,
} from '../persistence/device-identity.store';
import { CertificateAuthorityService } from './certificate-authority.service';

const originalEnv = process.env;
const CA_ENV_KEYS = [
  'DEVICE_CA_CERT_PEM',
  'DEVICE_CA_KEY_PEM',
  'DEVICE_CA_CERT_PATH',
  'DEVICE_CA_KEY_PATH',
  'SERVICE_CLIENT_CA_CERT_PEM',
  'SERVICE_CLIENT_CA_KEY_PEM',
  'SERVICE_CLIENT_CA_CERT_PATH',
  'SERVICE_CLIENT_CA_KEY_PATH',
  'DEVICE_CERT_VALIDITY_DAYS',
  'SERVICE_CLIENT_CERT_VALIDITY_DAYS',
];

// Every directory handed out here holds a CA private key. They are removed after
// each test so a test run does not leave signing material behind in the OS temp
// folder.
const tempCaDirs: string[] = [];
function tempCaDir() {
  const dir = mkdtempSync(join(tmpdir(), 'veyviz-ca-'));
  tempCaDirs.push(dir);
  return dir;
}

// What the service logged about an unusable authority. The detail belongs here
// and nowhere near the HTTP body, so the tests assert both halves of that.
const caLog: string[] = [];

beforeEach(() => {
  process.env = { ...originalEnv };
  for (const key of CA_ENV_KEYS) delete process.env[key];
  caLog.length = 0;
});

afterEach(() => {
  process.env = originalEnv;
  while (tempCaDirs.length > 0) {
    rmSync(tempCaDirs.pop() as string, { recursive: true, force: true });
  }
});

type AuthorityRow = { cert_pem: string; key_pem: string; issuer_common_name: string };
type PutInput = {
  tenantId: string;
  kind: IdentitySubjectKind;
  certPem: string;
  keyPem: string;
  issuerCommonName: string;
};

function fakeStore(
  seed: AuthorityRow | null = null,
  persistNothing = false,
  // The real putAuthority is `insert ... on conflict do nothing` followed by a
  // re-read, so it can hand back a row that is not the one it was given. Set
  // this to reproduce a concurrent first boot, where another pod won the insert.
  putReturns: AuthorityRow | null = null,
) {
  const calls = { get: [] as Array<[string, string]>, put: [] as PutInput[] };
  let row = seed;
  const store = {
    async getAuthority(tenantId: string, kind: IdentitySubjectKind) {
      calls.get.push([tenantId, kind]);
      return row;
    },
    async putAuthority(input: PutInput) {
      calls.put.push(input);
      if (persistNothing) return null;
      row = putReturns ?? {
        cert_pem: input.certPem,
        key_pem: input.keyPem,
        issuer_common_name: input.issuerCommonName,
      };
      return row;
    },
  } as unknown as DeviceIdentityStore;
  return { store, calls };
}

function sha256Hex(value: Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

function derFingerprint(cert: forge.pki.Certificate) {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  return sha256Hex(Buffer.from(der, 'binary'));
}

function extensionOf<T>(cert: forge.pki.Certificate, name: string): T {
  const extension = cert.getExtension(name);
  assert.ok(extension, `certificate is missing the ${name} extension`);
  return extension as unknown as T;
}

function bigint(hex: string) {
  return BigInt(`0x${hex}`);
}

// node-forge throws out of verify() when the issuer name does not match as well
// as when the signature does not check out. Both mean the same thing here: this
// CA did not sign this certificate.
function verifiesAgainst(caCert: forge.pki.Certificate, cert: forge.pki.Certificate) {
  try {
    return caCert.verify(cert);
  } catch {
    return false;
  }
}

// The signed certificate is what a peer enforces; the response body only reports
// it. Reading validity back out of the issued DER is the assertion that matters,
// and the response is checked against it so the two cannot drift apart.
function signedLifetimeDays(issued: {
  certificatePem: string;
  validFrom: string;
  validTo: string;
}) {
  const cert = forge.pki.certificateFromPem(issued.certificatePem);
  const signed =
    (cert.validity.notAfter.getTime() - cert.validity.notBefore.getTime()) / 86_400_000;
  const reported = (Date.parse(issued.validTo) - Date.parse(issued.validFrom)) / 86_400_000;
  assert.ok(
    Math.abs(signed - reported) < 1 / 86_400,
    `the signed certificate is valid for ${signed} days but the response reported ${reported}`,
  );
  return signed;
}

// Real key material, generated once per run and shared. RSA-2048 in pure JS is
// slow enough that a fresh keypair per test would dominate the suite.
let subjectKeysCache: forge.pki.rsa.KeyPair | undefined;
function subjectKeys() {
  if (!subjectKeysCache) {
    subjectKeysCache = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  }
  return subjectKeysCache;
}

// A second, genuinely different subject keypair. Reusing the shared one for both
// CSRs would let a service that carried the first CSR's key into every
// certificate pass the key-confusion test, so this one is worth its keygen.
let secondSubjectKeysCache: forge.pki.rsa.KeyPair | undefined;
function secondSubjectKeys() {
  if (!secondSubjectKeysCache) {
    secondSubjectKeysCache = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  }
  return secondSubjectKeysCache;
}

type GeneratedCa = {
  bundle: { issuer: string; caCertificatePem: string; caCertificateFingerprint: string };
  put: PutInput;
  getCalls: number;
};
let generatedCaCache: GeneratedCa | undefined;

// Exercises the generate-and-persist branch once; the later tests replay the PEM
// it produced through the configured-authority path so they do not each pay for
// another 2048-bit keygen.
async function generatedDeviceCa(): Promise<GeneratedCa> {
  if (!generatedCaCache) {
    const { store, calls } = fakeStore();
    const bundle = await new CertificateAuthorityService(store).bundle('tenant-a', 'device');
    generatedCaCache = { bundle, put: calls.put[0], getCalls: calls.get.length };
  }
  return generatedCaCache;
}

// A second, genuinely different authority for the same tenant. Which CA signed a
// certificate cannot be proven with only one CA in play, so the tests that care
// about authority selection need this one too.
let generatedServiceClientCaCache: GeneratedCa | undefined;
async function generatedServiceClientCa(): Promise<GeneratedCa> {
  if (!generatedServiceClientCaCache) {
    const { store, calls } = fakeStore();
    const bundle = await new CertificateAuthorityService(store).bundle(
      'tenant-a',
      'service_client',
    );
    generatedServiceClientCaCache = { bundle, put: calls.put[0], getCalls: calls.get.length };
  }
  return generatedServiceClientCaCache;
}

function buildCsrPem(
  keys: forge.pki.rsa.KeyPair,
  commonName: string | null,
  signWith: forge.pki.rsa.PrivateKey = keys.privateKey,
) {
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keys.publicKey;
  csr.setSubject(commonName === null ? [] : [{ name: 'commonName', value: commonName }]);
  csr.sign(signWith, forge.md.sha256.create());
  return forge.pki.certificationRequestToPem(csr);
}

async function serviceWithConfiguredDeviceCa() {
  const ca = await generatedDeviceCa();
  process.env.DEVICE_CA_CERT_PEM = ca.bundle.caCertificatePem;
  process.env.DEVICE_CA_KEY_PEM = ca.put.keyPem;
  const { store, calls } = fakeStore();
  return { service: caService(store), calls, ca };
}

// A hand-built authority certificate, so a test can produce material that is
// perfectly valid PEM and wrong in exactly one way. It reuses the shared subject
// keypair by default because a fresh RSA-2048 keygen per test would dominate the
// suite.
function buildCaCertPem(
  keys: forge.pki.rsa.KeyPair = subjectKeys(),
  options: { commonName?: string | null; cA?: boolean; notAfter?: Date } = {},
) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = options.notAfter ?? new Date(Date.now() + 86_400_000);
  const subject =
    options.commonName === null
      ? [{ name: 'organizationName', value: 'Veyviz' }]
      : [
          { name: 'commonName', value: options.commonName ?? 'Hand Built CA' },
          { name: 'organizationName', value: 'Veyviz' },
        ];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([{ name: 'basicConstraints', cA: options.cA ?? true }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}

function isBadRequest(pattern: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof BadRequestException, `expected BadRequestException, got ${error}`);
    assert.match((error as Error).message, pattern);
    return true;
  };
}

// A service whose log can be read back. Every CA-fault test needs it, because the
// reason no longer travels on the exception.
function caService(store: DeviceIdentityStore = fakeStore().store) {
  const service = new CertificateAuthorityService(store);
  Reflect.set(service, 'logger', { error: (line: string) => caLog.push(line) });
  return service;
}

// A broken CA is the server's fault: 503, one sentence on the wire, the reason in
// the log. Asserting all three together is what stops the detail drifting back
// into the response body, and stops a 400 telling a caller its CSR was wrong.
function isCaUnavailable(pattern: RegExp) {
  return (error: unknown) => {
    assert.ok(
      error instanceof ServiceUnavailableException,
      `expected ServiceUnavailableException, got ${error}`,
    );
    assert.equal(error.getStatus(), 503);
    assert.equal(error.message, 'certificate authority is unavailable');
    const body = JSON.stringify(error.getResponse());
    assert.doesNotMatch(body, pattern, `the response body leaked CA detail: ${body}`);
    assert.ok(
      caLog.some((line) => pattern.test(line)),
      `nothing logged matched ${pattern}; log was: ${caLog.join(' | ') || '(empty)'}`,
    );
    return true;
  };
}

test('generates a self-signed CA and persists exactly the material it hands back', async () => {
  const ca = await generatedDeviceCa();

  assert.equal(ca.getCalls, 1);
  assert.equal(ca.put.tenantId, 'tenant-a');
  assert.equal(ca.put.kind, 'device');
  assert.equal(ca.put.issuerCommonName, 'Veyviz Device CA (tenant-a)');
  assert.equal(ca.bundle.issuer, 'Veyviz Device CA (tenant-a)');

  const cert = forge.pki.certificateFromPem(ca.bundle.caCertificatePem);
  assert.equal(cert.subject.getField('CN').value, 'Veyviz Device CA (tenant-a)');
  assert.equal(cert.subject.getField('O').value, 'Veyviz');
  // Self-signed: it names itself as issuer and its own key verifies it.
  assert.equal(cert.issuer.getField('CN').value, 'Veyviz Device CA (tenant-a)');
  assert.equal(cert.verify(cert), true);

  assert.equal(extensionOf<{ cA?: boolean }>(cert, 'basicConstraints').cA, true);
  assert.equal(extensionOf<{ keyCertSign?: boolean }>(cert, 'keyUsage').keyCertSign, true);
  extensionOf(cert, 'subjectKeyIdentifier');

  const publicKey = cert.publicKey as forge.pki.rsa.PublicKey;
  assert.equal(publicKey.n.bitLength(), 2048);

  // The persisted private key must be the one inside the persisted certificate.
  const privateKey = forge.pki.privateKeyFromPem(ca.put.keyPem) as forge.pki.rsa.PrivateKey;
  assert.equal(privateKey.n.toString(16), publicKey.n.toString(16));
  assert.equal(ca.put.certPem.trim(), ca.bundle.caCertificatePem.trim());

  assert.equal(ca.bundle.caCertificateFingerprint, derFingerprint(cert));

  const lifetimeDays =
    (cert.validity.notAfter.getTime() - cert.validity.notBefore.getTime()) / 86_400_000;
  assert.ok(Math.abs(lifetimeDays - 3650) < 1, `CA lifetime was ${lifetimeDays} days`);
});

test('a stored CA is reused instead of minting a second one', async () => {
  const ca = await generatedDeviceCa();
  const { store, calls } = fakeStore({
    cert_pem: ca.bundle.caCertificatePem,
    key_pem: ca.put.keyPem,
    issuer_common_name: 'ignored-by-the-parser',
  });

  const bundle = await new CertificateAuthorityService(store).bundle('tenant-a', 'device');

  assert.equal(calls.put.length, 0);
  assert.deepEqual(calls.get, [['tenant-a', 'device']]);
  assert.equal(bundle.caCertificateFingerprint, ca.bundle.caCertificateFingerprint);
  // The issuer is read out of the certificate, not out of the stored column.
  assert.equal(bundle.issuer, 'Veyviz Device CA (tenant-a)');
});

test('a pod that loses the first-boot race adopts the persisted CA, not its own', async () => {
  const winner = await generatedDeviceCa();
  // Two pods boot at once, both find no authority, both generate one. The insert
  // is `on conflict do nothing` followed by a re-read, so the loser is handed
  // back the winner's row and must serve that. If it kept its own material the
  // tenant would have two live CAs and half the fleet would be rejected.
  const { store, calls } = fakeStore(null, false, {
    cert_pem: winner.bundle.caCertificatePem,
    key_pem: winner.put.keyPem,
    issuer_common_name: 'ignored-by-the-parser',
  });

  const bundle = await new CertificateAuthorityService(store).bundle('tenant-a', 'device');

  assert.equal(calls.put.length, 1);
  // It really did mint its own first — this is the material it has to discard.
  assert.notEqual(calls.put[0].certPem.trim(), winner.bundle.caCertificatePem.trim());
  assert.equal(bundle.caCertificatePem.trim(), winner.bundle.caCertificatePem.trim());
  assert.equal(bundle.caCertificateFingerprint, winner.bundle.caCertificateFingerprint);
  assert.equal(bundle.issuer, 'Veyviz Device CA (tenant-a)');
});

test('a persistence write that returns nothing fails loudly instead of issuing', async () => {
  const { store, calls } = fakeStore(null, true);

  await assert.rejects(
    new CertificateAuthorityService(store).bundle('tenant-a', 'service_client'),
    /certificate authority persistence failed/,
  );
  assert.equal(calls.put.length, 1);
});

test('the service-client authority is a separate, separately-labelled CA', async () => {
  const { store, calls } = fakeStore();

  const bundle = await new CertificateAuthorityService(store).bundle('tenant-b', 'service_client');

  assert.deepEqual(calls.get, [['tenant-b', 'service_client']]);
  assert.equal(calls.put[0].kind, 'service_client');
  assert.equal(bundle.issuer, 'Veyviz Service Client CA (tenant-b)');
  assert.equal(
    forge.pki.certificateFromPem(bundle.caCertificatePem).subject.getField('CN').value,
    'Veyviz Service Client CA (tenant-b)',
  );
});

test('a configured CA in the environment wins and the store is never read', async () => {
  const ca = await generatedDeviceCa();
  // Secret Manager and CSI mounts hand PEM over with escaped newlines.
  process.env.DEVICE_CA_CERT_PEM = ca.bundle.caCertificatePem.replace(/\r?\n/g, '\\n');
  process.env.DEVICE_CA_KEY_PEM = ca.put.keyPem.replace(/\r?\n/g, '\\n');
  const { store, calls } = fakeStore();

  const bundle = await new CertificateAuthorityService(store).bundle('tenant-a', 'device');

  assert.equal(calls.get.length, 0);
  assert.equal(calls.put.length, 0);
  assert.equal(bundle.caCertificateFingerprint, ca.bundle.caCertificateFingerprint);
});

test('a configured CA read from files is used', async () => {
  const ca = await generatedDeviceCa();
  const dir = tempCaDir();
  const certPath = join(dir, 'ca.crt');
  const keyPath = join(dir, 'ca.key');
  writeFileSync(certPath, ca.bundle.caCertificatePem);
  writeFileSync(keyPath, ca.put.keyPem);
  process.env.DEVICE_CA_CERT_PATH = certPath;
  process.env.DEVICE_CA_KEY_PATH = keyPath;
  const { store, calls } = fakeStore();

  const bundle = await new CertificateAuthorityService(store).bundle('tenant-a', 'device');

  assert.equal(calls.get.length, 0);
  assert.equal(bundle.caCertificateFingerprint, ca.bundle.caCertificateFingerprint);
});

test('configured CA file paths win over configured CA PEMs', async () => {
  // Two different, individually valid authorities. The mounted files are the
  // live ones; the inline PEMs are a stale leftover in the deployment. Only the
  // precedence rule decides which the pod trusts, so it has to be asserted with
  // material that can tell them apart.
  const onDisk = await generatedDeviceCa();
  const inEnv = await generatedServiceClientCa();
  const dir = tempCaDir();
  const certPath = join(dir, 'ca.crt');
  const keyPath = join(dir, 'ca.key');
  writeFileSync(certPath, onDisk.bundle.caCertificatePem);
  writeFileSync(keyPath, onDisk.put.keyPem);
  process.env.DEVICE_CA_CERT_PATH = certPath;
  process.env.DEVICE_CA_KEY_PATH = keyPath;
  process.env.DEVICE_CA_CERT_PEM = inEnv.bundle.caCertificatePem;
  process.env.DEVICE_CA_KEY_PEM = inEnv.put.keyPem;

  const service = new CertificateAuthorityService(fakeStore().store);
  const bundle = await service.bundle('tenant-a', 'device');

  assert.equal(bundle.caCertificateFingerprint, onDisk.bundle.caCertificateFingerprint);
  assert.notEqual(bundle.caCertificateFingerprint, inEnv.bundle.caCertificateFingerprint);
  assert.equal(bundle.issuer, 'Veyviz Device CA (tenant-a)');

  // And the certificates it hands out are signed by the file-mounted CA too, not
  // just advertised as such in the bundle.
  const issued = await service.issue(
    'tenant-a',
    'device',
    'device-77',
    buildCsrPem(subjectKeys(), 'device-77'),
  );
  const cert = forge.pki.certificateFromPem(issued.certificatePem);
  assert.equal(
    verifiesAgainst(forge.pki.certificateFromPem(onDisk.bundle.caCertificatePem), cert),
    true,
  );
  assert.equal(
    verifiesAgainst(forge.pki.certificateFromPem(inEnv.bundle.caCertificatePem), cert),
    false,
  );
});

test('half-configured, missing, or unusable CA material fails closed', async () => {
  const ca = await generatedDeviceCa();

  process.env.DEVICE_CA_CERT_PEM = ca.bundle.caCertificatePem;
  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(/DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM must both be set/),
  );
  delete process.env.DEVICE_CA_CERT_PEM;

  process.env.DEVICE_CA_CERT_PATH = join(tmpdir(), 'veyviz-ca-does-not-exist.crt');
  process.env.DEVICE_CA_KEY_PATH = join(tmpdir(), 'veyviz-ca-does-not-exist.key');
  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(/DEVICE_CA_CERT_PATH and DEVICE_CA_KEY_PATH must exist/),
  );
  delete process.env.DEVICE_CA_CERT_PATH;
  delete process.env.DEVICE_CA_KEY_PATH;

  // Files that exist and read fine but do not hold CA material — a mis-keyed
  // secret, or a mount that came up with a placeholder in it. The path branch
  // has to fail on the parse rather than hand back a half-built authority.
  const dir = tempCaDir();
  const unusableCertPath = join(dir, 'ca.crt');
  const unusableKeyPath = join(dir, 'ca.key');
  writeFileSync(unusableCertPath, 'this is not a certificate\n');
  writeFileSync(unusableKeyPath, ca.put.keyPem);
  process.env.DEVICE_CA_CERT_PATH = unusableCertPath;
  process.env.DEVICE_CA_KEY_PATH = unusableKeyPath;
  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(/invalid certificate authority material/),
  );
  delete process.env.DEVICE_CA_CERT_PATH;
  delete process.env.DEVICE_CA_KEY_PATH;

  process.env.DEVICE_CA_CERT_PEM =
    '-----BEGIN CERTIFICATE-----\nbm90LWEtY2VydA==\n-----END CERTIFICATE-----';
  process.env.DEVICE_CA_KEY_PEM = ca.put.keyPem;
  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(/invalid certificate authority material/),
  );
});

test('issues a device certificate that the CA actually verifies', async () => {
  const { service, ca, calls } = await serviceWithConfiguredDeviceCa();
  const csrPem = buildCsrPem(subjectKeys(), 'device-77');

  const issued = await service.issue('tenant-a', 'device', 'device-77', csrPem);

  assert.equal(calls.get.length, 0);
  const cert = forge.pki.certificateFromPem(issued.certificatePem);
  const caCert = forge.pki.certificateFromPem(ca.bundle.caCertificatePem);

  // The signature check is the whole point of the service.
  assert.equal(caCert.verify(cert), true);
  assert.equal(
    new X509Certificate(issued.certificatePem).checkIssued(
      new X509Certificate(ca.bundle.caCertificatePem),
    ),
    true,
    'OpenSSL must recognize the CA as the leaf issuer, including its key identifier',
  );
  assert.equal(cert.subject.getField('CN').value, 'device-77');
  assert.equal(cert.issuer.getField('CN').value, 'Veyviz Device CA (tenant-a)');
  assert.equal(
    (cert.publicKey as forge.pki.rsa.PublicKey).n.toString(16),
    subjectKeys().publicKey.n.toString(16),
  );

  assert.equal(extensionOf<{ cA?: boolean }>(cert, 'basicConstraints').cA, false);
  const extKeyUsage = extensionOf<{ clientAuth?: boolean; serverAuth?: boolean }>(
    cert,
    'extKeyUsage',
  );
  assert.equal(extKeyUsage.clientAuth, true);
  assert.notEqual(extKeyUsage.serverAuth, true);
  const keyUsage = extensionOf<{ digitalSignature?: boolean; keyCertSign?: boolean }>(
    cert,
    'keyUsage',
  );
  assert.equal(keyUsage.digitalSignature, true);
  assert.notEqual(keyUsage.keyCertSign, true);
  const san = extensionOf<{ altNames: Array<{ type: number; value: string }> }>(
    cert,
    'subjectAltName',
  );
  assert.equal(san.altNames.length, 1);
  assert.equal(san.altNames[0].type, 6);
  assert.equal(san.altNames[0].value, 'urn:veyviz:device:tenant-a:device-77');

  assert.equal(issued.issuer, 'Veyviz Device CA (tenant-a)');
  assert.deepEqual(issued.certificateChainPem, [ca.bundle.caCertificatePem]);
  assert.equal(issued.fingerprint, derFingerprint(cert));
  assert.equal(issued.csrFingerprint, sha256Hex(Buffer.from(`${csrPem.trim()}\n`, 'utf8')));
  assert.equal(
    issued.publicKeyFingerprint,
    sha256Hex(
      Buffer.from(
        forge.asn1.toDer(forge.pki.publicKeyToAsn1(subjectKeys().publicKey)).getBytes(),
        'binary',
      ),
    ),
  );

  // Serial round-trips through DER, where leading zero bytes are not stripped.
  assert.equal(bigint(cert.serialNumber), bigint(issued.serial));
  assert.match(issued.serial, /^[1-9a-f][0-9a-f]*$/);
  // 16 random bytes, high bit cleared, leading zeros stripped: that is 31 or 32
  // hex characters and nothing else. Without the lower bound a counter would
  // satisfy every other assertion here.
  assert.ok(issued.serial.length >= 31, `serial ${issued.serial} is too short to be 16 bytes`);
  assert.ok(issued.serial.length <= 32);
  // The high bit is cleared so the DER integer is never negative.
  assert.ok(bigint(issued.serial) < 2n ** 127n);

  assert.equal(Date.parse(issued.validTo) - Date.parse(issued.validFrom), 365 * 86_400_000);
  // X.509 validity is second-precision, so the reported instants only round-trip
  // to the nearest second.
  assert.ok(Math.abs(cert.validity.notBefore.getTime() - Date.parse(issued.validFrom)) < 1000);
  assert.ok(Math.abs(cert.validity.notAfter.getTime() - Date.parse(issued.validTo)) < 1000);
});

test('serial numbers and fingerprints do not repeat across issuances', async () => {
  const { service } = await serviceWithConfiguredDeviceCa();
  const csrPem = buildCsrPem(subjectKeys(), 'device-77');

  // Two samples cannot tell random apart from an alternating pair, so take
  // enough that any small pool or counter collides or shows a pattern.
  const issuances = [await service.issue('tenant-a', 'device', 'device-77', csrPem)];
  while (issuances.length < 8) {
    issuances.push(await service.issue('tenant-a', 'device', 'device-77', csrPem));
  }
  const [first, second] = issuances;

  assert.notEqual(first.serial, second.serial);
  assert.notEqual(first.fingerprint, second.fingerprint);
  assert.equal(first.csrFingerprint, second.csrFingerprint);
  assert.equal(first.publicKeyFingerprint, second.publicKeyFingerprint);

  assert.equal(new Set(issuances.map((issued) => issued.serial)).size, issuances.length);
  assert.equal(new Set(issuances.map((issued) => issued.fingerprint)).size, issuances.length);
  for (const issued of issuances) {
    // Same 16-byte floor as the issuance test: a short serial means a small
    // number, and a small number means a guessable one.
    assert.ok(
      issued.serial.length >= 31 && issued.serial.length <= 32,
      `serial ${issued.serial} is ${issued.serial.length} hex characters, expected 31 or 32`,
    );
    assert.equal(issued.certificateChainPem.length, 1);
  }
});

test('a CSR without a common name is accepted and named after the subject', async () => {
  const { service } = await serviceWithConfiguredDeviceCa();

  const issued = await service.issue(
    'tenant-a',
    'device',
    'device-77',
    buildCsrPem(subjectKeys(), null),
  );

  const cert = forge.pki.certificateFromPem(issued.certificatePem);
  assert.equal(cert.subject.getField('CN').value, 'device-77');
});

test('the kind chooses the signing CA: device and service-client are not interchangeable', async () => {
  // Both authorities are configured at the same time and they are different
  // keys, so nothing but the kind passed to issue() can decide which one signs.
  // The SAN string and the authority lookup are built independently inside the
  // service, so a correct SAN proves nothing about who signed: the signature has
  // to be checked against the CA that should have signed, and against the one
  // that should not.
  const deviceCa = await generatedDeviceCa();
  const serviceClientCa = await generatedServiceClientCa();
  process.env.DEVICE_CA_CERT_PEM = deviceCa.bundle.caCertificatePem;
  process.env.DEVICE_CA_KEY_PEM = deviceCa.put.keyPem;
  process.env.SERVICE_CLIENT_CA_CERT_PEM = serviceClientCa.bundle.caCertificatePem;
  process.env.SERVICE_CLIENT_CA_KEY_PEM = serviceClientCa.put.keyPem;
  const service = new CertificateAuthorityService(fakeStore().store);
  const deviceCaCert = forge.pki.certificateFromPem(deviceCa.bundle.caCertificatePem);
  const serviceClientCaCert = forge.pki.certificateFromPem(serviceClientCa.bundle.caCertificatePem);

  const serviceClientIssued = await service.issue(
    'tenant-a',
    'service_client',
    'processor-a',
    buildCsrPem(subjectKeys(), 'processor-a'),
  );
  const serviceClientCert = forge.pki.certificateFromPem(serviceClientIssued.certificatePem);

  assert.equal(verifiesAgainst(serviceClientCaCert, serviceClientCert), true);
  assert.equal(verifiesAgainst(deviceCaCert, serviceClientCert), false);
  assert.equal(
    serviceClientCert.issuer.getField('CN').value,
    'Veyviz Service Client CA (tenant-a)',
  );
  assert.equal(serviceClientIssued.issuer, 'Veyviz Service Client CA (tenant-a)');
  assert.deepEqual(serviceClientIssued.certificateChainPem, [
    serviceClientCa.bundle.caCertificatePem,
  ]);
  const serviceClientSan = extensionOf<{ altNames: Array<{ value: string }> }>(
    serviceClientCert,
    'subjectAltName',
  );
  assert.equal(
    serviceClientSan.altNames[0].value,
    'urn:veyviz:service-client:tenant-a:processor-a',
  );

  // And the other direction, so neither CA can quietly sign for both kinds.
  const deviceIssued = await service.issue(
    'tenant-a',
    'device',
    'device-77',
    buildCsrPem(subjectKeys(), 'device-77'),
  );
  const deviceCert = forge.pki.certificateFromPem(deviceIssued.certificatePem);

  assert.equal(verifiesAgainst(deviceCaCert, deviceCert), true);
  assert.equal(verifiesAgainst(serviceClientCaCert, deviceCert), false);
  assert.equal(deviceCert.issuer.getField('CN').value, 'Veyviz Device CA (tenant-a)');
  assert.equal(deviceIssued.issuer, 'Veyviz Device CA (tenant-a)');
  assert.deepEqual(deviceIssued.certificateChainPem, [deviceCa.bundle.caCertificatePem]);
  const deviceSan = extensionOf<{ altNames: Array<{ value: string }> }>(
    deviceCert,
    'subjectAltName',
  );
  assert.equal(deviceSan.altNames[0].value, 'urn:veyviz:device:tenant-a:device-77');
});

test('validity days come from the environment and are clamped', async () => {
  const { service, ca } = await serviceWithConfiguredDeviceCa();
  const csrPem = buildCsrPem(subjectKeys(), 'device-77');
  const lifetimeDays = async () =>
    signedLifetimeDays(await service.issue('tenant-a', 'device', 'device-77', csrPem));

  process.env.DEVICE_CERT_VALIDITY_DAYS = '30';
  assert.equal(await lifetimeDays(), 30);

  // The 3650-day ceiling and the issuer's own expiry both apply, and here the
  // issuer is the tighter of the two: this CA was minted moments ago for 3650
  // days, so a leaf asking for more stops exactly at the CA's notAfter rather
  // than a few seconds past it.
  process.env.DEVICE_CERT_VALIDITY_DAYS = '99999';
  const ceiling = await service.issue('tenant-a', 'device', 'device-77', csrPem);
  const caNotAfter = forge.pki.certificateFromPem(ca.bundle.caCertificatePem).validity.notAfter;
  assert.equal(
    forge.pki.certificateFromPem(ceiling.certificatePem).validity.notAfter.getTime(),
    caNotAfter.getTime(),
  );
  assert.equal(Date.parse(ceiling.validTo), caNotAfter.getTime());
  assert.ok(signedLifetimeDays(ceiling) <= 3650);

  process.env.DEVICE_CERT_VALIDITY_DAYS = '0';
  assert.equal(await lifetimeDays(), 1);

  process.env.DEVICE_CERT_VALIDITY_DAYS = 'not-a-number';
  assert.equal(await lifetimeDays(), 365);

  delete process.env.DEVICE_CERT_VALIDITY_DAYS;
  assert.equal(await lifetimeDays(), 365);
});

test('service-client validity days come from their own environment variable', async () => {
  const ca = await generatedServiceClientCa();
  process.env.SERVICE_CLIENT_CA_CERT_PEM = ca.bundle.caCertificatePem;
  process.env.SERVICE_CLIENT_CA_KEY_PEM = ca.put.keyPem;
  const service = new CertificateAuthorityService(fakeStore().store);
  const csrPem = buildCsrPem(subjectKeys(), 'processor-a');
  const lifetimeDays = async () =>
    signedLifetimeDays(await service.issue('tenant-a', 'service_client', 'processor-a', csrPem));

  // The device knob is set to something else throughout, so a service-client
  // certificate picking it up would be visible here.
  process.env.DEVICE_CERT_VALIDITY_DAYS = '30';

  process.env.SERVICE_CLIENT_CERT_VALIDITY_DAYS = '90';
  assert.equal(await lifetimeDays(), 90);

  process.env.SERVICE_CLIENT_CERT_VALIDITY_DAYS = '99999';
  const ceiling = await service.issue('tenant-a', 'service_client', 'processor-a', csrPem);
  const caNotAfter = forge.pki.certificateFromPem(ca.bundle.caCertificatePem).validity.notAfter;
  assert.equal(Date.parse(ceiling.validTo), caNotAfter.getTime());
  assert.ok(signedLifetimeDays(ceiling) <= 3650);

  process.env.SERVICE_CLIENT_CERT_VALIDITY_DAYS = '0';
  assert.equal(await lifetimeDays(), 1);

  process.env.SERVICE_CLIENT_CERT_VALIDITY_DAYS = 'not-a-number';
  assert.equal(await lifetimeDays(), 365);

  delete process.env.SERVICE_CLIENT_CERT_VALIDITY_DAYS;
  assert.equal(await lifetimeDays(), 365);
});

test('a certificate never outlives the CA that signed it', async () => {
  // A CA with a week left, and the default 365-day device validity. Without the
  // bound the service hands the device a certificate good for a year, the device
  // stops rotating because its own copy still looks valid, and in seven days
  // every peer rejects it — with nothing having failed at issuance to explain it.
  const caNotAfter = new Date(Date.now() + 7 * 86_400_000);
  process.env.DEVICE_CA_CERT_PEM = buildCaCertPem(subjectKeys(), { notAfter: caNotAfter });
  process.env.DEVICE_CA_KEY_PEM = forge.pki.privateKeyToPem(subjectKeys().privateKey);
  const service = caService();

  const issued = await service.issue(
    'tenant-a',
    'device',
    'device-77',
    buildCsrPem(subjectKeys(), 'device-77'),
  );

  // Second-precision, because that is what X.509 stores.
  const bound = Math.floor(caNotAfter.getTime() / 1000) * 1000;
  const cert = forge.pki.certificateFromPem(issued.certificatePem);
  assert.equal(cert.validity.notAfter.getTime(), bound);
  assert.equal(Date.parse(issued.validTo), bound);
  // And the response is not quietly promising a year the signature does not back.
  assert.ok(
    signedLifetimeDays(issued) < 8,
    `leaf lived ${signedLifetimeDays(issued)} days off a CA with 7 left`,
  );
});

test('each certificate carries the key from its own CSR, not the previous one', async () => {
  // Two genuinely different subject keypairs. A service that reused the first
  // CSR's public key — a cached parse, a misplaced field — would still produce a
  // certificate that verifies against the CA and names the right subject, and the
  // second device would hold a certificate it cannot use the private half of.
  // Only distinct key material makes that visible.
  const { service } = await serviceWithConfiguredDeviceCa();

  const first = await service.issue(
    'tenant-a',
    'device',
    'device-77',
    buildCsrPem(subjectKeys(), 'device-77'),
  );
  const second = await service.issue(
    'tenant-a',
    'device',
    'device-88',
    buildCsrPem(secondSubjectKeys(), 'device-88'),
  );

  const firstModulus = subjectKeys().publicKey.n.toString(16);
  const secondModulus = secondSubjectKeys().publicKey.n.toString(16);
  assert.notEqual(firstModulus, secondModulus, 'the two test keypairs must differ');

  assert.equal(
    (
      forge.pki.certificateFromPem(first.certificatePem).publicKey as forge.pki.rsa.PublicKey
    ).n.toString(16),
    firstModulus,
  );
  assert.equal(
    (
      forge.pki.certificateFromPem(second.certificatePem).publicKey as forge.pki.rsa.PublicKey
    ).n.toString(16),
    secondModulus,
  );
  // The reported fingerprint has to follow the certificate, not the other CSR.
  assert.notEqual(first.publicKeyFingerprint, second.publicKeyFingerprint);
  assert.equal(
    second.publicKeyFingerprint,
    sha256Hex(
      Buffer.from(
        forge.asn1.toDer(forge.pki.publicKeyToAsn1(secondSubjectKeys().publicKey)).getBytes(),
        'binary',
      ),
    ),
  );
});

test('a CSR that is not a certificate request PEM is rejected', async () => {
  const { service } = await serviceWithConfiguredDeviceCa();

  await assert.rejects(
    service.issue('tenant-a', 'device', 'device-77', 'certainly not a CSR'),
    isBadRequest(/BEGIN CERTIFICATE REQUEST/),
  );
});

test('a CSR whose common name is not the subject is rejected', async () => {
  const { service } = await serviceWithConfiguredDeviceCa();

  await assert.rejects(
    service.issue(
      'tenant-a',
      'device',
      'device-77',
      buildCsrPem(subjectKeys(), 'someone-elses-device'),
    ),
    isBadRequest(/CSR commonName \(someone-elses-device\) must match deviceId \(device-77\)/),
  );
});

test('a CSR signed by a key other than the one it carries is never issued', async () => {
  const { service, ca } = await serviceWithConfiguredDeviceCa();
  const foreignKey = forge.pki.privateKeyFromPem(ca.put.keyPem) as forge.pki.rsa.PrivateKey;

  // The proof-of-possession check is what stops one holder asking for a
  // certificate over someone else's public key. node-forge throws out of
  // verify() on a mismatched RSA signature rather than returning false, so this
  // lands on the generic parse failure rather than the explicit
  // 'CSR signature verification failed' message — the request is refused either
  // way, and the message is asserted here so a change of behaviour is visible.
  await assert.rejects(
    service.issue(
      'tenant-a',
      'device',
      'device-77',
      buildCsrPem(subjectKeys(), 'device-77', foreignKey),
    ),
    isBadRequest(/^Invalid CSR format$/),
  );
});

test('a CSR with the right envelope but unparseable contents is rejected', async () => {
  const { service } = await serviceWithConfiguredDeviceCa();
  const junk = [
    '-----BEGIN CERTIFICATE REQUEST-----',
    Buffer.from('not really der').toString('base64'),
    '-----END CERTIFICATE REQUEST-----',
  ].join('\n');

  await assert.rejects(
    service.issue('tenant-a', 'device', 'device-77', junk),
    isBadRequest(/Invalid CSR format/),
  );
});

test('a CSR weaker than RSA 2048 is rejected', async () => {
  const { service } = await serviceWithConfiguredDeviceCa();
  const weakKeys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 });

  await assert.rejects(
    service.issue('tenant-a', 'device', 'device-77', buildCsrPem(weakKeys, 'device-77')),
    isBadRequest(/at least RSA 2048/),
  );
});

test('node-forge loads on first certificate work only: not at import, not in the constructor', () => {
  const req = createRequire(__filename);
  const servicePath = req.resolve('./certificate-authority.service');
  delete req.cache[servicePath];

  const moduleInternals = Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown;
  };
  const realLoad = moduleInternals._load;
  let loads = 0;
  // _load runs even on a require-cache hit, so this counts require() calls
  // rather than module initialisations — a top-level import of node-forge in
  // the service would still be caught here.
  moduleInternals._load = function patched(this: unknown, request: string, ...rest: unknown[]) {
    if (request === 'node-forge') loads += 1;
    return (realLoad as unknown as (...args: unknown[]) => unknown).call(this, request, ...rest);
  } as unknown as typeof realLoad;

  try {
    const fresh = req(servicePath) as {
      CertificateAuthorityService: typeof CertificateAuthorityService;
    };
    assert.equal(loads, 0, 'node-forge was loaded when the service module was imported');

    const first = new fresh.CertificateAuthorityService(fakeStore().store) as unknown as {
      forge: typeof forge;
    };
    assert.equal(loads, 0, 'node-forge was loaded by the constructor');

    const loaded = first.forge;
    assert.equal(loads, 1);
    // Memoised: a second read does not go back to require.
    assert.equal(first.forge, loaded);
    assert.equal(loads, 1);

    // A second instance resolves to the very same module object, not a rebuild.
    const second = new fresh.CertificateAuthorityService(fakeStore().store) as unknown as {
      forge: typeof forge;
    };
    assert.equal(second.forge, loaded);

    // And it is the real library, not something stubbed into meaninglessness.
    assert.equal(loaded.pki.certificateFromPem, forge.pki.certificateFromPem);
  } finally {
    moduleInternals._load = realLoad;
  }
});

test('a certificate and a private key from different CAs are refused, not used', async () => {
  // The mis-mounted secret: both halves are real, both parse, and neither one is
  // corrupt. Before this check the service signed the whole fleet with a key that
  // does not belong to the certificate it advertises, and the first symptom was
  // devices failing mTLS in the field.
  const deviceCa = await generatedDeviceCa();
  const serviceClientCa = await generatedServiceClientCa();

  process.env.DEVICE_CA_CERT_PEM = deviceCa.bundle.caCertificatePem;
  process.env.DEVICE_CA_KEY_PEM = serviceClientCa.put.keyPem;
  const configured = caService();
  await assert.rejects(
    configured.bundle('tenant-a', 'device'),
    isCaUnavailable(
      /certificate authority private key from DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM does not match its certificate: the certificate and the key are from different CAs/,
    ),
  );
  // And nothing is issued off it either.
  await assert.rejects(
    configured.issue('tenant-a', 'device', 'device-77', buildCsrPem(subjectKeys(), 'device-77')),
    isCaUnavailable(/does not match its certificate/),
  );
  delete process.env.DEVICE_CA_CERT_PEM;
  delete process.env.DEVICE_CA_KEY_PEM;

  // The same mismatch arriving from the store, where a half-restored backup or a
  // hand-patched row would put it.
  const { store } = fakeStore({
    cert_pem: deviceCa.bundle.caCertificatePem,
    key_pem: serviceClientCa.put.keyPem,
    issuer_common_name: 'ignored-by-the-parser',
  });
  await assert.rejects(
    caService(store).bundle('tenant-a', 'device'),
    isCaUnavailable(
      /certificate authority private key from the stored device certificate authority for tenant tenant-a does not match its certificate/,
    ),
  );
});

test('a key with the right modulus that cannot sign for its certificate is refused', async () => {
  // The narrower version of the mis-mounted secret, and the one a modulus
  // comparison cannot see: the same CA key with its CRT parameters damaged — a
  // truncated restore, a hand-patched PEM. It parses. It reports the same modulus
  // and the same public exponent as the certificate. It still produces
  // signatures. They just do not verify, so every certificate signed with it is
  // refused by every peer, and nothing says so until the fleet stops connecting.
  const ca = await generatedDeviceCa();
  const good = forge.pki.privateKeyFromPem(ca.put.keyPem) as forge.pki.rsa.PrivateKey;
  const damaged = forge.pki.setRsaPrivateKey(
    good.n,
    good.e,
    good.d,
    good.p,
    good.q,
    // dP and dQ swapped: still a well-formed key structure, still the same
    // modulus, and CRT signing with it produces garbage.
    good.dQ,
    good.dP,
    good.qInv,
  );
  const damagedPem = forge.pki.privateKeyToPem(damaged);

  // The premise of the test, stated rather than assumed: this really is the same
  // key by every number the old check compared.
  const parsedDamaged = forge.pki.privateKeyFromPem(damagedPem) as forge.pki.rsa.PrivateKey;
  const certPublicKey = forge.pki.certificateFromPem(ca.bundle.caCertificatePem)
    .publicKey as forge.pki.rsa.PublicKey;
  assert.equal(parsedDamaged.n.toString(16), certPublicKey.n.toString(16));
  assert.equal(parsedDamaged.e.toString(16), certPublicKey.e.toString(16));

  process.env.DEVICE_CA_CERT_PEM = ca.bundle.caCertificatePem;
  process.env.DEVICE_CA_KEY_PEM = damagedPem;
  const service = caService();

  await assert.rejects(
    service.bundle('tenant-a', 'device'),
    isCaUnavailable(
      /certificate authority private key from DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM cannot produce a signature its own certificate verifies/,
    ),
  );
  await assert.rejects(
    service.issue('tenant-a', 'device', 'device-77', buildCsrPem(subjectKeys(), 'device-77')),
    isCaUnavailable(/cannot produce a signature its own certificate verifies/),
  );
});

test('a CA whose validity has not started yet is refused', async () => {
  // Clock skew on the minting host, or a pre-staged rotation mounted a day early.
  // Peers reject it for exactly as long as it is future-dated, so anything signed
  // with it now is dead on arrival — the same argument as the expiry check, in
  // the other direction.
  const notYet = new Date(Date.now() + 86_400_000);
  const cert = forge.pki.createCertificate();
  cert.publicKey = subjectKeys().publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = notYet;
  cert.validity.notAfter = new Date(Date.now() + 30 * 86_400_000);
  const subject = [{ name: 'commonName', value: 'Not Yet CA' }];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([{ name: 'basicConstraints', cA: true }]);
  cert.sign(subjectKeys().privateKey, forge.md.sha256.create());

  process.env.DEVICE_CA_CERT_PEM = forge.pki.certificateToPem(cert);
  process.env.DEVICE_CA_KEY_PEM = forge.pki.privateKeyToPem(subjectKeys().privateKey);

  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(
      new RegExp(
        `certificate authority certificate from DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM is not valid until ${new Date(
          Math.floor(notYet.getTime() / 1000) * 1000,
        ).toISOString()} and cannot sign yet`,
      ),
    ),
  );
});

test('a matched pair that is not a CA certificate is refused', async () => {
  // Certificate and key agree, so the pairing check passes; this is the next way
  // a wrong secret gets mounted — a leaf certificate where the CA belongs.
  process.env.DEVICE_CA_CERT_PEM = buildCaCertPem(subjectKeys(), { cA: false });
  process.env.DEVICE_CA_KEY_PEM = forge.pki.privateKeyToPem(subjectKeys().privateKey);

  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(
      /certificate authority certificate from DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM is not a CA certificate: basicConstraints cA is not true/,
    ),
  );
});

test('an expired CA is refused and the message says when it expired', async () => {
  const expiredAt = new Date(Date.now() - 86_400_000);
  process.env.DEVICE_CA_CERT_PEM = buildCaCertPem(subjectKeys(), { notAfter: expiredAt });
  process.env.DEVICE_CA_KEY_PEM = forge.pki.privateKeyToPem(subjectKeys().privateKey);

  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(
      // Second-precision, because X.509 validity is stored to the second.
      new RegExp(
        `certificate authority certificate from DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM expired on ${new Date(
          Math.floor(expiredAt.getTime() / 1000) * 1000,
        ).toISOString()} and must be replaced`,
      ),
    ),
  );
});

test('a CA weaker than RSA 2048 is refused by the same rule that guards CSRs', async () => {
  const weakKeys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 });
  process.env.DEVICE_CA_CERT_PEM = buildCaCertPem(weakKeys);
  process.env.DEVICE_CA_KEY_PEM = forge.pki.privateKeyToPem(weakKeys.privateKey);

  await assert.rejects(
    caService().bundle('tenant-a', 'device'),
    isCaUnavailable(
      /certificate authority key from DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM must be at least RSA 2048/,
    ),
  );
});

test('a usable CA with no common name still issues, under a fallback issuer name', async () => {
  // The fallback exists for CAs minted outside this service, which are not
  // required to carry a CN. It must stay a fallback, not a refusal.
  process.env.DEVICE_CA_CERT_PEM = buildCaCertPem(subjectKeys(), { commonName: null });
  process.env.DEVICE_CA_KEY_PEM = forge.pki.privateKeyToPem(subjectKeys().privateKey);
  const service = new CertificateAuthorityService(fakeStore().store);

  const bundle = await service.bundle('tenant-a', 'device');
  assert.equal(bundle.issuer, 'Veyviz Identity CA');

  const issued = await service.issue(
    'tenant-a',
    'device',
    'device-77',
    buildCsrPem(subjectKeys(), 'device-77'),
  );
  assert.equal(issued.issuer, 'Veyviz Identity CA');
  const caCert = forge.pki.certificateFromPem(bundle.caCertificatePem);
  assert.equal(verifiesAgainst(caCert, forge.pki.certificateFromPem(issued.certificatePem)), true);
});

test('a service-client CSR names the wrong subject and is told which id it must match', async () => {
  // The device wording is asserted elsewhere; this is the other half of the same
  // branch, so a message that always said "deviceId" would be visible.
  const ca = await generatedServiceClientCa();
  process.env.SERVICE_CLIENT_CA_CERT_PEM = ca.bundle.caCertificatePem;
  process.env.SERVICE_CLIENT_CA_KEY_PEM = ca.put.keyPem;

  await assert.rejects(
    new CertificateAuthorityService(fakeStore().store).issue(
      'tenant-a',
      'service_client',
      'processor-a',
      buildCsrPem(subjectKeys(), 'processor-b'),
    ),
    isBadRequest(/CSR commonName \(processor-b\) must match clientId \(processor-a\)/),
  );
});

test('a CSR that arrives with a BOM and escaped newlines is normalised, not rejected', async () => {
  // How a CSR looks after a round trip through JSON and a shell: the newlines are
  // two characters each, and some clients prepend a byte order mark.
  const { service } = await serviceWithConfiguredDeviceCa();
  const csrPem = buildCsrPem(subjectKeys(), 'device-77');
  const overTheWire = `\uFEFF${csrPem.replace(/\r?\n/g, '\\n')}`;

  const issued = await service.issue('tenant-a', 'device', 'device-77', overTheWire);

  const cert = forge.pki.certificateFromPem(issued.certificatePem);
  assert.equal(cert.subject.getField('CN').value, 'device-77');
  // Fingerprinted over the normalised text: BOM gone, every escape turned back
  // into one newline, so the escaped form and the plain form of the same CSR are
  // recorded under the same fingerprint.
  const normalised = `${csrPem.replace(/\r\n/g, '\n').trim()}\n`;
  assert.equal(issued.csrFingerprint, sha256Hex(Buffer.from(normalised, 'utf8')));
  const plain = await service.issue('tenant-a', 'device', 'device-77', normalised);
  assert.equal(plain.csrFingerprint, issued.csrFingerprint);
});


test('existing public CA read neither creates an authority nor exposes its key', async () => {
  const {store, calls}=fakeStore();
  const service=new CertificateAuthorityService(store);
  await assert.rejects(service.existingPublicBundle('tenant-a','service_client'), /certificate_authority_unavailable/);
  assert.equal(calls.put.length,0);
  const issued=await service.bundle('tenant-a','service_client');
  assert.equal(calls.put.length,1);
  const publicOnly=await service.existingPublicBundle('tenant-a','service_client');
  assert.equal(calls.put.length,1);
  assert.equal(publicOnly.tenantId,'tenant-a');
  assert.equal(publicOnly.caCertificateFingerprint,issued.caCertificateFingerprint);
  assert.equal(publicOnly.revision,issued.caCertificateFingerprint);
  assert.deepEqual(Object.keys(publicOnly).sort(),['caCertificateFingerprint','caCertificatePem','issuer','purpose','revision','tenantId','version'].sort());
});
