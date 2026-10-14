package ai.veyviz.securesession

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.facebook.react.bridge.*
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

// One owned CryptoObject transaction: native negative action and JS cancellation settle it once.
class VeyvizSecureSessionModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val alias = "veyviz.session.hardware.biometric.v1"
  private val prefs = context.getSharedPreferences("veyviz.hardware.session.v1", 0)
  private data class Operation(val id: String, val promise: Promise, var prompt: BiometricPrompt? = null)
  private var active: Operation? = null
  override fun getName() = "VeyvizSecureSession"

  private fun result(status: String, reason: String? = null, value: String? = null): WritableMap = Arguments.createMap().apply {
    putString("status", status)
    if (reason != null) putString("reason", reason)
    if (value != null) putString("value", value)
  }

  @Synchronized private fun finish(operation: Operation, value: WritableMap) {
    if (active !== operation) return
    active = null
    operation.promise.resolve(value)
  }

  private fun supported(): Boolean = Build.VERSION.SDK_INT >= 23 && BiometricManager.from(context)
    .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

  @ReactMethod fun canUseBiometrics(promise: Promise) { promise.resolve(supported()) }

  // Ciphertext existence is metadata only, and remains conservative for an invalidated key.
  @ReactMethod fun hasSession(key: String, promise: Promise) { promise.resolve(prefs.contains(key)) }

  @ReactMethod fun cancel(id: String, promise: Promise) {
    context.runOnUiQueueThread {
      val operation = synchronized(this) { active?.takeIf { it.id == id } }
      if (operation != null) {
        finish(operation, result("retry", "cancelled"))
        operation.prompt?.cancelAuthentication()
      }
      promise.resolve(null)
    }
  }

  @ReactMethod fun delete(key: String, promise: Promise) {
    if (prefs.edit().remove(key).commit()) promise.resolve(null)
    else promise.reject("SECURE_DELETE_FAILED", "Protected session could not be removed.")
  }

  private fun key(create: Boolean): SecretKey? {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    if (!store.containsAlias(alias)) {
      if (!create) return null
      val builder = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setUserAuthenticationRequired(true)
      if (Build.VERSION.SDK_INT >= 30) builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
      else builder.setUserAuthenticationValidityDurationSeconds(-1)
      if (Build.VERSION.SDK_INT >= 24) builder.setInvalidatedByBiometricEnrollment(true)
      KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(builder.build()) }.generateKey()
    }
    val key = (store.getEntry(alias, null) as KeyStore.SecretKeyEntry).secretKey
    val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java) as KeyInfo
    val hardware = if (Build.VERSION.SDK_INT >= 31) {
      info.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT || info.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX
    } else info.isInsideSecureHardware
    // A hardware key without hardware-enforced per-use authentication does not satisfy this contract.
    if (!hardware || !info.isUserAuthenticationRequired || !info.isUserAuthenticationRequirementEnforcedBySecureHardware || info.userAuthenticationValidityDurationSeconds > 0) {
      throw SecurityException("Hardware-enforced biometric protection is unavailable.")
    }
    return key
  }

  @ReactMethod fun read(id: String, key: String, promise: Promise) = transact(id, key, null, promise)
  @ReactMethod fun write(id: String, key: String, value: String, promise: Promise) = transact(id, key, value, promise)

  private fun transact(id: String, storageKey: String, plaintext: String?, promise: Promise) {
    context.runOnUiQueueThread {
      val operation = Operation(id, promise)
      synchronized(this) {
        if (active != null) { promise.resolve(result("retry", "busy")); return@runOnUiQueueThread }
        active = operation
      }
      if (!supported()) { finish(operation, result("retry", "unavailable")); return@runOnUiQueueThread }
      try {
        val activity = context.currentActivity as? FragmentActivity
        if (activity == null) { finish(operation, result("retry", "unavailable")); return@runOnUiQueueThread }
        val protectedKey = key(plaintext != null)
        val stored = if (plaintext == null) prefs.getString(storageKey, null) else null
        if (protectedKey == null || (plaintext == null && stored == null)) {
          finish(operation, result("absent")); return@runOnUiQueueThread
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        if (plaintext != null) cipher.init(Cipher.ENCRYPT_MODE, protectedKey)
        else {
          val envelope = JSONObject(stored!!)
          cipher.init(Cipher.DECRYPT_MODE, protectedKey, GCMParameterSpec(128, Base64.decode(envelope.getString("iv"), Base64.NO_WRAP)))
        }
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
            if (synchronized(this@VeyvizSecureSessionModule) { active !== operation }) return
            try {
              val authenticated = auth.cryptoObject?.cipher ?: throw SecurityException()
              val outcome = if (plaintext != null) {
                val bytes = authenticated.doFinal(plaintext.toByteArray(Charsets.UTF_8))
                val envelope = JSONObject().put("iv", Base64.encodeToString(authenticated.iv, Base64.NO_WRAP)).put("ciphertext", Base64.encodeToString(bytes, Base64.NO_WRAP))
                if (!prefs.edit().putString(storageKey, envelope.toString()).commit()) throw IllegalStateException()
                result("ok")
              } else {
                val encrypted = Base64.decode(JSONObject(stored!!).getString("ciphertext"), Base64.NO_WRAP)
                result("ok", value = String(authenticated.doFinal(encrypted), Charsets.UTF_8))
              }
              outcome.putBoolean("hardwareVerified", true)
              finish(operation, outcome)
            } catch (_: Exception) { finish(operation, result("storage-failure")) }
          }
        })
        operation.prompt = prompt
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle("Unlock Veyviz")
          .setSubtitle("Protect your saved session").setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
          .setNegativeButtonText("Use password").build(), BiometricPrompt.CryptoObject(cipher))
      } catch (_: KeyPermanentlyInvalidatedException) {
        if (plaintext != null) {
          try {
            KeyStore.getInstance("AndroidKeyStore").apply { load(null); deleteEntry(alias) }
            prefs.edit().remove(storageKey).commit()
          } catch (_: Exception) { /* The failed operation cannot release session authority. */ }
        }
        finish(operation, result("unreadable"))
      } catch (_: SecurityException) {
        finish(operation, result("retry", "hardware-unavailable"))
      } catch (_: Exception) { finish(operation, result("storage-failure")) }
    }
  }
}
