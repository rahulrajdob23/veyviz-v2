import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const modulePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)),
  '../modules/veyviz-secure-session/android/src/main/java/ai/veyviz/securesession/VeyvizSecureSessionModule.kt');
const source = fs.readFileSync(modulePath, 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

test('the existing bridge API stays compatible and encrypted writes never invoke biometric UI', () => {
  for (const method of ['read', 'write', 'cancel', 'delete', 'hasSession', 'canUseBiometrics']) {
    assert.match(source, new RegExp(`@ReactMethod fun ${method}\\(`));
  }
  const write = section('@ReactMethod fun write', '@ReactMethod fun read');
  assert.doesNotMatch(write, /BiometricPrompt|prompt\(|currentActivity|runOnUiQueueThread/);
  assert.match(write, /rsaKey\(true, screenLock\)/);
  assert.match(write, /seal\(key, value, protectedKey\.second, if \(screenLock\) 3 else 2\)/);
  assert.match(write, /putString\(key, sealed\)\.commit\(\)/);
  assert.match(write, /if \(committed\).*putBoolean\("hardwareVerified", true\)/);
  assert.doesNotMatch(source, /prefs\.edit\(\)\.putString\([^\n]*(?:\bvalue\b|\bplaintext\b|\bdek\b)|\.apply\(\)/);
});

test('public wrapping has a verified hardware private key and explicit Android OAEP parameters', () => {
  const rsa = section('private fun rsaKey', 'private fun legacyKey');
  assert.match(rsa, /KeyProperties\.PURPOSE_DECRYPT/);
  assert.match(rsa, /setKeySize\(2048\)/);
  assert.match(rsa, /setUserAuthenticationParameters\(\s*0, if \(screenLock\) KeyProperties\.AUTH_DEVICE_CREDENTIAL else KeyProperties\.AUTH_BIOMETRIC_STRONG/);
  assert.match(rsa, /KeyFactory\.getInstance\("RSA", "AndroidKeyStore"\)\.getKeySpec\(entry\.privateKey, KeyInfo::class\.java\)/);
  assert.match(rsa, /verifyHardware\(info, screenLock\)/);
  assert.match(rsa, /X509EncodedKeySpec\(entry\.certificate\.publicKey\.encoded\)/);
  const hardware = section('private fun verifyHardware', 'private fun rsaKey');
  for (const required of ['SECURITY_LEVEL_TRUSTED_ENVIRONMENT', 'SECURITY_LEVEL_STRONGBOX',
    'isUserAuthenticationRequired', 'isUserAuthenticationRequirementEnforcedBySecureHardware',
    'userAuthenticationValidityDurationSeconds', 'AUTH_BIOMETRIC_STRONG', 'AUTH_DEVICE_CREDENTIAL', 'isInvalidatedByBiometricEnrollment']) {
    assert.ok(hardware.includes(required), `missing hardware gate: ${required}`);
  }
  assert.match(source, /OAEPParameterSpec\("SHA-256", "MGF1", MGF1ParameterSpec\.SHA1, PSource\.PSpecified\.DEFAULT\)/);
  assert.match(source, /init\(Cipher\.ENCRYPT_MODE, publicKey, oaep\)/);
  assert.match(source, /init\(Cipher\.DECRYPT_MODE, protectedKey\.first, oaep\)/);
});

test('v2 uses fresh AES256 and GCM nonce, bounded exact schema, and storage-key AAD', () => {
  assert.match(source, /ByteArray\(32\)\.also \{ random\.nextBytes\(it\) \}/);
  assert.match(source, /ByteArray\(12\)\.also \{ random\.nextBytes\(it\) \}/);
  assert.match(source, /maxValueBytes = 2048/);
  assert.match(source, /maxEnvelopeBytes = 8192/);
  assert.match(source, /setOf\("v", "alg", "iv", "ciphertext", "wrappedKey"\)/);
  assert.match(source, /decode\(json, "wrappedKey", 256, 256\)/);
  assert.match(source, /Base64\.encodeToString\(bytes, Base64\.NO_WRAP\) == encoded/);
  assert.match(source, /"veyviz\.secure-session\|v" \+ version \+ "\|" \+ algorithm \+ "\|" \+ storageKey/);
  assert.match(source, /updateAAD\(aad\(storageKey, version\)\)/);
  assert.match(source, /updateAAD\(aad\(operation\.key, envelope\.version\)\)/);
  assert.match(source, /dek\.fill\(0\); plaintext\.fill\(0\)/);
  assert.match(source, /dek\?\.fill\(0\); plaintext\?\.fill\(0\)/);
});

test('cancel/delete share generation and the same lock as commit and authenticated release', () => {
  assert.match(source, /Executors\.newSingleThreadExecutor\(\)/);
  assert.match(source, /active === operation && generation == operation\.generation/);
  const cancel = section('@ReactMethod fun cancel', '@ReactMethod fun delete');
  const remove = section('@ReactMethod fun delete', 'override fun invalidate');
  for (const action of [cancel, remove]) {
    assert.match(action, /synchronized\(stateLock\)/);
    assert.match(action, /generation\+\+/);
    assert.match(action, /active = null/);
  }
  const write = section('@ReactMethod fun write', '@ReactMethod fun read');
  assert.match(write, /synchronized\(stateLock\) \{\s*if \(current\(operation\)\) \{/);
  assert.match(write, /active = null\s*operation\.promise\.resolve/);
  assert.match(source, /prefs\.getString\(operation\.key, null\) != stored/);
  assert.match(source, /closed = true; generation\+\+/);
});

test('private recovery requires the returned authenticated cipher and validated plaintext', () => {
  const recovery = section('override fun onAuthenticationSucceeded', 'operation.prompt = prompt');
  assert.match(recovery, /auth\.cryptoObject\?\.cipher \?: throw SecurityException/);
  assert.match(recovery, /authenticated !== cipher/);
  assert.match(recovery, /authenticated\.doFinal\(envelope\.wrappedKey!!\)/);
  assert.match(recovery, /require\(unwrapped\.size == 32\)/);
  assert.match(recovery, /refreshOnly\(value\)/);
  assert.match(recovery, /if \(current\(operation\)\)/);
  assert.match(source, /BiometricPrompt\.CryptoObject\(cipher\)/);
  assert.match(source, /setAllowedAuthenticators\(BiometricManager\.Authenticators\.BIOMETRIC_STRONG\)/);
  assert.match(source, /setAllowedAuthenticators\(BiometricManager\.Authenticators\.DEVICE_CREDENTIAL\)/);
  assert.match(recovery, /auth\.authenticationType != BiometricPrompt\.AUTHENTICATION_RESULT_TYPE_DEVICE_CREDENTIAL/);
});

test('legacy AES remains protected and normalizes extras without automatic enrollment erasure', () => {
  assert.match(source, /legacyAlias = "veyviz\.session\.hardware\.biometric\.v1"/);
  assert.match(source, /getSharedPreferences\("veyviz\.hardware\.session\.v1", 0\)/);
  assert.match(source, /fields\(json\) == setOf\("iv", "ciphertext"\)/);
  assert.match(source, /envelope\.version == 1\) legacyRefresh\(decodedValue\)/);
  const normalize = section('private fun legacyRefresh', 'private fun decode');
  assert.match(normalize, /for \(name in refreshFields\) minimized\.put\(name, payload\.get\(name\)\)/);
  assert.match(normalize, /refreshOnly\(it\)/);
  assert.doesNotMatch(source, /deleteEntry\(legacyAlias\)/);
  assert.match(source, /committed && prefs\.all\.isEmpty\(\)\) \{[^}]*deleteEntry\(rsaAlias\)[^}]*deleteEntry\(screenLockAlias\)/);
  assert.doesNotMatch(section('private fun enqueue', 'private fun supported'), /remove\(|deleteEntry/);
});

test('the defined GCM storage-key binding rejects relocation and corruption', () => {
  // This checks the documented envelope cryptography; Android hardware remains a separate native gate.
  const algorithm = 'RSA-OAEP-SHA256-MGF1SHA1+A256GCM';
  const aad = (key, version = 2) => Buffer.from(`veyviz.secure-session|v${version}|${algorithm}|${key}`);
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad('veyviz.mobile.v2.biometric-session'));
  const ciphertext = Buffer.concat([cipher.update('refresh-context', 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const recover = (storageKey, bytes, version = 2) => {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad(storageKey, version));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(bytes), decipher.final()]).toString('utf8');
  };
  assert.equal(recover('veyviz.mobile.v2.biometric-session', ciphertext), 'refresh-context');
  assert.throws(() => recover('other-session-key', ciphertext));
  assert.throws(() => recover('veyviz.mobile.v2.biometric-session', ciphertext, 3));
  const altered = Buffer.from(ciphertext);
  altered[0] ^= 1;
  assert.throws(() => recover('veyviz.mobile.v2.biometric-session', altered));
  key.fill(0);
});
