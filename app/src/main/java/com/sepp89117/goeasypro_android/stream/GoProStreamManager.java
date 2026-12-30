package com.sepp89117.goeasypro_android.stream;

import static com.sepp89117.goeasypro_android.gopro.GoProDevice.BT_NOT_CONNECTED;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.Surface;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.preference.PreferenceManager;

import com.antonkarpenko.ffmpegkit.FFmpegKit;
import com.antonkarpenko.ffmpegkit.FFmpegSession;
import com.google.android.exoplayer2.DefaultLoadControl;
import com.google.android.exoplayer2.ExoPlayer;
import com.google.android.exoplayer2.MediaItem;
import com.google.android.exoplayer2.PlaybackException;
import com.google.android.exoplayer2.Player;
import com.google.android.exoplayer2.source.ProgressiveMediaSource;
import com.google.android.exoplayer2.trackselection.DefaultTrackSelector;
import com.google.android.exoplayer2.ui.StyledPlayerView;
import com.google.android.exoplayer2.upstream.DefaultDataSource;
import com.google.android.exoplayer2.video.VideoSize;

import com.sepp89117.goeasypro_android.gopro.GoProDevice;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.URI;
import java.util.Objects;
import java.util.Timer;
import java.util.TimerTask;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

public class GoProStreamManager {

    private static final String TAG = "GoProStreamManager";

    /** Stream events, always delivered on the main thread. */
    public interface Listener {
        void onVideoSize(int width, int height);

        void onFirstFrame();

        void onStreamError(String message);
    }

    private final Listener listener;
    private final boolean lowLatency;
    /** The player reads the camera's stream itself. Otherwise FFmpeg passes it on. */
    private final boolean direct;
    /** What asks the camera for the stream; another address can bring a stuck stream back. */
    public String startUrl;

