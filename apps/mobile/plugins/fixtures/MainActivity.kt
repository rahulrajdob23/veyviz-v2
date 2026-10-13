// A tracked copy of the MainActivity.kt this project's pinned Expo/React Native
// template generates, BEFORE withAndroidSecurity.js has touched it.
//
// It exists because the screenshot guard's own proof used to read the generated
// file under android/, which is gitignored: on a clean checkout - which is every
// CI run - the test crashed on a missing file instead of proving anything. The
// one guarantee that stops a build shipping live camera feeds and number plates
// that any screenshot can capture was therefore never actually checked.
//
// Keep in step with the template: after an Expo upgrade, re-run
// `npx expo prebuild --platform android --clean` and copy the freshly generated
// android/app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt over this file,
// minus the WindowManager import and setFlags line the plugin adds. The test
// below also checks the real generated file whenever one happens to be present,
// so a drift between the two shows up on any machine that has prebuilt.
package ai.veyviz.mobile.v1

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Set the theme to AppTheme BEFORE onCreate to support
    // coloring the background, status bar, and navigation bar.
    // This is required for expo-splash-screen.
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "main"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
          this,
          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
          object : DefaultReactActivityDelegate(
              this,
              mainComponentName,
              fabricEnabled
          ){})
  }

  /**
    * Align the back button behavior with Android S
    * where moving root activities to background instead of finishing activities.
    * @see <a href="https://developer.android.com/reference/android/app/Activity#onBackPressed()">onBackPressed</a>
    */
  override fun invokeDefaultOnBackPressed() {
    if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.R) {
      if (!moveTaskToBack(false)) {
        // For non-root activities, use the default implementation to finish them.
        super.invokeDefaultOnBackPressed()
      }
      return
    }

    // Use the default back button implementation on Android S
    // because it's doing more than [Activity.moveTaskToBack] in fact.
    super.invokeDefaultOnBackPressed()
  }
}
