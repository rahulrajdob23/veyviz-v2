package ai.veyviz.securesession

import android.app.KeyguardManager
import android.app.LocaleManager
import android.content.pm.ActivityInfo
import android.content.res.Resources
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.TextUtils
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.ConfigurationCompat
import androidx.core.os.LocaleListCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.facebook.react.ReactActivity
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap

class VeyvizLocaleModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "VeyvizLocale"
  private var restartInFlight = false // Accessed only on the UI thread.

  private class LocaleSession(
    val owner: ReactApplicationContext,
    val activity: AppCompatActivity,
    val targetTags: String,
    val activityRecreation: Boolean,
    val expiresAt: Long,
    var value: String?,
    var recipient: ReactContext? = null,
    var observer: LifecycleEventObserver? = null,
  )

  companion object {
    private const val localeSessionTtlMs = 20_000L
    // The successor React bridge can read one active session across this process's locale change only.
    private var localeSession: LocaleSession? = null // Accessed only on the UI thread.

    private fun discard(session: LocaleSession) {
      if (localeSession === session) localeSession = null
      session.value = null
      session.observer?.let { session.activity.lifecycle.removeObserver(it) }
      session.observer = null
    }
  }

  private fun stageLocaleSession(activity: AppCompatActivity, targetTags: String, value: String?, activityRecreation: Boolean): LocaleSession? {
    localeSession?.let { discard(it) }
    if (value.isNullOrEmpty() || value.length > 24_000 || !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) ||
      activity.getSystemService(KeyguardManager::class.java)?.isDeviceLocked != false) return null
    val session = LocaleSession(reactApplicationContext, activity, targetTags, activityRecreation,
      SystemClock.elapsedRealtime() + localeSessionTtlMs, value)
    localeSession = session
    val observer = LifecycleEventObserver { _, event ->
      if ((event == Lifecycle.Event.ON_PAUSE && (!activityRecreation || !activity.isChangingConfigurations)) ||
        (event == Lifecycle.Event.ON_DESTROY && !activity.isChangingConfigurations)) discard(session)
    }
    session.observer = observer
    activity.lifecycle.addObserver(observer)
    Handler(Looper.getMainLooper()).postDelayed({ discard(session) }, localeSessionTtlMs)
    return session
  }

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

  @ReactMethod fun discardApplicationLocaleSession() {
    UiThreadUtil.runOnUiThread {
      localeSession?.takeIf { it.owner === reactApplicationContext }?.let { discard(it) }
    }
  }

  @ReactMethod fun consumeApplicationLocaleSession(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val pending = localeSession
      val activity = reactApplicationContext.currentActivity as? AppCompatActivity
      val successor = pending != null && activity != null && if (pending.activityRecreation) {
        activity !== pending.activity && activity.componentName == pending.activity.componentName &&
          activity.taskId == pending.activity.taskId && pending.activity.isChangingConfigurations && pending.activity.isDestroyed
      } else {
        activity === pending.activity && pending.recipient === reactApplicationContext
      }
      if (!successor || pending == null || activity == null) {
        promise.resolve(null)
        return@runOnUiThread
      }
      val value = pending.value
      discard(pending)
      val valid = runCatching {
        SystemClock.elapsedRealtime() < pending.expiresAt && !activity.isFinishing && !activity.isDestroyed &&
          activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
          activity.getSystemService(KeyguardManager::class.java)?.isDeviceLocked == false &&
          applicationLocales(activity).toLanguageTags() == pending.targetTags
      }.getOrDefault(false)
      promise.resolve(if (valid) value else null)
    }
  }

  @ReactMethod fun restartApplicationLocaleActivity(promise: Promise) = restartLocaleActivity(null, null, promise)

  @ReactMethod fun restartApplicationLocaleActivityWithSession(selection: String, sessionValue: String, promise: Promise) =
    restartLocaleActivity(selection, sessionValue, promise)

  private fun restartLocaleActivity(selection: String?, sessionValue: String?, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      if (restartInFlight) {
        promise.reject("E_LOCALE_RESTART_UNCERTAIN", "Application language restart is already in progress")
        return@runOnUiThread
      }
      val activity = reactApplicationContext.currentActivity as? ReactActivity
      val delegate = activity?.reactDelegate
      if (activity == null || activity.isFinishing || activity.isDestroyed || delegate == null) {
        promise.reject("E_LOCALE_RESTART_REJECTED", "Application language restart requires an active React Activity")
        return@runOnUiThread
      }
      var mutated = false
      var cancel: (() -> Unit)? = null
      var handoff: LocaleSession? = null
      try {
        @Suppress("DEPRECATION")
        val manager = delegate.getReactInstanceManager()
        val oldContext = manager.currentReactContext
        val oldRoot = delegate.reactRootView
        val parent = oldRoot?.parent as? ViewGroup
        val index = parent?.indexOfChild(oldRoot) ?: -1
        val params = oldRoot?.layoutParams
        val lifecycle = activity.lifecycle
        require(oldContext === reactApplicationContext && oldRoot != null &&
          oldRoot.reactInstanceManager === manager && parent != null && index >= 0 && params != null &&
          parent === activity.findViewById<ViewGroup>(android.R.id.content) &&
          lifecycle.currentState != Lifecycle.State.DESTROYED) { "Application language root ownership is unavailable" }

        var cleaned = false
        var listener: ReactInstanceEventListener? = null
        var observer: LifecycleEventObserver? = null
        fun cleanup() {
          if (cleaned) return
          cleaned = true
          listener?.let { manager.removeReactInstanceEventListener(it) }
          observer?.let { lifecycle.removeObserver(it) }
          restartInFlight = false
        }
        cancel = { cleanup() }
        observer = LifecycleEventObserver { _, event ->
          if (event == Lifecycle.Event.ON_DESTROY) cleanup()
        }
        listener = object : ReactInstanceEventListener {
          override fun onReactContextInitialized(newContext: ReactContext) {
            UiThreadUtil.assertOnUiThread()
            if (!cleaned && newContext !== oldContext && manager.currentReactContext === newContext) {
              // Remove callbacks before loadApp can publish another root/context event.
              cleanup()
              try {
                val contextActivity = newContext.currentActivity
                check((contextActivity == null || contextActivity === activity) && !activity.isFinishing && !activity.isDestroyed &&
                  activity.reactDelegate === delegate && delegate.getReactInstanceManager() === manager &&
                  delegate.reactRootView == null && oldRoot.parent === parent &&
                  parent === activity.findViewById<ViewGroup>(android.R.id.content) &&
                  parent.indexOfChild(oldRoot) == index && oldRoot.layoutParams === params) {
                  "Application language root ownership changed"
                }
                // NOARG preserves the delegate's component, options and Expo root factory.
                delegate.loadApp()
                val newRoot = checkNotNull(delegate.reactRootView)
                check(newRoot !== oldRoot && newRoot.parent == null)
                parent.removeViewAt(index)
                parent.addView(newRoot, index, params)
                handoff?.recipient = newContext
              } catch (error: Exception) {
                handoff?.let { discard(it) }
                Log.w("VeyvizLocale", "Application language root replacement did not complete", error)
              }
            }
          }
        }
        restartInFlight = true
        manager.addReactInstanceEventListener(checkNotNull(listener))
        lifecycle.addObserver(checkNotNull(observer))
        val overrides = applicationLocales(activity)
        val expected = if (selection == "system") overrides.isEmpty else (selection == "en" || selection == "ar") &&
          overrides.get(0)?.language == selection
        if (expected) handoff = stageLocaleSession(activity, overrides.toLanguageTags(), sessionValue, false)
        // Paper reuses an uncleared root on reload; detach it before creating the new context.
        mutated = true
        delegate.unloadApp()
        delegate.reload()
        promise.resolve(null) // Admission only; the old JS runtime must stop committing UI.
      } catch (error: Exception) {
        handoff?.let { discard(it) }
        cancel?.invoke()
        promise.reject(if (mutated) "E_LOCALE_RESTART_UNCERTAIN" else "E_LOCALE_RESTART_REJECTED",
          "Application language restart could not complete", error)
      }
    }
  }

  @ReactMethod fun setApplicationLocale(selection: String, promise: Promise) = setLocale(selection, null, promise)

  @ReactMethod fun setApplicationLocaleWithSession(selection: String, sessionValue: String, promise: Promise) =
    setLocale(selection, sessionValue, promise)

  private fun setLocale(selection: String, sessionValue: String?, promise: Promise) {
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
      if (changed) {
        val handoff = if (recreationExpected) stageLocaleSession(activity, requested.toLanguageTags(), sessionValue, true) else null
        try { AppCompatDelegate.setApplicationLocales(requested) }
        catch (error: Exception) {
          handoff?.let { discard(it) }
          throw error
        }
      }
      // Recreation is scheduled by Android. Do not retain an Activity or promise across its lifecycle.
      snapshot(activity).apply {
        putBoolean("changed", changed)
        putBoolean("activityRecreationExpected", recreationExpected)
        putBoolean("requiresReload", changed && !recreationExpected)
      }
    }
  }
}
