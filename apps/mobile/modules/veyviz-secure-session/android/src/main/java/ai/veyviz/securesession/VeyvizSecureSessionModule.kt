package ai.veyviz.securesession

import android.app.Activity
import android.content.res.Configuration
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.view.autofill.AutofillManager
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.credentials.CreateCredentialResponse
import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPasswordOption
import androidx.credentials.PasswordCredential
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialException
import androidx.fragment.app.FragmentActivity
import com.facebook.react.bridge.*
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.RSAKeyGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

class VeyvizSecureSessionModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val legacyAlias = "veyviz.session.hardware.biometric.v1"
  private val rsaAlias = "veyviz.session.hardware.biometric.v2"
  private val screenLockAlias = "veyviz.session.hardware.screen-lock.v3"
  private val prefs = context.getSharedPreferences("veyviz.hardware.session.v1", 0)
  private val stateLock = Any()
  private val crypto = Executors.newSingleThreadExecutor()
  private val random = SecureRandom()
  private var generation = 0L
  private var closed = false
  @Volatile private var promptLanguage = "en"
  private data class Operation(val id: String, val key: String, val promise: Promise, val generation: Long, var prompt: BiometricPrompt? = null)
  private data class Envelope(val version: Int, val iv: ByteArray, val ciphertext: ByteArray, val wrappedKey: ByteArray? = null)
  private var active: Operation? = null
  private val algorithm = "RSA-OAEP-SHA256-MGF1SHA1+A256GCM"
  private val maxValueBytes = 2048
  private val maxEnvelopeBytes = 8192
  private val refreshFields = setOf("refreshToken", "expiresAt", "sessionId", "deviceId", "tenantId", "principalId")
  // Android Keystore's OAEP MGF1 default is SHA-1; make both directions explicit.
  private val oaep = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)
  override fun getName() = "VeyvizSecureSession"

  @ReactMethod
  fun commitPasswordAutofill(promise: Promise) {
    val activity = context.currentActivity
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity == null) {
      promise.resolve(null)
      return
    }
    activity.runOnUiThread {
      runCatching { activity.getSystemService(AutofillManager::class.java)?.commit() }
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun offerPasswordSave(id: String, password: String, promise: Promise) {
    val activity = context.currentActivity ?: return promise.resolve(false)
    runPasswordProvider(activity, promise, false) { cancellation, finish ->
      CredentialManager.create(activity).createCredentialAsync(
        activity, CreatePasswordRequest(id, password), cancellation, ContextCompat.getMainExecutor(activity),
        object : CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException> {
          override fun onResult(result: CreateCredentialResponse) { finish(true) }
          override fun onError(e: CreateCredentialException) { finish(false) }
        }
      )
    }
  }

  @ReactMethod
  fun selectSavedPassword(id: String, promise: Promise) {
    val activity = context.currentActivity ?: return promise.resolve(null)
    runPasswordProvider(activity, promise, null) { cancellation, finish ->
      val request = GetCredentialRequest(
        listOf(GetPasswordOption(allowedUserIds = setOf(id), isAutoSelectAllowed = false)),
        preferImmediatelyAvailableCredentials = true
      )
      CredentialManager.create(activity).getCredentialAsync(
        activity, request, cancellation, ContextCompat.getMainExecutor(activity),
        object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
          override fun onResult(result: GetCredentialResponse) {
            val credential = result.credential as? PasswordCredential
            finish(credential?.takeIf { it.id == id }?.password)
          }
          override fun onError(e: GetCredentialException) { finish(null) }
        }
      )
    }
  }

  private fun runPasswordProvider(
    activity: Activity,
    promise: Promise,
    fallback: Any?,
    start: (CancellationSignal, (Any?) -> Unit) -> Unit
  ) {
    activity.runOnUiThread {
      val handler = Handler(Looper.getMainLooper())
      val cancellation = CancellationSignal()
      val deadline = SystemClock.uptimeMillis() + 30_000
      var completed = false
      lateinit var watchdog: Runnable
      fun finish(value: Any?) {
        if (completed) return
        completed = true
        handler.removeCallbacks(watchdog)
        promise.resolve(value)
      }
      watchdog = object : Runnable {
        override fun run() {
          // Give the user time to respond while the system picker owns focus.
          if (!activity.hasWindowFocus() && SystemClock.uptimeMillis() < deadline) {
            handler.postDelayed(this, 500)
            return
          }
          finish(fallback)
          runCatching { cancellation.cancel() }
        }
      }
      handler.postDelayed(watchdog, 5_000)
      try { start(cancellation, ::finish) }
      catch (_: Exception) { finish(fallback) }
    }
  }

  private fun result(status: String, reason: String? = null, value: String? = null): WritableMap = Arguments.createMap().apply {
    putString("status", status)
    if (reason != null) putString("reason", reason)
    if (value != null) putString("value", value)
  }

  private fun validKey(key: String): Boolean = key.matches(Regex("[A-Za-z0-9._:-]{1,256}"))
  private fun current(operation: Operation): Boolean = !closed && active === operation && generation == operation.generation
  private fun finish(operation: Operation, outcome: WritableMap) {
    synchronized(stateLock) {
      if (!current(operation)) return
      active = null
      operation.promise.resolve(outcome)
    }
  }

  private fun begin(id: String, key: String, promise: Promise): Operation? = synchronized(stateLock) {
    if (!id.matches(Regex("[A-Za-z0-9._:-]{1,128}")) || !validKey(key)) {
      promise.resolve(result("storage-failure")); null
    } else if (closed) {
      promise.resolve(result("retry", "unavailable")); null
    } else if (active != null) {
      promise.resolve(result("retry", "busy")); null
    } else Operation(id, key, promise, generation).also { active = it }
  }

  private fun enqueue(operation: Operation, action: () -> Unit) {
    try {
      crypto.execute {
        if (!synchronized(stateLock) { current(operation) }) return@execute
        try { action() }
        catch (_: KeyPermanentlyInvalidatedException) { finish(operation, result("unreadable")) }
        catch (_: SecurityException) { finish(operation, result("retry", "hardware-unavailable")) }
        catch (_: Exception) { finish(operation, result("storage-failure")) }
      }
    } catch (_: RejectedExecutionException) { finish(operation, result("retry", "unavailable")) }
  }

  private fun supported(): Boolean = Build.VERSION.SDK_INT >= 23 && BiometricManager.from(context)
    .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

  private fun screenLockSupported(): Boolean = Build.VERSION.SDK_INT >= 30 && BiometricManager.from(context)
    .canAuthenticate(BiometricManager.Authenticators.DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS

  @ReactMethod fun canUseBiometrics(promise: Promise) { promise.resolve(supported()) }
  @ReactMethod fun canUseScreenLock(promise: Promise) { promise.resolve(screenLockSupported()) }
  @ReactMethod fun usesScreenLock(key: String, promise: Promise) {
    val stored = if (validKey(key)) synchronized(stateLock) { prefs.getString(key, null) } else null
    promise.resolve(stored?.let { runCatching { envelope(it).version == 3 }.getOrDefault(false) } ?: false)
  }
  @ReactMethod fun configureLanguage(language: String, promise: Promise) {
    promptLanguage = if (language == "ar") "ar" else "en"
    promise.resolve(null)
  }
  @ReactMethod fun hasSession(key: String, promise: Promise) {
    if (!validKey(key)) promise.reject("INVALID_STORAGE_KEY", "Invalid protected session key.")
    else promise.resolve(synchronized(stateLock) { prefs.contains(key) })
  }

  private fun dismiss(operation: Operation?) {
    operation?.promise?.resolve(result("retry", "cancelled"))
    operation?.prompt?.let { prompt -> context.runOnUiQueueThread { prompt.cancelAuthentication() } }
  }

  @ReactMethod fun cancel(id: String, promise: Promise) {
    val operation = synchronized(stateLock) {
      active?.takeIf { it.id == id }?.also { generation++; active = null }
    }
    dismiss(operation)
    promise.resolve(null)
  }

  @ReactMethod fun delete(key: String, promise: Promise) {
    if (!validKey(key)) { promise.reject("INVALID_STORAGE_KEY", "Invalid protected session key."); return }
    var operation: Operation? = null
    val removed = try {
      synchronized(stateLock) {
        generation++
        operation = active
        active = null
        val committed = prefs.edit().remove(key).commit()
        // Explicit removal of the last enrollment permits a fresh key after biometric invalidation.
        if (committed && prefs.all.isEmpty()) {
          val store = store()
          store.deleteEntry(rsaAlias)
          store.deleteEntry(screenLockAlias)
        }
        committed
      }
    } catch (_: Exception) { false }
    dismiss(operation)
    if (removed) promise.resolve(null)
    else promise.reject("SECURE_DELETE_FAILED", "Protected session could not be removed.")
  }

  override fun invalidate() {
    val operation = synchronized(stateLock) { closed = true; generation++; active.also { active = null } }
    dismiss(operation)
    crypto.shutdownNow()
    super.invalidate()
  }

  private fun store(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun verifyHardware(info: KeyInfo, screenLock: Boolean = false) {
    val hardware = if (Build.VERSION.SDK_INT >= 31) {
      info.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT || info.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX
    } else info.isInsideSecureHardware
    if (!hardware || !info.isUserAuthenticationRequired || !info.isUserAuthenticationRequirementEnforcedBySecureHardware ||
      info.userAuthenticationValidityDurationSeconds !in listOf(-1, 0) ||
      (Build.VERSION.SDK_INT >= 30 && info.userAuthenticationType !=
        (if (screenLock) KeyProperties.AUTH_DEVICE_CREDENTIAL else KeyProperties.AUTH_BIOMETRIC_STRONG)) ||
      (!screenLock && Build.VERSION.SDK_INT >= 24 && !info.isInvalidatedByBiometricEnrollment)) {
      throw SecurityException("Hardware-enforced per-use authentication is unavailable.")
    }
  }

  private fun rsaKey(create: Boolean, screenLock: Boolean): Pair<PrivateKey, PublicKey>? {
    if (Build.VERSION.SDK_INT < 23 || (screenLock && Build.VERSION.SDK_INT < 30)) throw SecurityException()
    val alias = if (screenLock) screenLockAlias else rsaAlias
    val store = store()
    if (!store.containsAlias(alias)) {
      if (!create) return null
      val builder = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(2048).setAlgorithmParameterSpec(RSAKeyGenParameterSpec(2048, RSAKeyGenParameterSpec.F4))
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP).setDigests(KeyProperties.DIGEST_SHA256)
        .setUserAuthenticationRequired(true)
      if (Build.VERSION.SDK_INT >= 30) builder.setUserAuthenticationParameters(
        0, if (screenLock) KeyProperties.AUTH_DEVICE_CREDENTIAL else KeyProperties.AUTH_BIOMETRIC_STRONG
      )
      else builder.setUserAuthenticationValidityDurationSeconds(-1)
      if (!screenLock && Build.VERSION.SDK_INT >= 24) builder.setInvalidatedByBiometricEnrollment(true)
      KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore").apply { initialize(builder.build()) }.generateKeyPair()
    }
    val entry = store.getEntry(alias, null) as KeyStore.PrivateKeyEntry
    val info = KeyFactory.getInstance("RSA", "AndroidKeyStore").getKeySpec(entry.privateKey, KeyInfo::class.java)
    verifyHardware(info, screenLock)
    if (info.keySize != 2048 || info.purposes != KeyProperties.PURPOSE_DECRYPT ||
      !info.encryptionPaddings.contains(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP) || !info.digests.contains(KeyProperties.DIGEST_SHA256)) throw SecurityException()
    // A software public-key copy permits wrapping without invoking authenticated private-key use.
    val publicKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(entry.certificate.publicKey.encoded))
    return Pair(entry.privateKey, publicKey)
  }

  private fun legacyKey(): SecretKey? {
    val store = store()
    if (!store.containsAlias(legacyAlias)) return null
    val key = (store.getEntry(legacyAlias, null) as KeyStore.SecretKeyEntry).secretKey
    val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java) as KeyInfo
    verifyHardware(info)
    if (info.keySize != 256 || !info.blockModes.contains(KeyProperties.BLOCK_MODE_GCM)) throw SecurityException()
    return key
  }

  private fun fields(json: JSONObject): Set<String> = json.keys().asSequence().toSet()
  private fun refreshOnly(value: String) {
    require(value.length <= maxValueBytes && value.toByteArray(Charsets.UTF_8).size in 1..maxValueBytes)
    val payload = JSONObject(value)
    require(fields(payload).containsAll(refreshFields) && fields(payload).all { it in refreshFields || it == "authMode" })
    for (name in refreshFields) {
      val part = payload.get(name)
      require(part is String && part.isNotBlank() && part.none { it < ' ' })
    }
    if (payload.has("authMode")) require(payload.get("authMode") in listOf("pkce", "native-credential"))
  }

  private fun legacyRefresh(value: String): String {
    require(value.length <= maxValueBytes && value.toByteArray(Charsets.UTF_8).size in 1..maxValueBytes)
    val payload = JSONObject(value)
    val minimized = JSONObject()
    for (name in refreshFields) minimized.put(name, payload.get(name))
    if (payload.has("authMode")) minimized.put("authMode", payload.get("authMode"))
    return minimized.toString().also { refreshOnly(it) }
  }

  private fun decode(json: JSONObject, name: String, minBytes: Int, maxBytes: Int): ByteArray {
    val encoded = json.get(name)
    require(encoded is String && encoded.length <= ((maxBytes + 2) / 3) * 4 && encoded.matches(Regex("[A-Za-z0-9+/]+={0,2}")))
    val bytes = Base64.decode(encoded, Base64.NO_WRAP)
    require(bytes.size in minBytes..maxBytes && Base64.encodeToString(bytes, Base64.NO_WRAP) == encoded)
    return bytes
  }

  private fun envelope(stored: String): Envelope {
    require(stored.length <= maxEnvelopeBytes && stored.toByteArray(Charsets.UTF_8).size <= maxEnvelopeBytes)
    val json = JSONObject(stored)
    if (!json.has("v")) {
      require(fields(json) == setOf("iv", "ciphertext"))
      return Envelope(1, decode(json, "iv", 12, 12), decode(json, "ciphertext", 17, maxValueBytes + 16))
    }
    val version = json.getInt("v")
    require(json.get("v") is Int && version in 2..3 && json.get("alg") == algorithm &&
      fields(json) == setOf("v", "alg", "iv", "ciphertext", "wrappedKey"))
    return Envelope(version, decode(json, "iv", 12, 12), decode(json, "ciphertext", 17, maxValueBytes + 16), decode(json, "wrappedKey", 256, 256))
  }

  private fun aad(storageKey: String, version: Int): ByteArray = ("veyviz.secure-session|v" + version + "|" + algorithm + "|" + storageKey).toByteArray(Charsets.UTF_8)

  private fun seal(storageKey: String, value: String, publicKey: PublicKey, version: Int): String {
    refreshOnly(value)
    val dek = ByteArray(32).also { random.nextBytes(it) }
    val iv = ByteArray(12).also { random.nextBytes(it) }
    val plaintext = value.toByteArray(Charsets.UTF_8)
    try {
      val dataCipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(Cipher.ENCRYPT_MODE, SecretKeySpec(dek, "AES"), GCMParameterSpec(128, iv))
        updateAAD(aad(storageKey, version))
      }
      val wrapping = Cipher.getInstance("RSA/ECB/OAEPPadding").apply { init(Cipher.ENCRYPT_MODE, publicKey, oaep) }
      return JSONObject().put("v", version).put("alg", algorithm)
        .put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
        .put("ciphertext", Base64.encodeToString(dataCipher.doFinal(plaintext), Base64.NO_WRAP))
        .put("wrappedKey", Base64.encodeToString(wrapping.doFinal(dek), Base64.NO_WRAP)).toString()
    } finally { dek.fill(0); plaintext.fill(0) }
  }

  @ReactMethod fun write(id: String, key: String, value: String, promise: Promise) {
    writeProtected(id, key, value, null, promise)
  }

  @ReactMethod fun enroll(id: String, key: String, value: String, screenLock: Boolean, promise: Promise) {
    writeProtected(id, key, value, screenLock, promise)
  }

  private fun writeProtected(id: String, key: String, value: String, enrollWithScreenLock: Boolean?, promise: Promise) {
    val operation = begin(id, key, promise) ?: return
    enqueue(operation) {
      refreshOnly(value)
      val previous = synchronized(stateLock) { prefs.getString(key, null) }
      val screenLock = enrollWithScreenLock ?: previous?.let { envelope(it).version == 3 } ?: false
      if (screenLock && !screenLockSupported()) throw SecurityException()
      val protectedKey = rsaKey(true, screenLock) ?: throw SecurityException()
      val sealed = seal(key, value, protectedKey.second, if (screenLock) 3 else 2)
      synchronized(stateLock) {
        if (current(operation)) {
          val committed = prefs.edit().putString(key, sealed).commit()
          active = null
          operation.promise.resolve(if (committed) result("ok").apply { putBoolean("hardwareVerified", true) } else result("storage-failure"))
        }
      }
    }
  }

  @ReactMethod fun read(id: String, key: String, promise: Promise) {
    val operation = begin(id, key, promise) ?: return
    enqueue(operation) {
      val stored = synchronized(stateLock) { if (current(operation)) prefs.getString(key, null) else null }
      if (stored == null) { finish(operation, result("absent")); return@enqueue }
      val envelope = envelope(stored)
      val screenLock = envelope.version == 3
      if (!(if (screenLock) screenLockSupported() else supported())) {
        finish(operation, result("retry", "unavailable")); return@enqueue
      }
      val cipher = if (envelope.version >= 2) {
        val protectedKey = rsaKey(false, screenLock)
        if (protectedKey == null) { finish(operation, result("unreadable")); return@enqueue }
        Cipher.getInstance("RSA/ECB/OAEPPadding").apply { init(Cipher.DECRYPT_MODE, protectedKey.first, oaep) }
      } else {
        val protectedKey = legacyKey()
        if (protectedKey == null) { finish(operation, result("unreadable")); return@enqueue }
        Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, protectedKey, GCMParameterSpec(128, envelope.iv)) }
      }
      context.runOnUiQueueThread { prompt(operation, stored, envelope, cipher) }
    }
  }

  private fun prompt(operation: Operation, stored: String, envelope: Envelope, cipher: Cipher) {
    if (!synchronized(stateLock) { current(operation) }) return
    val activity = context.currentActivity as? FragmentActivity
    val screenLock = envelope.version == 3
    if (activity == null || !(if (screenLock) screenLockSupported() else supported())) {
      finish(operation, result("retry", "unavailable")); return
    }
    try {
      val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(context), object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationError(code: Int, message: CharSequence) {
          val reason = when (code) {
            BiometricPrompt.ERROR_NEGATIVE_BUTTON -> "use-password"
            BiometricPrompt.ERROR_USER_CANCELED, BiometricPrompt.ERROR_CANCELED -> "cancelled"
            BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> "lockout"
            else -> "failed"
          }
          finish(operation, result("retry", reason))
        }
        override fun onAuthenticationSucceeded(auth: BiometricPrompt.AuthenticationResult) {
          enqueue(operation) {
            val authenticated = auth.cryptoObject?.cipher ?: throw SecurityException()
            if (authenticated !== cipher) throw SecurityException()
            if (screenLock && auth.authenticationType != BiometricPrompt.AUTHENTICATION_RESULT_TYPE_DEVICE_CREDENTIAL) throw SecurityException()
            var dek: ByteArray? = null
            var plaintext: ByteArray? = null
            try {
              val decoded = if (envelope.version >= 2) {
                val unwrapped = authenticated.doFinal(envelope.wrappedKey!!)
                dek = unwrapped
                require(unwrapped.size == 32)
                Cipher.getInstance("AES/GCM/NoPadding").apply {
                  init(Cipher.DECRYPT_MODE, SecretKeySpec(unwrapped, "AES"), GCMParameterSpec(128, envelope.iv))
                  updateAAD(aad(operation.key, envelope.version))
                }.doFinal(envelope.ciphertext)
              } else authenticated.doFinal(envelope.ciphertext)
              plaintext = decoded
              val decodedValue = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(decoded)).toString()
              val value = if (envelope.version == 1) legacyRefresh(decodedValue) else decodedValue
              refreshOnly(value)
              synchronized(stateLock) {
                if (current(operation)) {
                  active = null
                  operation.promise.resolve(if (prefs.getString(operation.key, null) != stored) result("retry", "cancelled")
                    else result("ok", value = value).apply { putBoolean("hardwareVerified", true) })
                }
              }
            } finally { dek?.fill(0); plaintext?.fill(0) }
          }
        }
      })
      synchronized(stateLock) {
        if (!current(operation)) return
        operation.prompt = prompt
        val configuration = Configuration(context.resources.configuration).apply { setLocale(Locale(promptLanguage)) }
        val localized = context.createConfigurationContext(configuration)
        val info = BiometricPrompt.PromptInfo.Builder().setTitle(localized.getString(R.string.veyviz_unlock_title))
        if (screenLock) {
          info.setAllowedAuthenticators(BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            .setSubtitle(localized.getString(R.string.veyviz_screen_lock_subtitle))
        } else {
          info.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setSubtitle(localized.getString(R.string.veyviz_unlock_subtitle))
            .setNegativeButtonText(localized.getString(R.string.veyviz_use_password))
        }
        prompt.authenticate(info.build(), BiometricPrompt.CryptoObject(cipher))
      }
    } catch (_: Exception) { finish(operation, result("storage-failure")) }
  }
}
