const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod, withMainApplication } = require('expo/config-plugins');

const H265_WEBRTC_ANDROID_COORDINATE = 'io.github.webrtc-sdk:android:144.7559.09';

module.exports = function withAndroidAdaptiveVideoDecoder(config) {
  const applicationId = config.android && config.android.package;
  if (!applicationId || !/^[A-Za-z][A-Za-z0-9_.]+$/.test(applicationId)) {
    throw new Error('A safe Android application package is required.');
  }
  const mediaPackage = `${applicationId}.media`;

  config = withDangerousMod(config, [
    'android',
    async (androidConfig) => {
      const javaRoot = path.join(
        androidConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
      );
      installH265WebRtcRuntime(
        path.join(androidConfig.modRequest.platformProjectRoot, 'build.gradle'),
      );
      const webrtcDir = path.join(javaRoot, 'org', 'webrtc');
      const mediaDir = path.join(javaRoot, ...mediaPackage.split('.'));
      fs.mkdirSync(webrtcDir, { recursive: true });
      fs.mkdirSync(mediaDir, { recursive: true });
      fs.writeFileSync(
        path.join(webrtcDir, 'VeyvizSoftwareMediaCodecVideoDecoderFactory.java'),
        softwareMediaCodecFactorySource,
      );
      fs.writeFileSync(
        path.join(mediaDir, 'VeyvizAdaptiveVideoDecoderFactory.java'),
        adaptiveDecoderFactorySource(mediaPackage),
      );
      fs.writeFileSync(
        path.join(mediaDir, 'VeyvizMediaCapabilitiesModule.java'),
        mediaCapabilitiesModuleSource(mediaPackage),
      );
      fs.writeFileSync(
        path.join(mediaDir, 'VeyvizMediaCapabilitiesPackage.java'),
        mediaCapabilitiesPackageSource(mediaPackage),
      );
      return androidConfig;
    },
  ]);

  return withMainApplication(config, (androidConfig) => {
    const language = androidConfig.modResults.language;
    let contents = androidConfig.modResults.contents;
    if (language === 'java') {
      if (!contents.includes('VeyvizAdaptiveVideoDecoderFactory')) {
        contents = contents.replace(
          /(package [^;]+;\s*)/,
          `$1
import com.oney.WebRTCModule.EglUtils;
import com.oney.WebRTCModule.WebRTCModuleOptions;
import com.oney.WebRTCModule.webrtcutils.H264AndSoftwareVideoEncoderFactory;
import ${mediaPackage}.VeyvizAdaptiveVideoDecoderFactory;
`,
        );
        contents = contents.replace(
          /(public class MainApplication[^{]*\{)/,
          `$1
  {
    // Package/React host fields can initialize before Application.onCreate().
    // Install the decoder factory first so WebRTC advertises the same codecs
    // that it can actually decode. WebRTC replaces both factories when either
    // one is null, so preserve its standard encoder explicitly.
    WebRTCModuleOptions.getInstance().videoEncoderFactory =
        new H264AndSoftwareVideoEncoderFactory(EglUtils.getRootEglBaseContext());
    WebRTCModuleOptions.getInstance().videoDecoderFactory =
        new VeyvizAdaptiveVideoDecoderFactory(EglUtils.getRootEglBaseContext());
  }`,
        );
      }
      if (!contents.includes('VeyvizMediaCapabilitiesPackage')) {
        contents = contents.replace(
          /(package [^;]+;\s*)/,
          `$1
import ${mediaPackage}.VeyvizMediaCapabilitiesPackage;
`,
        );
        contents = contents.replace(
          /(List<ReactPackage> packages = new PackageList\(this\)\.getPackages\(\);)/,
          `$1
      packages.add(new VeyvizMediaCapabilitiesPackage());`,
        );
      }
    } else {
      if (!contents.includes('VeyvizAdaptiveVideoDecoderFactory')) {
        contents = contents.replace(
          /(package [^\n]+\n)/,
          `$1
import com.oney.WebRTCModule.EglUtils
import com.oney.WebRTCModule.WebRTCModuleOptions
import com.oney.WebRTCModule.webrtcutils.H264AndSoftwareVideoEncoderFactory
import ${mediaPackage}.VeyvizAdaptiveVideoDecoderFactory
`,
        );
        contents = contents.replace(
          /(class MainApplication[^{]*\{)/,
          `$1
  init {
    // Package/React host properties initialize before Application.onCreate().
    // Install the decoder factory first so WebRTC advertises the same codecs
    // that it can actually decode. WebRTC replaces both factories when either
    // one is null, so preserve its standard encoder explicitly.
    WebRTCModuleOptions.getInstance().videoEncoderFactory =
      H264AndSoftwareVideoEncoderFactory(EglUtils.getRootEglBaseContext())
    WebRTCModuleOptions.getInstance().videoDecoderFactory =
      VeyvizAdaptiveVideoDecoderFactory(EglUtils.getRootEglBaseContext())
  }`,
        );
      }
      if (!contents.includes('VeyvizMediaCapabilitiesPackage')) {
        contents = contents.replace(
          /(package [^\n]+\n)/,
          `$1
import ${mediaPackage}.VeyvizMediaCapabilitiesPackage
`,
        );
        contents = contents.replace(
          '// add(MyReactNativePackage())',
          `// add(MyReactNativePackage())
              add(VeyvizMediaCapabilitiesPackage())`,
        );
      }
    }
    androidConfig.modResults.contents = contents;
    return androidConfig;
  });
};

function installH265WebRtcRuntime(projectBuildGradlePath) {
  const source = fs.readFileSync(projectBuildGradlePath, 'utf8');
  if (source.includes(H265_WEBRTC_ANDROID_COORDINATE)) return;

  // react-native-webrtc 124 uses the Jitsi M124 native runtime. Its Java
  // decoder factory can be extended to advertise HEVC, but that native binary
  // has no safe H.265 receive pipeline and crashes before Android MediaCodec is
  // invoked. Keep the React Native bridge and substitute only the native
  // runtime with a pinned build that explicitly includes H.265 support.
  const h265RuntimeBlock = `

// Veyviz direct HEVC receive runtime. Keep this exact version pinned: a
// dynamic WebRTC native dependency would make device behavior unreproducible.
allprojects {
  configurations.configureEach {
    resolutionStrategy.dependencySubstitution {
      substitute module('org.jitsi:webrtc') using module('${H265_WEBRTC_ANDROID_COORDINATE}')
    }
  }
}
`;
  fs.writeFileSync(projectBuildGradlePath, `${source.trimEnd()}${h265RuntimeBlock}`);
}

const softwareMediaCodecFactorySource = `package org.webrtc;

import android.media.MediaCodecInfo;

/**
 * Makes Android software MediaCodec decoders (including c2.android.hevc.decoder)
 * available to the WebRTC fallback wrapper. This class lives in org.webrtc
 * because the upstream MediaCodec factory and codec classifier are package-private.
 */
public final class VeyvizSoftwareMediaCodecVideoDecoderFactory
    implements VideoDecoderFactory {
  private final MediaCodecVideoDecoderFactory delegate;

  public VeyvizSoftwareMediaCodecVideoDecoderFactory(EglBase.Context context) {
    Predicate<MediaCodecInfo> softwareOnly =
        codecInfo -> MediaCodecUtils.isSoftwareOnly(codecInfo);
    delegate = new MediaCodecVideoDecoderFactory(context, softwareOnly);
  }

  @Override
  public VideoDecoder createDecoder(VideoCodecInfo codecInfo) {
    return delegate.createDecoder(codecInfo);
  }

  @Override
  public VideoCodecInfo[] getSupportedCodecs() {
    return delegate.getSupportedCodecs();
  }
}
`;

function adaptiveDecoderFactorySource(mediaPackage) {
  return `package ${mediaPackage};

import androidx.annotation.Nullable;
import java.util.Arrays;
import java.util.LinkedHashSet;
import org.webrtc.EglBase;
import org.webrtc.HardwareVideoDecoderFactory;
import org.webrtc.VideoCodecInfo;
import org.webrtc.VideoDecoder;
import org.webrtc.VideoDecoderFactory;
import org.webrtc.VideoDecoderFallback;
import org.webrtc.VeyvizSoftwareMediaCodecVideoDecoderFactory;

/**
 * Exposes the codecs the installed Android runtime can actually decode.
 * Hardware is primary. When hardware initialization or decoding fails,
 * WebRTC switches the same session to a software decoder.
 */
public final class VeyvizAdaptiveVideoDecoderFactory
    implements VideoDecoderFactory {
  private final VideoDecoderFactory hardware;
  private final VideoDecoderFactory platformSoftware;

  public VeyvizAdaptiveVideoDecoderFactory(@Nullable EglBase.Context context) {
    hardware = new HardwareVideoDecoderFactory(context);
    platformSoftware = new VeyvizSoftwareMediaCodecVideoDecoderFactory(context);
  }

  @Nullable
  @Override
  public VideoDecoder createDecoder(VideoCodecInfo codecInfo) {
    VideoDecoder primary = hardware.createDecoder(codecInfo);
    VideoDecoder fallback = platformSoftware.createDecoder(codecInfo);
    if (primary != null && fallback != null) {
      return new VideoDecoderFallback(fallback, primary);
    }
    return primary != null ? primary : fallback;
  }

  @Override
  public VideoCodecInfo[] getSupportedCodecs() {
    LinkedHashSet<VideoCodecInfo> codecs = new LinkedHashSet<>();
    codecs.addAll(Arrays.asList(hardware.getSupportedCodecs()));
    codecs.addAll(Arrays.asList(platformSoftware.getSupportedCodecs()));
    return codecs.toArray(new VideoCodecInfo[0]);
  }
}
`;
}

function mediaCapabilitiesModuleSource(mediaPackage) {
  return `package ${mediaPackage};

import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.os.Build;
import androidx.annotation.NonNull;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Reports only bounded decoder facts. The JavaScript layer separately proves
 * which codecs the installed WebRTC PeerConnection actually puts in its offer.
 */
public final class VeyvizMediaCapabilitiesModule extends ReactContextBaseJavaModule {
  private static final int MAX_REPORTED_DIMENSION = 16384;

  public VeyvizMediaCapabilitiesModule(ReactApplicationContext context) {
    super(context);
  }

  @NonNull
  @Override
  public String getName() {
    return "VeyvizMediaCapabilities";
  }

  @ReactMethod
  public void getVideoDecoderCapabilities(Promise promise) {
    try {
      Set<String> hardware = new LinkedHashSet<>();
      Set<String> software = new LinkedHashSet<>();
      int maxWidth = 0;
      int maxHeight = 0;
      MediaCodecInfo[] codecInfos = new MediaCodecList(MediaCodecList.ALL_CODECS).getCodecInfos();
      for (MediaCodecInfo codecInfo : codecInfos) {
        if (codecInfo.isEncoder()) continue;
        boolean softwareOnly = isSoftwareOnly(codecInfo);
        for (String mimeType : codecInfo.getSupportedTypes()) {
          String codec = normalizedCodec(mimeType);
          if (codec == null) continue;
          (softwareOnly ? software : hardware).add(codec);
          try {
            MediaCodecInfo.VideoCapabilities video =
                codecInfo.getCapabilitiesForType(mimeType).getVideoCapabilities();
            maxWidth =
                Math.max(
                    maxWidth,
                    Math.min(MAX_REPORTED_DIMENSION, video.getSupportedWidths().getUpper()));
            maxHeight =
                Math.max(
                    maxHeight,
                    Math.min(MAX_REPORTED_DIMENSION, video.getSupportedHeights().getUpper()));
          } catch (RuntimeException ignored) {
            // A vendor codec may advertise a MIME type but reject capability inspection.
          }
        }
      }

      WritableMap result = Arguments.createMap();
      result.putArray("hardwareVideoCodecs", toArray(hardware));
      result.putArray("softwareVideoCodecs", toArray(software));
      if (maxWidth > 0) result.putInt("maxDecodeWidth", maxWidth);
      if (maxHeight > 0) result.putInt("maxDecodeHeight", maxHeight);
      promise.resolve(result);
    } catch (RuntimeException error) {
      promise.reject(
          "E_VEYVIZ_MEDIA_CAPABILITIES",
          "Android decoder capabilities are unavailable.",
          error);
    }
  }

  private static WritableArray toArray(Set<String> values) {
    WritableArray result = Arguments.createArray();
    for (String value : values) result.pushString(value);
    return result;
  }

  private static String normalizedCodec(String mimeType) {
    String value = mimeType == null ? "" : mimeType.trim().toLowerCase(Locale.ROOT);
    if ("video/hevc".equals(value) || "video/h265".equals(value)) return "h265";
    if ("video/avc".equals(value) || "video/h264".equals(value)) return "h264";
    return null;
  }

  private static boolean isSoftwareOnly(MediaCodecInfo codecInfo) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      return codecInfo.isSoftwareOnly();
    }
    String name = codecInfo.getName().toLowerCase(Locale.ROOT);
    return name.startsWith("omx.google.")
        || name.startsWith("c2.android.")
        || name.startsWith("c2.google.");
  }
}
`;
}

function mediaCapabilitiesPackageSource(mediaPackage) {
  return `package ${mediaPackage};

import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;
import java.util.Collections;
import java.util.List;

public final class VeyvizMediaCapabilitiesPackage implements ReactPackage {
  @Override
  public List<NativeModule> createNativeModules(ReactApplicationContext reactContext) {
    return Collections.<NativeModule>singletonList(
        new VeyvizMediaCapabilitiesModule(reactContext));
  }

  @Override
  public List<ViewManager> createViewManagers(ReactApplicationContext reactContext) {
    return Collections.emptyList();
  }
}
`;
}
