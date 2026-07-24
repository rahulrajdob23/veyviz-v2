const fs = require('node:fs');
const path = require('node:path');
const {
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');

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
      return androidConfig;
    },
  ]);

  return withMainApplication(config, (androidConfig) => {
    const language = androidConfig.modResults.language;
    let contents = androidConfig.modResults.contents;
    if (contents.includes('VeyvizAdaptiveVideoDecoderFactory')) {
      return androidConfig;
    }
    if (language === 'java') {
      contents = contents.replace(
        /(package [^;]+;\s*)/,
        `$1
import com.oney.WebRTCModule.EglUtils;
import com.oney.WebRTCModule.WebRTCModuleOptions;
import ${mediaPackage}.VeyvizAdaptiveVideoDecoderFactory;
`,
      );
      contents = contents.replace(
        'super.onCreate();',
        `super.onCreate();
    WebRTCModuleOptions.getInstance().videoDecoderFactory =
        new VeyvizAdaptiveVideoDecoderFactory(EglUtils.getRootEglBaseContext());`,
      );
    } else {
      contents = contents.replace(
        /(package [^\n]+\n)/,
        `$1
import com.oney.WebRTCModule.EglUtils
import com.oney.WebRTCModule.WebRTCModuleOptions
import ${mediaPackage}.VeyvizAdaptiveVideoDecoderFactory
`,
      );
      contents = contents.replace(
        'super.onCreate()',
        `super.onCreate()
    WebRTCModuleOptions.getInstance().videoDecoderFactory =
      VeyvizAdaptiveVideoDecoderFactory(EglUtils.getRootEglBaseContext())`,
      );
    }
    androidConfig.modResults.contents = contents;
    return androidConfig;
  });
};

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
import org.webrtc.SoftwareVideoDecoderFactory;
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
  private final VideoDecoderFactory bundledSoftware;
  private final VideoDecoderFactory platformSoftware;

  public VeyvizAdaptiveVideoDecoderFactory(@Nullable EglBase.Context context) {
    hardware = new HardwareVideoDecoderFactory(context);
    bundledSoftware = new SoftwareVideoDecoderFactory();
    platformSoftware = new VeyvizSoftwareMediaCodecVideoDecoderFactory(context);
  }

  @Nullable
  @Override
  public VideoDecoder createDecoder(VideoCodecInfo codecInfo) {
    VideoDecoder primary = hardware.createDecoder(codecInfo);
    VideoDecoder fallback = bundledSoftware.createDecoder(codecInfo);
    if (fallback == null) {
      fallback = platformSoftware.createDecoder(codecInfo);
    }
    if (primary != null && fallback != null) {
      return new VideoDecoderFallback(fallback, primary);
    }
    return primary != null ? primary : fallback;
  }

  @Override
  public VideoCodecInfo[] getSupportedCodecs() {
    LinkedHashSet<VideoCodecInfo> codecs = new LinkedHashSet<>();
    codecs.addAll(Arrays.asList(bundledSoftware.getSupportedCodecs()));
    codecs.addAll(Arrays.asList(hardware.getSupportedCodecs()));
    codecs.addAll(Arrays.asList(platformSoftware.getSupportedCodecs()));
    return codecs.toArray(new VideoCodecInfo[0]);
  }
}
`;
}
