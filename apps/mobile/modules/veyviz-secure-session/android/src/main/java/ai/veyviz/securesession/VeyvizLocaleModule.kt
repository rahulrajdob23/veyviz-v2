package ai.veyviz.securesession

import android.app.LocaleManager
import android.content.pm.ActivityInfo
import android.content.res.Resources
import android.os.Build
import android.text.TextUtils
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.ConfigurationCompat
import androidx.core.os.LocaleListCompat
import com.facebook.react.ReactActivity
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap

class VeyvizLocaleModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "VeyvizLocale"

  private fun applicationLocales(activity: AppCompatActivity): LocaleListCompat =
    if (Build.VERSION.SDK_INT >= 33) {
      LocaleListCompat.wrap(activity.getSystemService(LocaleManager::class.java).applicationLocales)
    } else AppCompatDelegate.getApplicationLocales()

  private fun systemLocales(activity: AppCompatActivity): LocaleListCompat =
    if (Build.VERSION.SDK_INT >= 33) {
      LocaleListCompat.wrap(activity.getSystemService(LocaleManager::class.java).systemLocales)
    } else ConfigurationCompat.getLocales(Resources.getSystem().configuration)

  private fun snapshot(activity: AppCompatActivity): WritableMap {
    val overrides = applicationLocales(activity)
    val language = overrides.get(0)?.language
    val configuration = activity.resources.configuration
    return Arguments.createMap().apply {
      putString("selection", if (language == "en" || language == "ar") language else "system")
      putString("localeOverride", overrides.toLanguageTags())
      putString("languageTag", ConfigurationCompat.getLocales(configuration).get(0)?.toLanguageTag() ?: "en")
      putString("systemLanguageTag", systemLocales(activity).get(0)?.toLanguageTag() ?: "en")
      putBoolean("isRTL", configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL)
    }
  }

  private fun onActivity(promise: Promise, operation: (AppCompatActivity) -> WritableMap?) {
    UiThreadUtil.runOnUiThread {
      val activity = reactApplicationContext.currentActivity as? AppCompatActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        promise.reject("E_LOCALE_ACTIVITY", "Application language requires a resumed app Activity")
        return@runOnUiThread
      }
      try { promise.resolve(operation(activity)) }
      catch (error: Exception) { promise.reject("E_APPLICATION_LOCALE", "Application language could not be applied", error) }
    }
  }

  @ReactMethod fun getApplicationLocale(promise: Promise) = onActivity(promise) { snapshot(it) }

  @ReactMethod fun restartApplicationLocaleActivity(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val activity = reactApplicationContext.currentActivity as? ReactActivity
      val delegate = activity?.reactDelegate
      if (activity == null || activity.isFinishing || activity.isDestroyed || delegate == null) {
        promise.reject("E_LOCALE_RESTART_REJECTED", "Application language restart requires an active React Activity")
        return@runOnUiThread
      }
      try {
        // Expo's delegate owns root/context teardown. A second Activity recreation races its UI batches.
        delegate.reload()
        promise.resolve(null) // Admission only; the old JS runtime must stop committing UI.
      } catch (error: Exception) {
        // Once reload was invoked, an exception cannot prove that teardown was never scheduled.
        promise.reject("E_LOCALE_RESTART_UNCERTAIN", "Application language restart outcome is uncertain", error)
      }
    }
  }

  @ReactMethod fun setApplicationLocale(selection: String, promise: Promise) {
    if (selection !in listOf("system", "en", "ar")) {
      promise.reject("E_LOCALE_SELECTION", "Unsupported application language")
      return
    }
    onActivity(promise) { activity ->
      val previous = applicationLocales(activity)
      // Keep regional OS choices when the picker requests the already-selected language.
      val requested = if (selection == "system") LocaleListCompat.getEmptyLocaleList()
        else if (previous.get(0)?.language == selection) previous
        else LocaleListCompat.forLanguageTags(selection)
      val changed = previous != requested
      val target = requested.get(0) ?: systemLocales(activity).get(0)
      val before = activity.resources.configuration
      val localeChanges = target != null && target != ConfigurationCompat.getLocales(before).get(0)
      val directionChanges = target != null && TextUtils.getLayoutDirectionFromLocale(target) != before.layoutDirection
      @Suppress("DEPRECATION")
      val handled = activity.packageManager.getActivityInfo(activity.componentName, 0).configChanges
      val recreationExpected = changed && (
        (localeChanges && (handled and ActivityInfo.CONFIG_LOCALE) == 0) ||
          (directionChanges && (handled and ActivityInfo.CONFIG_LAYOUT_DIRECTION) == 0)
        )
      if (changed) AppCompatDelegate.setApplicationLocales(requested)
      // Recreation is scheduled by Android. Do not retain an Activity or promise across its lifecycle.
      snapshot(activity).apply {
        putBoolean("changed", changed)
        putBoolean("activityRecreationExpected", recreationExpected)
        putBoolean("requiresReload", changed && !recreationExpected)
      }
    }
  }
}
