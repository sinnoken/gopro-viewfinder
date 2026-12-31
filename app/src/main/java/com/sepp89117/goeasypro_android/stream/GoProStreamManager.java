package com.sepp89117.goeasypro_android.stream;

import static com.sepp89117.goeasypro_android.gopro.GoProDevice.BT_NOT_CONNECTED;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;

import androidx.annotation.NonNull;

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

/** Asks the camera for its preview and shows it: the player reads the camera's UDP stream itself. */
public class GoProStreamManager {

    private static final String TAG = "GoProStreamManager";

    /** Stream events, always delivered on the main thread. */
    public interface Listener {
        void onVideoSize(int width, int height);

        void onFirstFrame();

        void onStreamError(String message);
    }

    private final Listener listener;
    /** What asks the camera for the stream; another address can bring a stuck stream back. */
    public String startUrl;

    private final Context context;
    private final StyledPlayerView playerView;
    private final GoProDevice device;
    private final OkHttpClient httpClient;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());

    private ExoPlayer player;
    private Timer keepAliveTimer;
    private DatagramSocket udpSocket;
    private InetAddress inetAddress;
    private byte[] keepAliveData;
    private volatile boolean stopped = false;
    /**
     * When the last picture was drawn, on the clock of SystemClock.elapsedRealtime(), 0 before the first. The player's
     * own state doesn't tell: with a stuck decoder it stands still and calls that playing.
     */
    public volatile long lastFrameAt = 0;
    private volatile Call startCall;

    public GoProStreamManager(Context context, StyledPlayerView playerView, GoProDevice device, Listener listener) {
        this.listener = listener;
        this.context = context;
        this.playerView = playerView;
        this.device = device;
        this.startUrl = device.startStream_query;
        this.httpClient = new OkHttpClient();
    }

    public void startStream() {
        try {
            inetAddress = InetAddress.getByName(GoProDevice.goProIp);
            keepAliveData = device.keepAlive_msg.getBytes();
            udpSocket = new DatagramSocket();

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
        uiHandler.post(() -> listener.onStreamError(message));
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
                }
                response.close();
            }
        });
    }

    private void startPlayer() {
        // What is stored before the picture starts stays as delay for as long as it runs
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(400, 2000, 100, 150)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();

        player = new ExoPlayer.Builder(context)
                .setTrackSelector(new DefaultTrackSelector(context))
                .setLoadControl(loadControl)
                .build();

        DefaultDataSource.Factory source = new DefaultDataSource.Factory(context);
        ProgressiveMediaSource mediaSource = new ProgressiveMediaSource.Factory(source, PictureOnly.EXTRACTORS)
                .createMediaSource(MediaItem.fromUri(Uri.parse("udp://0.0.0.0:8554")));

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
        uiHandler.postDelayed(catchUp, 500);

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

            playerView.setVisibility(View.GONE);
        });
    }
}
