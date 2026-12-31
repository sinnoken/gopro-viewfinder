package com.sepp89117.goeasypro_android;

import static com.sepp89117.goeasypro_android.gopro.GoProDevice.BT_NOT_CONNECTED;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;
import android.util.TypedValue;
import android.view.ContextMenu;
import android.view.Gravity;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.AdapterView;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.appcompat.widget.PopupMenu;
import androidx.core.app.ActivityCompat;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.exoplayer.trackselection.TrackSelector;
import androidx.media3.ui.PlayerView;
import com.sepp89117.goeasypro_android.adapters.FileListAdapter;
import com.sepp89117.goeasypro_android.gopro.GoMediaFile;
import com.sepp89117.goeasypro_android.gopro.GoProDevice;
import com.sepp89117.goeasypro_android.gopro.GroupFiles;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Objects;
import java.util.stream.Collectors;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import okio.BufferedSource;
import okio.ForwardingSource;
import okio.Okio;
import okio.Source;

public class StorageBrowserActivity extends AppCompatActivity {
    private static final int LIGHT_BLUE = Color.argb(255, 0, 0x9F, 0xe0);
    private static final int GREY = Color.argb(255, 0x50, 0x50, 0x50);

    private static final String MY_DIR = "/Viewfinder";

    private final File baseDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM).getPath() + MY_DIR);
    private GoProDevice focusedDevice = null;
    private ArrayList<GoMediaFile> goMediaFiles;
    private ListView fileListView;
    private PlayerView playerView = null;
    private ImageView imagePlayer;
    private ExoPlayer player = null;
    private OkHttpClient client = new OkHttpClient();
    private FileListAdapter fileListAdapter;
    private GoMediaFile clickedFile = null;
    private ProgressBar progressBar = null;
    private volatile Call currentDownload = null;
    private volatile boolean dlCancelled = false;
    private AlertDialog dlDialog = null;
    private int dlTotalCount;
    private volatile int dlCompleteCount;

    private boolean isFullscreen = false;
    private Dialog fullScreenDialog;
    private PlayerView fullscreenPlayerView = null;
    private ImageView fullscreenImagePlayer = null;
    private ImageView dlMenuBtn = null;
    private ImageView delBtn = null;
    private int currentOrientation;
    private FrameLayout mediaFrame;
    private Bitmap currentBitmap = null;
    private Date lastImgClick = new Date();

    private int minBufferMs = 12500;
    private int bufferForPlaybackMs = 10000;
    private int bufferForPlaybackAfterRebufferMs = 10000;

    //region Activity lifecycle
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (((MyApplication) getApplication()).restartWithoutCamera(this)) return;

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);

        setContentView(R.layout.activity_storage_browser);

        focusedDevice = ((MyApplication) this.getApplication()).getFocusedDevice();
        goMediaFiles = ((MyApplication) this.getApplication()).getGoMediaFiles();

        focusedDevice.setDataListener(this, () -> runOnUiThread(() -> {
            // Files come over WiFi, so a short loss of Bluetooth alone doesn't end a download
            if (focusedDevice.btConnectionStage == BT_NOT_CONNECTED && !focusedDevice.isWifiConnected()) finish();
        }));

        for (GoMediaFile file : goMediaFiles) {
            String fileName = focusedDevice.btDeviceName + "_" + file.fileName;
            File testFile = new File(baseDir, fileName);
            file.alreadyDownloaded = baseDir.exists() && testFile.exists();
        }

        client = new OkHttpClient.Builder().addNetworkInterceptor(chain -> {
            Response originalResponse = chain.proceed(chain.request());
            return originalResponse.newBuilder().body(new ProgressResponseBody(originalResponse.body(), progressListener)).build();
        }).build();

        getThumbNailsAsync();

        TextView selFile_textView = findViewById(R.id.textView3);
        selFile_textView.setText(String.format(getResources().getString(R.string.str_Content_from), focusedDevice.displayName));

        mediaFrame = findViewById(R.id.main_media_frame);
        playerView = findViewById(R.id.vid_player_view);
        imagePlayer = findViewById(R.id.imagePlayer);
        dlMenuBtn = findViewById(R.id.dl_menu_btn);
        delBtn = findViewById(R.id.del_btn);

        fileListAdapter = new FileListAdapter(goMediaFiles, this);
        fileListAdapter.setOnItemCheckListener(checkedItems -> {
            if (checkedItems.size() > 0) {
                // show download menu
                dlMenuBtn.setColorFilter(LIGHT_BLUE);
                delBtn.setColorFilter(LIGHT_BLUE);
            } else {
                // hide download menu
                dlMenuBtn.setColorFilter(GREY);
                delBtn.setColorFilter(GREY);
            }
        });

        fileListView = findViewById(R.id.file_listView);
        registerForContextMenu(fileListView);
        fileListView.setOnItemClickListener((parent, view, position, id) -> {
            if (clickedFile == goMediaFiles.get(position)) return;

            clickedFile = goMediaFiles.get(position);

            destroyPlayer();

            if (Objects.equals(clickedFile.extension, ".mp4")) {
                String videoUrl;
                if (clickedFile.hasLrv) {
                    videoUrl = clickedFile.lrvUrl;
                    minBufferMs = 2500;
                    bufferForPlaybackMs = 1000;
                    bufferForPlaybackAfterRebufferMs = 1000;
                } else {
                    videoUrl = clickedFile.url;
                    minBufferMs = 12500;
                    bufferForPlaybackMs = 10000;
                    bufferForPlaybackAfterRebufferMs = 10000;
                }

                createPlayer();

                MediaSource mediaSource = new ProgressiveMediaSource.Factory(new DefaultDataSource.Factory(getApplicationContext())).createMediaSource(MediaItem.fromUri(Uri.parse(videoUrl)));
                player.setMediaSource(mediaSource);
            } else if (Objects.equals(clickedFile.extension, ".jpg")) {
                playerView.setVisibility(View.INVISIBLE);
                imagePlayer.setImageResource(R.drawable.ic_baseline_photo_camera_24);
                imagePlayer.setVisibility(View.VISIBLE);

                // Set thumbnail as image resource until full image is loaded
                if (clickedFile.thumbNail != null) {
                    currentBitmap = clickedFile.thumbNail;
                    runOnUiThread(() -> imagePlayer.setImageBitmap(currentBitmap));
                }

                Request request = new Request.Builder().url(clickedFile.url).build();
                Log.d("HTTP GET", clickedFile.url);

                client.newCall(request).enqueue(new Callback() {
                    @Override
                    public void onFailure(@NonNull Call call, @NonNull IOException e) {
                        Log.e("getImage", "fail");
                        runOnUiThread(() -> imagePlayer.setImageResource(R.drawable.ic_baseline_no_photography_24));
                        e.printStackTrace();
                    }

                    @Override
                    public void onResponse(@NonNull Call call, @NonNull Response response) {
                        if (!response.isSuccessful()) {
                            Log.e("getImage", "Request response = not success");
                            runOnUiThread(() -> imagePlayer.setImageResource(R.drawable.ic_baseline_no_photography_24));
                        } else {
                            try {
                                // The 27 MP of a HERO12 at full size are more than Android draws (100 MB)
                                BitmapFactory.Options halfSize = new BitmapFactory.Options();
                                halfSize.inSampleSize = 2;
                                Bitmap bmp = BitmapFactory.decodeStream(response.body().byteStream(), null, halfSize);
                                if (bmp != null) {
                                    currentBitmap = bmp;
                                    runOnUiThread(() -> imagePlayer.setImageBitmap(currentBitmap));
                                }
                            } catch (Exception ex) {
                                Log.e("loadJPG", ex.getMessage());
                            }
                        }
                        response.close();
                    }
                });
            }
        });

        fileListView.setAdapter(fileListAdapter);

        // fullscreen
        fullscreenPlayerView = new PlayerView(this);
        playerView.setFullscreenButtonClickListener(on -> {
            if (on) enableFullscreenByButton();
        });
        fullscreenPlayerView.setFullscreenButtonClickListener(on -> {
            if (!on) disableFullscreen();
        });
        fullscreenImagePlayer = new ImageView(this);
        fullscreenImagePlayer.setOnClickListener(this::onImgClick);
        fullScreenDialog = new Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        fullScreenDialog.setOnCancelListener(dialog -> disableFullscreen()); // the back key
        fullscreenImagePlayer.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        currentOrientation = this.getResources().getConfiguration().orientation;
        handleOrientation();
    }


    public void onDlMenuClick(View v) {
        PopupMenu popupMenu = new PopupMenu(StorageBrowserActivity.this, v, Gravity.BOTTOM | Gravity.START);
        popupMenu.setForceShowIcon(true);
        popupMenu.setOnMenuItemClickListener(dlMenuItemClickListener);
        popupMenu.inflate(R.menu.dl_menu);
        popupMenu.show();
    }

    public void onDelBtnClick(View v) {
        ArrayList<GoMediaFile> selectedFiles = fileListAdapter.getSelectedItems();
        ArrayList<Integer> posList = new ArrayList<>();
        for (GoMediaFile file : selectedFiles) {
            posList.add(goMediaFiles.indexOf(file));
        }
        posList.sort(Collections.reverseOrder());

        AlertDialog alert = new AlertDialog.Builder(StorageBrowserActivity.this).setTitle(getResources().getString(R.string.str_Delete_file)).setMessage(String.format(getResources().getString(R.string.str_sure_delete), selectedFiles.size() + getResources().getString(R.string._files))).setPositiveButton(getResources().getString(R.string.str_Yes), (dialog, which) -> {
            for (int pos : posList) {
                deleteFile(pos);
            }
        }).setNegativeButton(getResources().getString(R.string.str_Cancel), null).create();
        alert.show();
    }

    @SuppressLint("NonConstantResourceId")
    private final PopupMenu.OnMenuItemClickListener dlMenuItemClickListener = item -> {
        if (item.hasSubMenu()) return true;

        switch (item.getItemId()) {
            case R.id.dl_menu_dl:
                if (player != null && isPlaying()) player.stop();

                // download selected files
                isLrvDownload = false;
                ArrayList<GoMediaFile> selectedFiles = fileListAdapter.getSelectedItems();

                downloadFiles(false, selectedFiles);
                break;
            case R.id.dl_menu_dl_lrv:
                if (player != null && isPlaying()) player.stop();

                // download selected LRV files
                isLrvDownload = true;
                ArrayList<GoMediaFile> selectedLrvFiles = fileListAdapter.getSelectedItems();

                downloadFiles(true, selectedLrvFiles);
                break;
        }

        return true;
    };

    @Override
    protected void onPause() {
        super.onPause();

        destroyPlayer();

        if (isFullscreen) disableFullscreen();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (focusedDevice != null) focusedDevice.setDataListener(this, null);
        cancelDownload();
        if (client != null) client.dispatcher().cancelAll();
    }
    //endregion

    //region Fullscreen implementation
    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        currentOrientation = newConfig.orientation;
        handleOrientation();
    }

    private void handleOrientation() {
        if (mediaFrame == null) return;
        if (currentOrientation == Configuration.ORIENTATION_LANDSCAPE) {
            mediaFrame.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 2.0f));

            if (isPlaying() && !isFullscreen) {
                enableFullscreen();
            }
        } else if (currentOrientation == Configuration.ORIENTATION_PORTRAIT) {
            mediaFrame.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1.0f));

            if (isFullscreen) disableFullscreen();
        }
    }

    /** Turns the picture too, which also works while the phone is locked to portrait. */
    private void enableFullscreenByButton() {
        if (player == null) return;
        VideoSize size = player.getVideoSize();
        if (size.width >= size.height) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        enableFullscreen();
    }

    private void enableFullscreen() {
        isFullscreen = true;
        // Each view shows its own button: "enter" here, "leave" in fullscreen
        playerView.setFullscreenButtonState(false);
        fullscreenPlayerView.setFullscreenButtonState(true);

        if (fullscreenImagePlayer.getParent() != null)
            ((ViewGroup) fullscreenImagePlayer.getParent()).removeAllViews();
        else if (fullscreenPlayerView.getParent() != null)
            ((ViewGroup) fullscreenPlayerView.getParent()).removeAllViews();

        if (imagePlayer.getVisibility() == View.VISIBLE) {
            fullscreenImagePlayer.setImageBitmap(currentBitmap);
            fullScreenDialog.addContentView(fullscreenImagePlayer, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } else {
            PlayerView.switchTargetView(player, playerView, fullscreenPlayerView);
            fullScreenDialog.addContentView(fullscreenPlayerView, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        fullScreenDialog.show();
    }

    private void disableFullscreen() {
        isFullscreen = false;
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        PlayerView.switchTargetView(player, fullscreenPlayerView, playerView);
        fullScreenDialog.dismiss();
    }

    public void onImgClick(View v) {
        Date now = new Date();
        if ((now.getTime() - lastImgClick.getTime()) < 200) {
            if (!isFullscreen) enableFullscreen();
            else disableFullscreen();
        }
        lastImgClick = new Date();
    }

    private boolean isPlaying() {
        return (player != null && (player.isPlaying() || player.isLoading())) | imagePlayer.getVisibility() == View.VISIBLE;
    }
    //endregion

    //region ContextMenu
    @Override
    public void onCreateContextMenu(ContextMenu menu, View v, ContextMenu.ContextMenuInfo menuInfo) {
        super.onCreateContextMenu(menu, v, menuInfo);
        AdapterView.AdapterContextMenuInfo info = (AdapterView.AdapterContextMenuInfo) menuInfo;
        int pos = info.position;

        menu.setHeaderTitle(getResources().getString(R.string.str_File_options));
        // add menu items
        menu.add(pos, 1, 0, getResources().getString(R.string.str_Download));
        if (goMediaFiles.get(pos).hasLrv) {
            menu.add(pos, 2, 0, getResources().getString(R.string.str_Download_LRV));
        }
        if (fileListAdapter.getSelectedItems().size() > 0) {
            menu.add(pos, 3, 0, getResources().getString(R.string.str_dl_selection));
            menu.add(pos, 4, 0, getResources().getString(R.string.str_dl_selection_lrv));
        }
        menu.add(pos, 0, 0, getResources().getString(R.string.str_Delete));
    }

    @Override
    public boolean onContextItemSelected(MenuItem item) {
        int pos = item.getGroupId();

        switch (item.getItemId()) {
            case 0:
                // delete file
                AlertDialog alert = new AlertDialog.Builder(StorageBrowserActivity.this).setTitle(getResources().getString(R.string.str_Delete_file)).setMessage(String.format(getResources().getString(R.string.str_sure_delete), goMediaFiles.get(pos).fileName)).setPositiveButton(getResources().getString(R.string.str_Yes), (dialog, which) -> deleteFile(pos)).create();
                alert.show();
                break;
            case 1:
                if (player != null && isPlaying()) player.stop();

                // download file
                isLrvDownload = false;
                ArrayList<GoMediaFile> files = new ArrayList<>();
                files.add(goMediaFiles.get(pos));
                downloadFiles(false, files);
                break;
            case 2:
                if (player != null && isPlaying()) player.stop();

                // download LRV
                isLrvDownload = true;
                ArrayList<GoMediaFile> lrvFiles = new ArrayList<>();
                lrvFiles.add(goMediaFiles.get(pos));
                downloadFiles(true, lrvFiles);
                break;
            case 3:
                if (player != null && isPlaying()) player.stop();

                // download selected files
                isLrvDownload = false;
                ArrayList<GoMediaFile> selectedFiles = fileListAdapter.getSelectedItems();

                downloadFiles(false, selectedFiles);
                break;
            case 4:
                if (player != null && isPlaying()) player.stop();

                // download selected LRV files
                isLrvDownload = true;
                ArrayList<GoMediaFile> selectedLrvFiles = fileListAdapter.getSelectedItems();

                downloadFiles(true, selectedLrvFiles);
                break;
        }

        return true;
    }
    //endregion

    //region Media functions
    private void getThumbNailsAsync() {
        for (GoMediaFile file : goMediaFiles) {
            Request request = new Request.Builder().url(file.thumbNail_path).build();

            // OkHttp has its own queue and runs only a few at a time
            client.newCall(request).enqueue(new Callback() {
                @Override
                public void onFailure(@NonNull Call call, @NonNull IOException e) {
                    if (!call.isCanceled()) Log.e("getThumbNailsAsync", "GET '" + call.request().url() + "' failed!", e);
                }

                @Override
                public void onResponse(@NonNull Call call, @NonNull Response response) {
                    try (Response r = response) {
                        if (r.isSuccessful()) {
                            file.thumbNail = BitmapFactory.decodeStream(r.body().byteStream());
                            runOnUiThread(() -> fileListAdapter.notifyDataSetChanged());
                        } else {
                            Log.e("getThumbNailsAsync", "GET '" + call.request().url() + "' not successful! Response code: " + r.code());
                        }
                    }
                }
            });
        }
    }

    private AlertDialog buildDownloadDialog() {
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        progressBar.setLayoutParams(lp);
        int pxFromDp = (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 25, getResources().getDisplayMetrics());
        progressBar.setPadding(pxFromDp, 0, pxFromDp, 0);

        return new AlertDialog.Builder(StorageBrowserActivity.this).setTitle(getResources().getString(R.string.str_Downloading)).setMessage(getResources().getString(R.string.str_wait_dl_complete)).setView(progressBar).setNegativeButton(getResources().getString(R.string.str_Cancel), (dialog, which) -> cancelDownload()).setCancelable(false).create();
    }

    private static final class DlInfo {
        public String Url;
        public String FileName;
        public String MimeType;
        public long FileSize;

        public DlInfo(String url, String fileName, String mimeType, long fileSize) {
            Url = url;
            FileName = fileName;
            MimeType = mimeType;
            FileSize = fileSize;
        }
    }

    private long multiDlSize = 0;
    private long multiDlDoneSize = 0;
    private boolean isLrvDownload = false;

    private void downloadFiles(boolean lrv, ArrayList<GoMediaFile> files) {
        if (!hasExtStoragePermissions()) {
            Toast.makeText(StorageBrowserActivity.this, getResources().getString(R.string.str_need_permissions), Toast.LENGTH_SHORT).show();
            requestIOPermissions();
            return;
        }

        ArrayList<DlInfo> dlInfos = files.stream().flatMap(file -> getFileDlInfo(lrv, file).stream()).collect(Collectors.toCollection(ArrayList::new));
        if (dlInfos.isEmpty()) return;

        focusedDevice.requestSetTurboActive(true);
        ((MyApplication) getApplication()).setTransferRunning(true);

        isLrvDownload = lrv;
        dlCancelled = false;
        dlTotalCount = dlInfos.size();
        multiDlSize = lrv ? dlTotalCount : dlInfos.stream().mapToLong(dlInfo -> dlInfo.FileSize).sum();
        dlCompleteCount = 0;
        multiDlDoneSize = 0;

        dlDialog = buildDownloadDialog();
        dlDialog.show();

        new Thread(() -> {
            for (int i = 0; i < dlInfos.size() && !dlCancelled; i++) {
                DlInfo dlInfo = dlInfos.get(i);
                try {
                    if (downloadFile(dlInfo)) dlCompleteCount++;
                } catch (Exception e) {
                    if (!dlCancelled) Log.e("dlFile", "File '" + dlInfo.FileName + "' download error!", e);
                }
                multiDlDoneSize += dlInfo.FileSize;
                if (isLrvDownload) progressBar.setProgress(100 * (i + 1) / dlInfos.size());
            }
            runOnUiThread(this::finishDownload);
        }).start();
    }

    /** Runs once after every download, whether it worked, failed or was cancelled. */
    private void finishDownload() {
        currentDownload = null;
        ((MyApplication) getApplication()).setTransferRunning(false);
        focusedDevice.requestSetTurboActive(false);
        if (isDestroyed()) return;

        progressBar.setProgress(0);
        if (dlDialog != null) dlDialog.dismiss();
        updateList();
        if (dlCancelled) return;

        String text = getResources().getString(R.string.str_dl_completed);
        if (dlCompleteCount < dlTotalCount) text = text + " (" + dlCompleteCount + "/" + dlTotalCount + ")";
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    /** Saves one file. An incomplete one is removed again. */
    private boolean downloadFile(DlInfo dlInfo) throws IOException {
        Log.d("HTTP GET", dlInfo.Url);
        Call call = client.newCall(new Request.Builder().url(dlInfo.Url).build());
        currentDownload = call;
        if (dlCancelled) return false;

        try (Response response = call.execute()) {
            if (!response.isSuccessful()) {
                Log.e("downloadFile", "GET '" + dlInfo.Url + "' not successful!");
                return false;
            }

            File file = unusedFile(dlInfo.FileName);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                if (!baseDir.exists() && !baseDir.mkdir()) {
                    Log.e("dlFile", "Could not create directory '" + baseDir.getPath() + "'!");
                    return false;
                }
                try (OutputStream out = new FileOutputStream(file)) {
                    copy(response.body().byteStream(), out);
                    return true;
                } catch (IOException e) {
                    if (file.delete()) showIncompleteDeleted(file.getName());
                    throw e;
                }
            }

            if (dlInfo.MimeType == null) {
                Log.e("dlFile", "Mime type for file '" + file.getName() + "' unknown!");
                return false;
            }

            ContentResolver contentResolver = getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, file.getName());
            values.put(MediaStore.MediaColumns.MIME_TYPE, dlInfo.MimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DCIM + MY_DIR);

            values.put(MediaStore.MediaColumns.IS_PENDING, 1); // hidden until complete; Android removes it if the app is ended

            Uri fileUri = null;
            if (dlInfo.MimeType.contains("image")) {
                fileUri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            } else if (dlInfo.MimeType.contains("video")) {
                fileUri = contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values);
            }
            if (fileUri == null) {
                Log.e("dlFile", "File uri for file '" + file.getName() + "' unknown!");
                return false;
            }

            try {
                try (OutputStream out = contentResolver.openOutputStream(fileUri)) {
                    if (out == null) throw new IOException("Can't write " + fileUri);
                    copy(response.body().byteStream(), out);
                }
                ContentValues complete = new ContentValues();
                complete.put(MediaStore.MediaColumns.IS_PENDING, 0);
                if (contentResolver.update(fileUri, complete, null, null) == 0) throw new IOException("Can't publish " + fileUri);
                return true;
            } catch (IOException | RuntimeException e) {
                if (contentResolver.delete(fileUri, null, null) > 0) showIncompleteDeleted(file.getName());
                throw e;
            }
        }
    }

    private void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        out.flush();
    }

    private File unusedFile(String cameraFileName) throws IOException {
        String name = focusedDevice.btDeviceName + "_" + cameraFileName;
        int dot = name.lastIndexOf('.');
        if (dot < 0) dot = name.length();

        File file = new File(baseDir, name);
        for (int i = 1; file.exists(); i++) {
            if (i >= 10000) throw new IOException("Too many files named " + name);
            file = new File(baseDir, name.substring(0, dot) + "(" + i + ")" + name.substring(dot));
        }
        return file;
    }

    private void showIncompleteDeleted(String fileName) {
        runOnUiThread(() -> Toast.makeText(this, String.format(getResources().getString(R.string.str_incompletely_file_deleted), fileName), Toast.LENGTH_SHORT).show());
    }

    private ArrayList<DlInfo> getFileDlInfo(boolean lrv, GoMediaFile file) {
        ArrayList<DlInfo> dlInfos = new ArrayList<>();
        String firstUrl = lrv && file.lrvUrl != null ? file.lrvUrl : file.url;
        long size = lrv ? 1 : file.fileByteSize;

        if (file.isGroup) {
            String directoryUrl = file.url.substring(0, file.url.length() - file.fileName.length());
            for (String name : groupMembers(file)) dlInfos.add(new DlInfo(directoryUrl + name, name, file.mimeType, size));
        }
        if (dlInfos.isEmpty()) {
            // Under its own name, or the list would show the original as downloaded
            String name = firstUrl.equals(file.url) ? file.fileName : file.fileName.replaceFirst("(\\.[^.]*)?$", "_LRV$1");
            dlInfos.add(new DlInfo(firstUrl, name, file.mimeType, size));
        }

        return dlInfos;
    }

    private static List<String> groupMembers(GoMediaFile file) {
        return GroupFiles.names(file.fileName, Integer.parseInt(file.groupBegin), Integer.parseInt(file.groupLast));
    }

    private void cancelDownload() {
        dlCancelled = true;
        Call call = currentDownload;
        if (call != null) call.cancel();
    }

    final ProgressListener progressListener = (bytesRead, contentLength, done) -> {
        if (progressBar != null && !isLrvDownload) {
            float percentDone = ((float) (multiDlDoneSize + bytesRead) / multiDlSize * 100);
            progressBar.setProgress((int) percentDone);
        }
    };

    private void deleteFile(int pos) {
        if (player != null) player.stop();

        final GoMediaFile goMediaFile = goMediaFiles.get(pos);
        final String firstPath = goMediaFile.url.substring(33); // directory/name
        final String deleteUrl = focusedDevice.modelID >= GoProDevice.HERO9_BLACK
                ? "http://10.5.5.9:8080/gopro/media/delete/file?path="
                : "http://10.5.5.9/gp/gpControl/command/storage/delete?p=";

        ArrayList<String> fileDelCmds = new ArrayList<>();

        if (goMediaFile.isGroup) {
            String directory = firstPath.substring(0, firstPath.length() - goMediaFile.fileName.length());
            for (String name : groupMembers(goMediaFile)) fileDelCmds.add(deleteUrl + directory + name);

            if (fileDelCmds.isEmpty()) {
                // Better delete nothing than the photos of another group
                Log.e("delFile", "File name '" + goMediaFile.fileName + "' doesn't fit group " + goMediaFile.groupBegin + "-" + goMediaFile.groupLast);
                Toast.makeText(this, getResources().getString(R.string.str_something_wrong), Toast.LENGTH_SHORT).show();
                return;
            }
        } else {
            fileDelCmds.add(deleteUrl + firstPath);
        }

        for (int i = 0; i < fileDelCmds.size(); i++) {
            String fileDelCmd = fileDelCmds.get(i);

            Request request = new Request.Builder().url(fileDelCmd).build();

            final int finalI = i;
            client.newCall(request).enqueue(new Callback() {
                @Override
                public void onFailure(@NonNull Call call, @NonNull IOException e) {
                    Log.e("deleteFile", "GET '" + call.request().url() + "' failed!");
                    runOnUiThread(() -> Toast.makeText(StorageBrowserActivity.this, getResources().getString(R.string.str_something_wrong), Toast.LENGTH_SHORT).show());
                    e.printStackTrace();
                }

                @Override
                public void onResponse(@NonNull Call call, @NonNull Response response) {
                    if (!response.isSuccessful()) {
                        Log.e("deleteFile", "GET '" + call.request().url() + "' not successful!");
                        runOnUiThread(() -> Toast.makeText(StorageBrowserActivity.this, getResources().getString(R.string.str_something_wrong), Toast.LENGTH_SHORT).show());
                    } else {
                        if (finalI == 0) runOnUiThread(() -> {
                            goMediaFiles.remove(goMediaFile);
                            updateList();
                        });
                    }
                    response.close();
                }
            });
        }
    }

    private void updateList() {
        runOnUiThread(() -> {
            ArrayList<GoMediaFile> _goMediaFiles = new ArrayList<>(goMediaFiles);

            for (GoMediaFile file : _goMediaFiles) {
                String fileName = focusedDevice.btDeviceName + "_" + file.fileName;
                File testFile = new File(baseDir, fileName);
                file.alreadyDownloaded = baseDir.exists() && testFile.exists();
            }

            fileListAdapter.setNotifyOnChange(false);
            fileListAdapter.clear();
            fileListAdapter.addAll(_goMediaFiles);
            fileListAdapter.notifyDataSetChanged();
            goMediaFiles = new ArrayList<>(_goMediaFiles);
        });
    }
    //endregion

    //region okHttp
    private static class ProgressResponseBody extends ResponseBody {

        private final ResponseBody responseBody;
        private final ProgressListener progressListener;
        private BufferedSource bufferedSource;

        ProgressResponseBody(ResponseBody responseBody, ProgressListener progressListener) {
            this.responseBody = responseBody;
            this.progressListener = progressListener;
        }

        @Override
        public MediaType contentType() {
            return responseBody.contentType();
        }

        @Override
        public long contentLength() {
            return responseBody.contentLength();
        }

        @NonNull
        @Override
        public BufferedSource source() {
            if (bufferedSource == null) {
                bufferedSource = Okio.buffer(source(responseBody.source()));
            }
            return bufferedSource;
        }

        private Source source(Source source) {
            return new ForwardingSource(source) {
                long totalBytesRead = 0L;

                @Override
                public long read(@NonNull Buffer sink, long byteCount) throws IOException {
                    long bytesRead = super.read(sink, byteCount);
                    totalBytesRead += bytesRead != -1 ? bytesRead : 0;
                    progressListener.update(totalBytesRead, responseBody.contentLength(), bytesRead == -1);
                    return bytesRead;
                }
            };
        }
    }

    interface ProgressListener {
        void update(long bytesRead, long contentLength, boolean done);
    }
    //endregion

    //region Player
    private void createPlayer() {
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder().setPrioritizeTimeOverSizeThresholds(true).setBufferDurationsMs(minBufferMs, 30000, bufferForPlaybackMs, bufferForPlaybackAfterRebufferMs).build();

        TrackSelector trackSelector = new DefaultTrackSelector(this);

        player = new ExoPlayer.Builder(this).setTrackSelector(trackSelector).setLoadControl(loadControl).build();

        playerView.setPlayer(player);
        player.addListener(playerListener);
        player.setPlayWhenReady(true);
        player.prepare();

        imagePlayer.setVisibility(View.INVISIBLE);
        playerView.setVisibility(View.VISIBLE);

        playerView.requestFocus();
    }

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onPlaybackStateChanged(int playbackState) {
            Player.Listener.super.onPlaybackStateChanged(playbackState);
            switch (playbackState) {
                case Player.STATE_IDLE:
                case Player.STATE_READY:
                    break;
                case Player.STATE_BUFFERING:
                    if (currentOrientation == Configuration.ORIENTATION_LANDSCAPE && !isFullscreen) {
                        enableFullscreen();
                    }
                    break;
                case Player.STATE_ENDED:
                    if (isFullscreen) disableFullscreen();
                    break;
            }
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            Player.Listener.super.onPlayerError(error);
            Log.e("onPlayerError", error.getMessage() + "\n" + error.getCause());
        }
    };

    private void destroyPlayer() {
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
    }
    //endregion

    //region Permissions
    private boolean hasExtStoragePermissions() {
        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.S_V2) return true;

        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.Q)
            return ActivityCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;

        return (ActivityCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) && ActivityCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestIOPermissions() {
        String[] permissions = {Manifest.permission.WRITE_EXTERNAL_STORAGE, Manifest.permission.READ_EXTERNAL_STORAGE};
        ActivityCompat.requestPermissions(StorageBrowserActivity.this, permissions, 1);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);

        if (requestCode == 1) {
            for (int i = 0; i < permissions.length; i++) {
                String permission = permissions[i];
                int grantResult = grantResults[i];

                switch (permission) {
                    case Manifest.permission.WRITE_EXTERNAL_STORAGE:
                        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q && grantResult != PackageManager.PERMISSION_GRANTED)
                            ActivityCompat.requestPermissions(StorageBrowserActivity.this, new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1);
                        break;
                    case Manifest.permission.READ_EXTERNAL_STORAGE:
                        if (grantResult != PackageManager.PERMISSION_GRANTED)
                            ActivityCompat.requestPermissions(StorageBrowserActivity.this, new String[]{Manifest.permission.READ_EXTERNAL_STORAGE}, 1);
                        break;
                }
            }
        }
    }
    //endregion
}