    private final Context context;
    private final StyledPlayerView playerView;
    private ProgressBar bufferingView;
    private final GoProDevice device;
    private final OkHttpClient httpClient;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());

    private ExoPlayer player;
    private Timer keepAliveTimer;
    private DatagramSocket udpSocket;
    private InetAddress inetAddress;
    private byte[] keepAliveData;
    private boolean _streamActive = false;
    private volatile boolean stopped = false;
    /**
     * When the last picture was drawn, on the clock of SystemClock.elapsedRealtime(), 0 before the first. The player's
     * own state doesn't tell: with a stuck decoder it stands still and calls that playing.
     */
    public volatile long lastFrameAt = 0;
    private volatile Call startCall;
    private volatile FFmpegSession ffmpeg;

    public GoProStreamManager(Context context, StyledPlayerView playerView, GoProDevice device) {
        this(context, playerView, device, false, null);
    }

    public GoProStreamManager(Context context, StyledPlayerView playerView, GoProDevice device, boolean lowLatency, Listener listener) {
        this.lowLatency = lowLatency;
        this.listener = listener;
        this.context = context;
        this.playerView = playerView;
        this.device = device;
        this.startUrl = device.startStream_query;
        this.direct = PreferenceManager.getDefaultSharedPreferences(context).getBoolean("direct_udp", true);
        this.httpClient = new OkHttpClient();

        device.isPreviewStreaming = false;
        createOverlays();
    }

    public void startStream() {
        try {
            inetAddress = InetAddress.getByName(GoProDevice.goProIp);
            keepAliveData = device.keepAlive_msg.getBytes();
            udpSocket = new DatagramSocket();

            if (!direct) startFFmpeg();
            startPlayer();
            requestStream();

        } catch (Exception e) {
            Log.e(TAG, "Stream start failed", e);

            fail("Stream start failed: " + e.getMessage());
        }
    }

    /** Stops the stream and reports the problem instead of crashing the app. */
    private void fail(String message) {
        stopStream();
        if (listener != null) uiHandler.post(() -> listener.onStreamError(message));
    }

    public boolean streamActive(GoProDevice goProDevice) {
        return _streamActive && goProDevice.btMacAddress.equals(device.btMacAddress);
    }

    public boolean anyStreamActive() {
        return _streamActive;
    }

    public void showBuffering() {
        if (bufferingView != null)
            uiHandler.post(() -> {
                bufferingView.setVisibility(View.VISIBLE);
            });
    }

    public void hideBuffering() {
        if (bufferingView != null)
            uiHandler.post(() -> {
                bufferingView.setVisibility(View.GONE);
            });
    }

    public void showPlayerView() {
        playerView.setVisibility(View.VISIBLE);
        setPlayerHeight();
    }

    public void hidePlayerView() {
        playerView.setVisibility(View.GONE);
    }

    private boolean isLandscape() {
        Activity activity = (Activity) context;
        int rotation = activity.getWindowManager().getDefaultDisplay().getRotation(); //== Surface.ROTATION_0;

        return rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270;
    }

    private boolean isPortrait() {
        Activity activity = (Activity) context;
        int rotation = activity.getWindowManager().getDefaultDisplay().getRotation(); //== Surface.ROTATION_0;

        return rotation == Surface.ROTATION_0 || rotation == Surface.ROTATION_180;
    }

    private void setPlayerHeight() {
        // Set playerView height to 16:9
        uiHandler.post(() -> {
            if ((playerView.getLayoutParams() instanceof LinearLayout.LayoutParams)) {
                // MainActivity
                int playerViewWidth = playerView.getWidth();
                int playerViewHeight = playerViewWidth * 9 / 16;
                LinearLayout.LayoutParams layoutParams = (LinearLayout.LayoutParams) playerView.getLayoutParams();
                layoutParams.height = playerViewHeight;
                playerView.setLayoutParams(layoutParams);

                if (isPortrait())
                    playerView.setVisibility(View.VISIBLE);
            }
        });
    }

    private void createOverlays() {
        // Buffering overlay
        bufferingView = new ProgressBar(context, null, android.R.attr.progressBarStyleLarge);
        bufferingView.setIndeterminate(true);

        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT
        );
        params.gravity = Gravity.CENTER;

        bufferingView.setLayoutParams(params);
        bufferingView.setVisibility(View.VISIBLE);

        playerView.addView(bufferingView);
        bufferingView.bringToFront();

        if ((playerView.getLayoutParams() instanceof LinearLayout.LayoutParams)) {
            // MainActivity
            int playerViewWidth = playerView.getWidth();
            int playerViewHeight = Math.max(playerViewWidth * 9 / 16, 200); // Min height of 200 px
            LinearLayout.LayoutParams layoutParams = (LinearLayout.LayoutParams) playerView.getLayoutParams();
            layoutParams.height = playerViewHeight;
            playerView.setLayoutParams(layoutParams);

            // Camera name overlay
            TextView camNameTV = new TextView(context, null, android.R.attr.textViewStyle);
            camNameTV.setText(device.displayName);
            camNameTV.setTextSize(16);
            camNameTV.setTextColor(0xFF00FF00);

            FrameLayout.LayoutParams camNameParams = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT
            );

            camNameParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            camNameTV.setLayoutParams(camNameParams);
            camNameTV.setVisibility(View.VISIBLE);
            playerView.addView(camNameTV);

            if (isPortrait())
                playerView.setVisibility(View.VISIBLE);
        }
    }

    private void startFFmpeg() {
        // Without the log level, FFmpegKit collects log lines for as long as the preview runs
        String cmd = "-hide_banner -loglevel error -nostats -fflags nobuffer -flags low_delay -f:v mpegts -an " +
                "-probesize 100000 -i udp://:8554" +
                " -f mpegts -vcodec copy udp://localhost:8555?pkt_size=1316";

        ffmpeg = FFmpegKit.executeAsync(cmd, session -> {
            if (!stopped) fail("FFmpeg ended: " + session.getReturnCode());
        });
    }

    private void requestStream() {
        device.setSetting(64, 4); // Set Secondary Stream Window Size to 480p

        final Request startPreview = new Request.Builder().url(Objects.requireNonNull(HttpUrl.get(URI.create(startUrl)))).build();

        startCall = httpClient.newCall(startPreview);
        startCall.enqueue(new Callback() {
            @Override
            public void onFailure(@NonNull Call call, @NonNull IOException e) {
                if (stopped) return;
                Log.e("requestStream", "failed");

                fail("Stream request failed: " + e.getMessage());
            }

            @Override
            public void onResponse(@NonNull Call call, @NonNull Response response) {
                if (stopped) {
                    response.close();
                    return;
                }
                if (!response.isSuccessful()) {
                    Log.e("requestStream", "Request response = not success");

                    fail("Stream request refused: HTTP " + response.code());
                } else {
                    Log.i("requestStream", "Request response = success");
                    if (keepAliveTimer == null) {
                        startKeepAlive();
                    }
                    hideBuffering();

                    setPlayerHeight();

                    _streamActive = true;
                    device.isPreviewStreaming = true;
                }
                response.close();
            }
        });
    }

    private void startPlayer() {
        // What is stored before the picture starts stays as delay for as long as it runs
        int start = !lowLatency ? 900 : direct ? 100 : 250;
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(lowLatency ? 400 : 1000, lowLatency ? 2000 : 5000, start, lowLatency ? start + 50 : start)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();

        player = new ExoPlayer.Builder(context)
                .setTrackSelector(new DefaultTrackSelector(context))
                .setLoadControl(loadControl)
                .build();

        DefaultDataSource.Factory source = new DefaultDataSource.Factory(context);
        ProgressiveMediaSource mediaSource =
                (direct ? new ProgressiveMediaSource.Factory(source, PictureOnly.EXTRACTORS) : new ProgressiveMediaSource.Factory(source))
                        .createMediaSource(MediaItem.fromUri(Uri.parse(direct ? "udp://0.0.0.0:8554" : "udp://@localhost:8555")));

        if (listener != null) {
            player.addListener(new Player.Listener() {
                @Override
                public void onVideoSizeChanged(@NonNull VideoSize size) {
                    if (size.width > 0 && size.height > 0)
                        listener.onVideoSize(size.width, size.height);
                }

                @Override
                public void onRenderedFirstFrame() {
                    listener.onFirstFrame();
                }

                @Override
                public void onPlayerError(@NonNull PlaybackException error) {
                    listener.onStreamError(error.getErrorCodeName());
                }
            });
        }
        if (lowLatency) uiHandler.postDelayed(catchUp, 500);

        player.setVideoFrameMetadataListener((presentationTimeUs, releaseTimeNs, format, mediaFormat) -> lastFrameAt = SystemClock.elapsedRealtime());
        playerView.setPlayer(player);
        player.setMediaSource(mediaSource);
        player.setPlayWhenReady(true);
        player.prepare();
    }

    /** Frames that pile up in the buffer add delay; play slightly faster until they are gone. */
    private final Runnable catchUp = new Runnable() {
        @Override
        public void run() {
            if (player == null) return;

            float speed = LiveCatchUp.speedFor(player.getTotalBufferedDuration(), player.getPlaybackParameters().speed);
            if (speed != player.getPlaybackParameters().speed) player.setPlaybackSpeed(speed);
            uiHandler.postDelayed(this, 500);
        }
    };

    private void startKeepAlive() {
        keepAliveTimer = new Timer();
        keepAliveTimer.schedule(new TimerTask() {
            @Override
            public void run() {
                try {
                    DatagramPacket packet =
                            new DatagramPacket(keepAliveData, keepAliveData.length, inetAddress, 8554);
                    udpSocket.send(packet);
                } catch (Exception e) {
                    Log.e(TAG, "UDP send keep alive packet failed", e);
                    if (!device.isWifiConnected() || device.btConnectionStage == BT_NOT_CONNECTED) {
                        stopStream();
                    }
                }
            }
        }, 0, 7000);
    }

    public void stopStream() {
        stopped = true;
        if (startCall != null) startCall.cancel();
        // Only this stream: another screen may have started its own already
        if (ffmpeg != null) FFmpegKit.cancel(ffmpeg.getSessionId());

        uiHandler.post(() -> {
            uiHandler.removeCallbacks(catchUp);
            if (player != null) {
                player.stop();
                player.release();
                player = null;
            }

            if (keepAliveTimer != null) {
                keepAliveTimer.cancel();
                keepAliveTimer = null;
            }

            if (udpSocket != null) {
                udpSocket.close();
            }

            _streamActive = false;
            device.isPreviewStreaming = false;
            playerView.setVisibility(View.GONE);
        });
    }
}
