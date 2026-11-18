package com.oney.WebRTCModule;

import android.graphics.Bitmap;
import android.graphics.SurfaceTexture;
import android.os.SystemClock;
import android.util.Log;
import android.view.TextureView;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.common.MapBuilder;
import com.facebook.react.module.annotations.ReactModule;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.annotations.ReactProp;
import com.facebook.react.uimanager.events.RCTEventEmitter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.WeakHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.webrtc.EglBase;
import org.webrtc.EglRenderer;
import org.webrtc.GlRectDrawer;
import org.webrtc.MediaStream;
import org.webrtc.VideoSink;
import org.webrtc.VideoTrack;

/** Uses the pinned WebRTC package accessor without reflection or UI-thread waits. */
@ReactModule(name = "VeyvizPreviewCache")
public final class VeyvizPreviewModule extends ReactContextBaseJavaModule {
  private static final String TAG = "VeyvizPreview";
  private final LinkedHashMap<String, Picture> pictures = new LinkedHashMap<>(16, 0.75f, true);
  private final Set<String> authorizedCameras = new HashSet<>();
  private final Set<PreviewView> views = Collections.newSetFromMap(new WeakHashMap<>());
  private final ExecutorService lookups = Executors.newFixedThreadPool(2);
  private volatile String owner;
  private String pictureScope;
  private volatile boolean invalidated;
  private int pictureBytes;

  private static final class Picture {
    final Bitmap bitmap;
    final long capturedAtNanos;
    Picture(Bitmap bitmap, long capturedAtNanos) {
      this.bitmap = bitmap;
      this.capturedAtNanos = capturedAtNanos;
    }
  }

  public VeyvizPreviewModule(ReactApplicationContext context) { super(context); }
  @Override public String getName() { return "VeyvizPreviewCache"; }

  boolean owns(String value) { return !invalidated && value != null && value.equals(owner); }

  @ReactMethod public void setOwner(String value, String scope) {
    UiThreadUtil.runOnUiThread(() -> {
      if (invalidated || (Objects.equals(owner, value) && Objects.equals(pictureScope, scope))) return;
      authorizedCameras.clear();
      pictureScope = scope;
      owner = value;
      for (PreviewView view : new ArrayList<>(views)) view.authorityChanged();
    });
  }

  @ReactMethod public void clearOwner(String value) {
    UiThreadUtil.runOnUiThread(() -> {
      if (!owns(value)) return;
      // Hide all previews and discard grants. The bounded, account-keyed images stay in RAM.
      owner = null;
      authorizedCameras.clear();
      pictureScope = null;
      for (PreviewView view : new ArrayList<>(views)) view.authorityChanged();
      Log.i(TAG, "retained frame access cleared");
    });
  }

  @ReactMethod public void evict(String value, String key) {
    UiThreadUtil.runOnUiThread(() -> {
      if (!owns(value)) return;
      authorizedCameras.remove(key);
      Picture removed = pictureScope == null ? null : pictures.remove(cacheKey(key));
      if (removed != null) pictureBytes -= removed.bitmap.getAllocationByteCount();
      for (PreviewView view : new ArrayList<>(views)) {
        if (Objects.equals(view.boundOwner, value) && Objects.equals(view.cameraKey, key)) view.revoke();
      }
    });
  }

  @ReactMethod public void authorize(String value, String key) {
    UiThreadUtil.runOnUiThread(() -> {
      if (!owns(value)) return;
      if (!authorizedCameras.add(key)) return;
      for (PreviewView view : new ArrayList<>(views)) {
        if (Objects.equals(view.boundOwner, value) && Objects.equals(view.cameraKey, key)) {
          if (view.revoked) {
            view.revoked = false;
            view.authorityChanged();
          } else if (!view.live) view.restore();
        }
      }
    });
  }

  private String cacheKey(String cameraKey) { return pictureScope + "\u0000" + cameraKey; }

  private Picture picture(String value, String key) {
    return owns(value) && pictureScope != null && authorizedCameras.contains(key)
      ? pictures.get(cacheKey(key)) : null;
  }

  void remember(String value, String key, Bitmap bitmap, long capturedAtNanos) {
    if (!owns(value) || pictureScope == null || !authorizedCameras.contains(key)) return;
    String entryKey = cacheKey(key);
    Picture previous = pictures.get(entryKey);
    // A late grid disposal cannot replace a newer fullscreen picture.
    if (previous != null && previous.capturedAtNanos >= capturedAtNanos) return;
    pictures.put(entryKey, new Picture(bitmap, capturedAtNanos));
    if (previous == null) Log.i(TAG, "retained video image captured");
    if (previous != null) pictureBytes -= previous.bitmap.getAllocationByteCount();
    pictureBytes += bitmap.getAllocationByteCount();
    while (pictures.size() > 12 || pictureBytes > 12 * 1024 * 1024) {
      String oldest = pictures.keySet().iterator().next();
      Picture removed = pictures.remove(oldest);
      pictureBytes -= removed.bitmap.getAllocationByteCount();
    }
    for (PreviewView view : new ArrayList<>(views)) {
      if (!view.live && Objects.equals(view.boundOwner, value) && Objects.equals(view.cameraKey, key)) view.restore();
    }
  }

  @Override public void invalidate() {
    invalidated = true;
    lookups.shutdownNow();
    UiThreadUtil.runOnUiThread(() -> {
      owner = null;
      authorizedCameras.clear();
      pictureScope = null;
      pictures.clear();
      pictureBytes = 0;
      for (PreviewView view : new ArrayList<>(views)) view.authorityChanged();
    });
    super.invalidate();
  }

  public static final class Manager extends SimpleViewManager<PreviewView> {
    @Override public String getName() { return "VeyvizRetainedPreview"; }
    @Override protected PreviewView createViewInstance(ThemedReactContext context) {
      return new PreviewView(context);
    }
    @ReactProp(name = "owner") public void owner(PreviewView view, String value) { view.requestedOwner = value; }
    @ReactProp(name = "cameraKey") public void camera(PreviewView view, String value) { view.requestedKey = value; }
    @ReactProp(name = "streamURL") public void stream(PreviewView view, String value) { view.requestedStream = value; }
    @Override protected void onAfterUpdateTransaction(PreviewView view) { super.onAfterUpdateTransaction(view); view.apply(); }
    @Override public void onDropViewInstance(PreviewView view) { view.dispose(); super.onDropViewInstance(view); }
    @Override public Map<String, Object> getExportedCustomDirectEventTypeConstants() {
      return MapBuilder.of("topFrameState", MapBuilder.of("registrationName", "onFrameState"));
    }
  }

  public static final class PreviewView extends FrameLayout implements TextureView.SurfaceTextureListener {
    private final ThemedReactContext context;
    private final VeyvizPreviewModule cache;
    private final ImageView still;
    private TextureView texture;
    private EglRenderer renderer;
    private VideoTrack track;
    private VideoSink sink;
    private EglRenderer.FrameListener firstRendered;
    private EglRenderer.FrameListener snapshotListener;
    private String requestedOwner, requestedKey, requestedStream;
    private String boundOwner, cameraKey, stream;
    private volatile int generation;
    private volatile int submittedGeneration = -1;
    private volatile int renderedGeneration = -1;
    private int pendingGeneration = -1;
    private volatile int frameWidth, frameHeight;
    private volatile boolean disposed, revoked;
    private boolean live;
    private long nextSnapshotAt, bindingStarted;

    PreviewView(ThemedReactContext context) {
      super(context);
      this.context = context;
      cache = context.getNativeModule(VeyvizPreviewModule.class);
      still = new ImageView(context);
      still.setScaleType(ImageView.ScaleType.FIT_CENTER);
      addView(still, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
      newTexture();
      cache.views.add(this);
    }

    private void newTexture() {
      texture = new TextureView(context);
      texture.setOpaque(false);
      texture.setSurfaceTextureListener(this);
      addView(texture, 0, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    void apply() {
      if (disposed) return;
      boolean identityChanged = !Objects.equals(boundOwner, requestedOwner) || !Objects.equals(cameraKey, requestedKey);
      if (identityChanged) {
        generation++;
        detachTrack();
        texture.setSurfaceTextureListener(null);
        releaseRenderer();
        removeView(texture);
        still.setImageDrawable(null);
        live = false;
        frameWidth = frameHeight = 0;
        boundOwner = requestedOwner;
        cameraKey = requestedKey;
        stream = null;
        revoked = false;
        newTexture();
        restore();
      }
      if (identityChanged || !Objects.equals(stream, requestedStream)) {
        generation++;
        detachTrack();
        live = false;
        stream = requestedStream;
        bindingStarted = SystemClock.elapsedRealtime();
        restore();
        // Paused cells keep a bitmap, not an idle GL thread for every mounted row.
        if (stream == null || stream.isEmpty()) releaseRenderer();
        bind();
      }
    }

    void authorityChanged() {
      generation++;
      detachTrack();
      live = false;
      still.setImageDrawable(null);
      texture.setSurfaceTextureListener(null);
      texture.setVisibility(View.INVISIBLE);
      releaseRenderer();
      removeView(texture);
      newTexture();
      if (cache.owns(boundOwner) && !revoked) {
        restore();
        bind();
      } else emit("empty");
    }

    void revoke() {
      revoked = true;
      authorityChanged();
    }

    private void restore() {
      Picture picture = revoked ? null : cache.picture(boundOwner, cameraKey);
      still.setImageBitmap(picture == null ? null : picture.bitmap);
      if (picture != null) Log.i(TAG, "retained video image restored");
      emit(picture == null ? "empty" : "last-frame");
    }

    private void bind() {
      if (disposed || revoked || !cache.owns(boundOwner) || stream == null || stream.isEmpty() || !texture.isAvailable() || pendingGeneration == generation) return;
      if (renderer == null) {
        try {
          renderer = new EglRenderer("Veyviz retained preview");
          renderer.init(EglUtils.getRootEglBaseContext(), EglBase.CONFIG_PLAIN, new GlRectDrawer());
          renderer.setLayoutAspectRatio(0);
          renderer.createEglSurface(texture.getSurfaceTexture());
        } catch (RuntimeException failure) {
          releaseRenderer();
          emit("error");
          return;
        }
      }
      final int binding = generation;
      final String url = stream;
      final EglRenderer output = renderer;
      pendingGeneration = binding;
      output.clearImage();
      java.util.concurrent.atomic.AtomicBoolean first = new java.util.concurrent.atomic.AtomicBoolean();
      final EglRenderer.FrameListener rendered = bitmap -> {
        if (binding == generation && first.compareAndSet(false, true)) renderedGeneration = binding;
      };
      firstRendered = rendered;
      output.addFrameListener(rendered, 0f);
      VideoSink receiver = frame -> {
        if (disposed || binding != generation || !cache.owns(boundOwner) || revoked) return;
        int width = frame.getRotatedWidth(), height = frame.getRotatedHeight();
        if (frameWidth != width || frameHeight != height) {
          post(() -> {
            if (binding != generation) return;
            frameWidth = width;
            frameHeight = height;
            requestLayout();
            onLayout(false, getLeft(), getTop(), getRight(), getBottom());
          });
        }
        submittedGeneration = binding;
        output.onFrame(frame);
      };
      // 124.0.7's lookup waits on WebRTC's executor; calling it on that executor deadlocks.
      if (cache.invalidated) return;
      try { cache.lookups.execute(() -> {
        if (disposed || binding != generation || !cache.owns(boundOwner) || revoked) return;
        VideoTrack found = null;
        try {
          WebRTCModule module = context.getNativeModule(WebRTCModule.class);
          MediaStream media = module == null ? null : module.getStreamForReactTag(url);
          if (media != null && !media.videoTracks.isEmpty()) found = media.videoTracks.get(0);
        } catch (RuntimeException ignored) { }
        final VideoTrack result = found;
        post(() -> {
          if (disposed || binding != generation || !cache.owns(boundOwner) || revoked) return;
          if (result == null) { emit("error"); return; }
          track = result;
          sink = receiver;
          ThreadUtils.runOnExecutor(() -> {
            if (disposed || binding != generation || !cache.owns(boundOwner) || revoked) return;
            try { result.addSink(receiver); }
            catch (RuntimeException ignored) {
              post(() -> { if (!disposed && binding == generation && cache.owns(boundOwner) && !revoked) emit("error"); });
            }
          });
        });
      }); } catch (java.util.concurrent.RejectedExecutionException ignored) { emit("error"); }
    }

    private void detachTrack() {
      VideoTrack previous = track;
      VideoSink previousSink = sink;
      track = null;
      sink = null;
      pendingGeneration = -1;
      if (renderer != null && firstRendered != null) renderer.removeFrameListener(firstRendered);
      firstRendered = null;
      if (renderer != null && snapshotListener != null) renderer.removeFrameListener(snapshotListener);
      snapshotListener = null;
      nextSnapshotAt = 0;
      submittedGeneration = -1;
      renderedGeneration = -1;
      if (previous != null && previousSink != null) {
        ThreadUtils.runOnExecutor(() -> {
          try { previous.removeSink(previousSink); } catch (RuntimeException ignored) { }
        });
      }
    }

    private void requestSnapshot() {
      long now = SystemClock.elapsedRealtime();
      if (renderer == null || frameWidth < 1 || frameHeight < 1 || snapshotListener != null || now < nextSnapshotAt) return;
      nextSnapshotAt = now + 500;
      final int binding = generation;
      final String scopeOwner = boundOwner, key = cameraKey;
      float scale = Math.min(1f, Math.min(480f / frameWidth, 270f / frameHeight));
      // Snapshot decoded pixels through WebRTC's GL framebuffer. TextureView readback can be blank.
      snapshotListener = bitmap -> {
        long capturedAt = SystemClock.elapsedRealtimeNanos();
        boolean usable = hasPicturePixels(bitmap);
        post(() -> {
          if (disposed || binding != generation || revoked) return;
          snapshotListener = null;
          if (usable) cache.remember(scopeOwner, key, bitmap, capturedAt);
        });
      };
      renderer.addFrameListener(snapshotListener, scale, null, true);
    }

    private static boolean hasPicturePixels(Bitmap bitmap) {
      if (bitmap == null) return false;
      for (int row = 1; row <= 5; row++) {
        for (int column = 1; column <= 5; column++) {
          int pixel = bitmap.getPixel(bitmap.getWidth() * column / 6, bitmap.getHeight() * row / 6);
          if ((pixel >>> 24) != 0 && (pixel & 0x00ffffff) != 0) return true;
        }
      }
      return false;
    }

    private void emit(String state) {
      if (disposed || getId() == View.NO_ID || !context.hasActiveReactInstance()) return;
      WritableMap event = Arguments.createMap();
      event.putString("state", state);
      event.putString("streamURL", stream);
      event.putDouble("elapsedMs", Math.max(0, SystemClock.elapsedRealtime() - bindingStarted));
      context.getJSModule(RCTEventEmitter.class).receiveEvent(getId(), "topFrameState", event);
    }

    @Override public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) { bind(); }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) { }
    @Override public void onSurfaceTextureUpdated(SurfaceTexture surface) {
      if (submittedGeneration != generation || renderedGeneration != generation || !cache.owns(boundOwner) || revoked) return;
      if (!live) {
        live = true;
        if (renderer != null && firstRendered != null) renderer.removeFrameListener(firstRendered);
        firstRendered = null;
        still.setImageDrawable(null);
        emit("live");
        Log.i(TAG, "first displayed frame elapsedMs=" + (SystemClock.elapsedRealtime() - bindingStarted));
      }
      requestSnapshot();
    }
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
      generation++;
      detachTrack();
      live = false;
      releaseRenderer();
      restore();
      return true;
    }

    private void releaseRenderer() {
      if (renderer != null) { renderer.release(); renderer = null; }
    }

    void dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      detachTrack();
      texture.setSurfaceTextureListener(null);
      releaseRenderer();
      still.setImageDrawable(null);
      cache.views.remove(this);
    }

    @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
      int width = right - left, height = bottom - top;
      still.layout(0, 0, width, height);
      float scale = frameWidth > 0 && frameHeight > 0 ? Math.min((float) width / frameWidth, (float) height / frameHeight) : 1f;
      int videoWidth = frameWidth > 0 ? Math.round(frameWidth * scale) : width;
      int videoHeight = frameHeight > 0 ? Math.round(frameHeight * scale) : height;
      int x = (width - videoWidth) / 2, y = (height - videoHeight) / 2;
      texture.layout(x, y, x + videoWidth, y + videoHeight);
    }
  }
}
