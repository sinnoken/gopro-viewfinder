package com.sepp89117.goeasypro_android.gopro;

import static com.sepp89117.goeasypro_android.MyApplication.getReadableFileSize;
import static com.sepp89117.goeasypro_android.gopro.GoProProtocol.packetizeMessage;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Application;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.res.Resources;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.Pair;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;

import com.google.protobuf.InvalidProtocolBufferException;
import com.sepp89117.goeasypro_android.MyApplication;
import com.sepp89117.goeasypro_android.R;
import com.sepp89117.goeasypro_android.helpers.GattOperationQueue.GattHelper;
import com.sepp89117.goeasypro_android.helpers.ShutterLog;
import com.sepp89117.goeasypro_android.helpers.WiFiHelper;

import java.io.ByteArrayInputStream;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.Timer;
import java.util.TimerTask;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.GZIPInputStream;

@SuppressLint("MissingPermission")
public class GoProDevice {
    //region BT connection stats
    public static final int BT_NOT_CONNECTED = 0;
    public static final int BT_CONNECTING = 1;
    public static final int BT_FETCHING_DATA = 2;
    public static final int BT_CONNECTED = 3;
    //endregion

    public static final int UNK_MODEL = 0;
    public static final int FUSION = 23;
    public static final int HERO2018 = 34;
    public static final int HERO8_BLACK = 50;
    public static final int HERO_MAX = 51;
    public static final int HERO9_BLACK = 55;
    public static final int HERO11_BLACK = 58;
    public static final int HERO12_BLACK = 62;

    private static final Map<String, byte[]> presetCmds = new HashMap<>();

    //region model depending strings
    private final static String streamStart_query_v1 = "http://10.5.5.9/gp/gpControl/execute?p1=gpStream&a1=proto_v2&c1=restart"; // -Hero 7 TODO ?
    private final static String streamStart_query_v2 = "http://10.5.5.9/gp/gpControl/execute?p1=gpStream&c1=restart"; // Hero 8 TODO and Max ?
    private final static String streamStart_query_v3 = "http://10.5.5.9:8080/gopro/camera/stream/start"; // Hero 9+

    private final static String streamStop_query_v1 = "http://10.5.5.9/gp/gpControl/execute?p1=gpStream&c1=stop";
    private final static String streamStop_query_v2 = "http://10.5.5.9:8080/gopro/camera/stream/stop";

    private final static String mediaList_query_v1 = "http://10.5.5.9/gp/gpMediaList"; // -Hero 8 TODO and Max ?
    private final static String mediaList_query_v2 = "http://10.5.5.9:8080/gopro/media/list"; // TODO Hero 9+ ? //On Hero 10 - Firmware 1.20 it doesn't work -> updated to 1.50 and it works

    private final static String thumbNail_query_v1 = "http://10.5.5.9/gp/gpMediaMetadata?p="; // -Hero 8 TODO and Max ?
    private final static String thumbNail_query_v2 = "http://10.5.5.9:8080/gopro/media/thumbnail?path="; // TODO Hero 9+ ?

    private final static String keepAlive_v1 = "_GPHD_:0:0:2:0.000000\n"; // -Hero 7 TODO ?
    private final static String keepAlive_v2 = "_GPHD_:1:0:2:0.000000\n"; // Hero 8+
    //endregion

    //region BT UUIDs
    // Custom GoPro services
    private final static String wifiServiceUUID = "b5f90001-aa8d-11e3-9046-0002a5d5c51b";    // GoPro WiFi Access Point
    private final static String controlServiceUUID = "0000fea6-0000-1000-8000-00805f9b34fb"; // Cam control service
    // Standard services
    private final static String defInfoUUID = "0000180a-0000-1000-8000-00805f9b34fb";  // Device information
    // Custom GoPro characteristics
    private final static String wifiSsidUUID = "b5f90002-aa8d-11e3-9046-0002a5d5c51b";      // Wifi [READ | WRITE]
    private final static String wifiPwUUID = "b5f90003-aa8d-11e3-9046-0002a5d5c51b";        // Wifi [READ | WRITE]
    private final static String wifiStateUUID = "b5f90005-aa8d-11e3-9046-0002a5d5c51b";        // Wifi [READ | INDICATE]
    private final static String commandUUID = "b5f90072-aa8d-11e3-9046-0002a5d5c51b";       // Command [WRITE]
    private final static String commandRespUUID = "b5f90073-aa8d-11e3-9046-0002a5d5c51b";   // Command response [NOTIFY]
    private final static String settingsUUID = "b5f90074-aa8d-11e3-9046-0002a5d5c51b";      // Settings [WRITE]
    private final static String settingsRespUUID = "b5f90075-aa8d-11e3-9046-0002a5d5c51b";  // Settings response [NOTIFY]
    private final static String queryUUID = "b5f90076-aa8d-11e3-9046-0002a5d5c51b";         // Query [WRITE]
    private final static String queryRespUUID = "b5f90077-aa8d-11e3-9046-0002a5d5c51b";     // Query response [NOTIFY]
    private final static String nwManUUID = "b5f90090-aa8d-11e3-9046-0002a5d5c51b";     // Query [WRITE]
    private final static String nwManCmdUUID = "b5f90091-aa8d-11e3-9046-0002a5d5c51b";     // Query [WRITE]
    private final static String nwManRespUUID = "b5f90092-aa8d-11e3-9046-0002a5d5c51b";     // Query response [NOTIFY]
    // Standard characteristics
    private final static String modelNoUUID = "00002a24-0000-1000-8000-00805f9b34fb";   // Model number
    //endregion

    // region protobuf IDs
    private static final int[] featureIDs = {
            0x02 /* NETWORK_MANAGEMENT */,
            0xF1 /* COMMAND */,
            0xF3 /* SETTING */,
            0xF5 /* QUERY */
    };
    private static final int[][] actionIDs = {
            /* NETWORK_MANAGEMENT */
            {
                    0x02 /* SCAN_WIFI_NETWORKS */,
                    0x03 /* GET_AP_ENTRIES */,
                    0x04 /* REQUEST_WIFI_CONNECT */,
                    0x05 /* REQUEST_WIFI_CONNECT_NEW */,
                    0x0B /* NOTIF_START_SCAN */,
                    0x0C /* NOTIF_PROVIS_STATE */,
                    0x65 /* REQUEST_COHN_SETTING */,
                    0x66 /* REQUEST_CLEAR_COHN_CERT */,
                    0x67 /* REQUEST_CREATE_COHN_CERT */,
                    0x6E /* REQUEST_GET_COHN_CERT */,
                    0x6F /* REQUEST_GET_COHN_STATUS */,
                    0x78 /* RELEASE_NETWORK */,
                    0x82 /* SCAN_WIFI_NETWORKS_RSP */,
                    0x83 /* GET_AP_ENTRIES_RSP */,
                    0x84 /* REQUEST_WIFI_CONNECT_RSP */,
                    0x85 /* REQUEST_WIFI_CONNECT_NEW_RSP */,
                    0xE5 /* RESPONSE_COHN_SETTING */,
                    0xE6 /* RESPONSE_CLEAR_COHN_CERT */,
                    0xE7 /* RESPONSE_CREATE_COHN_CERT */,
                    0xEE /* RESPONSE_GET_COHN_CERT */,
                    0xEF /* RESPONSE_GET_COHN_STATUS */,
                    0xF8 /* RELEASE_NETWORK_RSP */
            },

            /* COMMAND */
            {
                    0x69 /* SET_CAMERA_CONTROL */,
                    0x6B /* SET_TURBO_MODE */,
                    0x79 /* SET_LIVESTREAM_MODE */,
                    0xE9 /* SET_CAMERA_CONTROL_RSP */,
                    0xEB /* SET_TURBO_MODE_RSP */,
                    0xF9 /* SET_LIVESTREAM_MODE_RSP */
            },

            /* SETTING */
            {
            },

            /* QUERY */
            {
                    0x64 /* REQUEST_PRESET_UPDATE_CUSTOM */,
                    0x6D /* REQUEST_GET_LAST_MEDIA */,
                    0x72 /* GET_PRESET_STATUS */,
                    0x74 /* GET_LIVESTREAM_STATUS */,
                    0xE4 /* RESPONSE_PRESET_UPDATE_CUSTOM */,
                    0xED /* RESPONSE_GET_LAST_MEDIA */,
                    0xF2 /* GET_PRESET_STATUS_RSP */,
                    0xF3 /* PRESET_MODIFIED_NOTIFICATION */,
                    0xF4 /* LIVESTREAM_STATUS_RSP */,
                    0xF5 /* LIVESTREAM_STATUS_NOTIF */
            }
    };
    // endregion

    private final Context _context;
    private final Resources res;

    private final SharedPreferences sharedPreferences;

    private Timer actionTimer = new Timer();

    // Initialize GattHelper with 100 ms delay and 5-second timeout
    private GattHelper gattHelper;

    private final BluetoothDevice bluetoothDevice;
    private volatile BluetoothGatt bluetoothGatt;
    public boolean btPaired = false;
    public int btConnectionStage = BT_NOT_CONNECTED;
    public String btDeviceName;
    public String displayName;
    public String btMacAddress;
    public String modelName;
    public int modelID = UNK_MODEL;
    public String boardType = "";
    public String fwVersion = "";
    public String serialNumber = "";

    public GoPreset preset;
    public GoProtoPreset protoPreset = null;
    public GoMode mode;

    public int remainingBatteryPercent = 0;
    /** The camera has told its battery level; 0 then means that it runs on USB without a battery. */
    public boolean batteryKnown = false;
    /** Null until the camera tells whether it has a battery in it. */
    private volatile Boolean batteryPresent = null;
    public String remainingMemory;
    /** Recording time left on the card with the current settings, -1 while unknown. */
    public int remainingVideoSeconds = -1;
    /** Length of the running recording, 0 while there is none. */
    public volatile int recordingSeconds = 0;
    private boolean autoValueUpdatesRegistered = false;
    public int btRssi = 0;
    private Date lastKeepAlive = new Date();
    /** 3 s from HERO9 on, as GoPro recommends and its own SDK does. */
    private int keepAliveInterval = 60000; // ms
    private Date lastOtherQueries = new Date();
    private Date lastMemoryQuery = new Date();
    private Date lastBatteryRead = new Date();
    private Date lastSettingUpdate = new Date();
    private BluetoothGattCharacteristic wifiSsidCharacteristic = null; // 0x0022
    private BluetoothGattCharacteristic wifiPwCharacteristic = null; // 0x0024
    private BluetoothGattCharacteristic wifiStateCharacteristic = null;
    private BluetoothGattCharacteristic commandCharacteristic = null; // 0x002e
    private BluetoothGattCharacteristic commandRespCharacteristic = null; // 0x0030
    private BluetoothGattCharacteristic settingsCharacteristic = null;
    private BluetoothGattCharacteristic settingsRespCharacteristic = null;
    private BluetoothGattCharacteristic queryCharacteristic = null;
    private BluetoothGattCharacteristic queryRespCharacteristic = null;
    private BluetoothGattCharacteristic modelNoCharacteristic = null;
    private BluetoothGattCharacteristic nwManCmdCharacteristic = null;
    private BluetoothGattCharacteristic nwManRespCharacteristic = null;
    private int registerForAutoValueUpdatesCounter = 0;
    private final ResponseAssembler responseAssembler = new ResponseAssembler();
    private boolean communicationInitiated = false;
    public boolean camBtAvailable = false;
    public boolean isBusy = false;
    public boolean isRecording = false;
    public boolean isCharging = false;
    /** False while the camera says that it gives no preview, e.g. a HERO10 during a recording. A HERO12 does give one. */
    public volatile boolean previewAvailable = true;
    private volatile boolean encodingKnown = false;
    private volatile boolean encoding = false;
    public boolean isHot = false;
    public boolean isCold = false;
    public boolean firmwareChecked = false;
    public boolean providesAvailableOptions = true;
    private final Application _application;
    public volatile ArrayList<GoSetting> goSettings = new ArrayList<>();
    private ArrayList<Pair<Integer, Integer>> availableSettingsOptions = null;
    ArrayList<GoProtoPreset> goProtoPresets = new ArrayList<>();
    private boolean autoOffDisableAsked = false;
    // Parts of a message that the camera doesn't answer, because more parts follow
    private final Set<byte[]> partsWithoutAnswer = Collections.synchronizedSet(Collections.newSetFromMap(new IdentityHashMap<>()));
    public Calendar deviceTime;
    public boolean shouldNotBeReconnected = false;
    public boolean isPreviewStreaming = false;

    // Used to suppress "unexpected disconnect" notifications for user/app initiated disconnects.
    private boolean expectedDisconnect = false;

    //Wifi
    private WiFiHelper wiFiHelper = null;
    public static final String goProIp = "10.5.5.9";
    public Integer wifiApState = -1;
    public String wifiSSID = "";
    public String wifiPSK = "";
    public String wifiBSSID = "";
    public String startStream_query = "";
    public String stopStream_query = "";
    public String getMediaList_query = "";
    public String getThumbNail_query = "";
    public String keepAlive_msg = "";

    public NetworkManagement.EnumScanning scanningState = NetworkManagement.EnumScanning.SCANNING_UNKNOWN;
    public List<NetworkManagement.ResponseGetApEntries.ScanEntry> apEntries = new ArrayList<>();
    public LiveStreaming.NotifyLiveStreamStatus liveStreamStatus = new LiveStreaming.NotifyLiveStreamStatus();
    public NetworkManagement.EnumProvisioning provisioningState = NetworkManagement.EnumProvisioning.PROVISIONING_UNKNOWN;

    /** Only for {@link MyApplication#getOrCreateCamera}, so that there is one object per camera. */
    public GoProDevice(Application application, BluetoothDevice device) {
        _application = application;
        _context = application; // a camera lives longer than any screen
        res = _context.getResources();
        bluetoothDevice = device;
        btMacAddress = bluetoothDevice.getAddress();
        btDeviceName = bluetoothDevice.getName();
        sharedPreferences = _context.getSharedPreferences("GoProDevices", Context.MODE_PRIVATE);
        displayName = sharedPreferences.getString("display_name_" + btDeviceName, btDeviceName);
        modelName = res.getString(R.string.str_NC);
        remainingMemory = res.getString(R.string.str_NC);
        modelName = sharedPreferences.getString("model_name_" + btDeviceName, modelName);
        preset = new GoPreset(_context);
        mode = new GoMode(_context);

        presetCmds.put("standard", new byte[]{0x06, 0x40, 0x04, 0x00, 0x00, 0x00, 0x00});
        presetCmds.put("activity", new byte[]{0x06, 0x40, 0x04, 0x00, 0x00, 0x00, 0x01});
        presetCmds.put("cinematic", new byte[]{0x06, 0x40, 0x04, 0x00, 0x00, 0x00, 0x02});
        presetCmds.put("photo", new byte[]{0x06, 0x40, 0x04, 0x00, 0x01, 0x00, 0x00});
        presetCmds.put("liveBurst", new byte[]{0x06, 0x40, 0x04, 0x00, 0x01, 0x00, 0x01});
        presetCmds.put("burstPhoto", new byte[]{0x06, 0x40, 0x04, 0x00, 0x01, 0x00, 0x02});
        presetCmds.put("nightPhoto", new byte[]{0x06, 0x40, 0x04, 0x00, 0x01, 0x00, 0x03});
        presetCmds.put("timeWarp", new byte[]{0x06, 0x40, 0x04, 0x00, 0x02, 0x00, 0x00});
        presetCmds.put("timeLapse", new byte[]{0x06, 0x40, 0x04, 0x00, 0x02, 0x00, 0x01});
        presetCmds.put("nightLapse", new byte[]{0x06, 0x40, 0x04, 0x00, 0x02, 0x00, 0x02});
    }

    private void saveNewDisplayName(String newName) {
        displayName = newName;
        sharedPreferences.edit().putString("display_name_" + btDeviceName, displayName).apply();

        // Keep "connected cameras" notification up to date if the user renames a camera.
        com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);
    }

    public String getCurrentSettingsString() {
        if (hasProtoPresets() && protoPreset != null) {
            return protoPreset.getSettingsString();
        } else {
            String modeKind = mode.getKind();

            final String[] currentOptions = new String[3];
            goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 3).findFirst().ifPresent(goSetting -> currentOptions[1] = goSetting.getCurrentOptionName());
            goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 4).findFirst().ifPresent(goSetting -> currentOptions[2] = goSetting.getCurrentOptionName());

            if (modeKind.contains("Video")) {
                goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 2).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
            } else if (modeKind.contains("Photo")) {
                goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 17).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
            } else if (modeKind.contains("Lapse")) {
                goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 17).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
            } else if (modeKind.contains("Multi")) {
                goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 29).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
                if (currentOptions[0] == null || currentOptions[0].isEmpty())
                    goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 30).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
                if (currentOptions[0] == null || currentOptions[0].isEmpty())
                    goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 31).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
                if (currentOptions[0] == null || currentOptions[0].isEmpty())
                    goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 32).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
                if (currentOptions[0] == null || currentOptions[0].isEmpty())
                    goSettings.stream().filter(goSetting -> goSetting.getSettingId() == 28).findFirst().ifPresent(goSetting -> currentOptions[0] = goSetting.getCurrentOptionName());
            }

            final StringBuilder presetTitle = new StringBuilder();
            for (String option : currentOptions) {
                if (option != null && !option.isEmpty()) {
                    if (presetTitle.length() > 0)
                        presetTitle.append(" | ");

                    presetTitle.append(option);
                }
            }

            return presetTitle.toString();
        }
    }

    private final BluetoothGattCallback gattCallback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt _gatt, int status, int newState) {
            if (bluetoothGatt != null && _gatt != bluetoothGatt) return; // late event of a connection that was given up

            if (status == BluetoothGatt.GATT_SUCCESS) {
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    requestHighPriorityConnection();
                    btConnectionStage = BT_FETCHING_DATA;
                    notifyDataChanged();
                    // Update "connected cameras" notification.
                    com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);
                    _gatt.discoverServices();
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    Log.i("onConnectionStateChange", "Camera " + btDeviceName + " disconnected");
                    if (!expectedDisconnect) {
                        showToast(String.format(res.getString(R.string.str_cam_disconnected), displayName), Toast.LENGTH_SHORT);
                        // Per-camera disconnected notification.
                        String name = (displayName != null && !displayName.isEmpty()) ? displayName : btDeviceName;
                        String mac = (btMacAddress != null && !btMacAddress.isEmpty()) ? btMacAddress : bluetoothDevice.getAddress();
                        com.sepp89117.goeasypro_android.NotificationHelper.showDisconnectedNotification(_application, name == null ? _application.getString(R.string.str_camera_generic) : name, mac);
                    }
                    setDisconnected();
                    com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);
                }
            } else if (status == 19 /* Unknown Disconnect Error */) {
                // Per-camera disconnected notification.
                String name = (displayName != null && !displayName.isEmpty()) ? displayName : btDeviceName;
                String mac = (btMacAddress != null && !btMacAddress.isEmpty()) ? btMacAddress : bluetoothDevice.getAddress();
                com.sepp89117.goeasypro_android.NotificationHelper.showDisconnectedNotification(_application, name == null ? _application.getString(R.string.str_camera_generic) : name, mac);

                setDisconnected();
                com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);
            } else if (status == BluetoothGatt.GATT_CONNECTION_TIMEOUT) {
                showToast(res.getString(R.string.str_connection_timed_out), Toast.LENGTH_SHORT);
                setDisconnected();
                com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);
            } else if (status == BluetoothGatt.GATT_INSUFFICIENT_AUTHORIZATION) {
                // Per-camera disconnected notification.
                String name = (displayName != null && !displayName.isEmpty()) ? displayName : btDeviceName;
                String mac = (btMacAddress != null && !btMacAddress.isEmpty()) ? btMacAddress : bluetoothDevice.getAddress();
                com.sepp89117.goeasypro_android.NotificationHelper.showDisconnectedNotification(_application, name == null ? _application.getString(R.string.str_camera_generic) : name, mac);

                setDisconnected();
                com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);
            } else {
                Log.e("onConnectionStateChange", "Gatt connect not successful with status " + status);
                showToast(res.getString(R.string.str_gatt_connect_problem), Toast.LENGTH_SHORT);
                setDisconnected();
                com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);
            }
        }

        @SuppressLint("SuspiciousIndentation")
        @Override
        public void onServicesDiscovered(BluetoothGatt _gatt, int status) {
            if (bluetoothGatt != null && _gatt != bluetoothGatt) return;

            if (status == BluetoothGatt.GATT_SUCCESS) {
                if (connectBtCallback != null) connectBtCallback.onBtConnectionStateChange(true);

                List<BluetoothGattService> services = _gatt.getServices();

                for (BluetoothGattService service : services) {
                    List<BluetoothGattCharacteristic> characteristics = service.getCharacteristics();
                    String serviceUuid = service.getUuid().toString();

                    if (serviceUuid.equals(controlServiceUUID) || serviceUuid.equals(defInfoUUID) || serviceUuid.equals(wifiServiceUUID) || serviceUuid.equals(nwManUUID)) {
                        for (BluetoothGattCharacteristic characteristic : characteristics) {
                            String characteristicUuid = characteristic.getUuid().toString();

                            switch (characteristicUuid) {
                                case commandUUID:
                                    commandCharacteristic = characteristic;
                                    break;
                                case commandRespUUID:
                                    commandRespCharacteristic = characteristic;
                                    break;
                                case settingsUUID:
                                    settingsCharacteristic = characteristic;
                                    break;
                                case settingsRespUUID:
                                    settingsRespCharacteristic = characteristic;
                                    break;
                                case nwManCmdUUID:
                                    nwManCmdCharacteristic = characteristic;
                                    break;
                                case nwManRespUUID:
                                    nwManRespCharacteristic = characteristic;
                                    break;
                                case queryUUID:
                                    queryCharacteristic = characteristic;
                                    break;
                                case queryRespUUID:
                                    queryRespCharacteristic = characteristic;
                                    break;
                                case modelNoUUID:
                                    modelNoCharacteristic = characteristic;
                                    break;
                                case wifiSsidUUID:
                                    wifiSsidCharacteristic = characteristic;
                                    break;
                                case wifiPwUUID:
                                    wifiPwCharacteristic = characteristic;
                                    break;
                                case wifiStateUUID:
                                    wifiStateCharacteristic = characteristic;
                                    break;
                            }
                        }
                    }
                }

                if (btPaired) initCommunication();
            } else {
                Log.e("onServicesDiscovered", "onServicesDiscovered not successful with status " + status);
                showToast(res.getString(R.string.str_get_ble_services_problem), Toast.LENGTH_SHORT);
            }
        }

        // Deprecated
        @Override
        public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
            handleCharacteristicRead(characteristic, status);
        }

        @Override
        public void onCharacteristicRead(@NonNull BluetoothGatt gatt, @NonNull BluetoothGattCharacteristic characteristic, @NonNull byte[] value, int status) {
            handleCharacteristicRead(characteristic, status);
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
            boolean moreParts = partsWithoutAnswer.remove(characteristic.getValue());
            if ((moreParts || characteristic != settingsCharacteristic &&
                    characteristic != commandCharacteristic &&
                    characteristic != queryCharacteristic) &&
                    gattHelper != null) {
                // Writings on these characteristics are responded to. 'gattHelper.processNext()' is executed after parsing the response so as not to disturb the data reception.
                // So we only call 'gattHelper.processNext()' if another characteristic has been written to.
                gattHelper.processNext();
            }

            if (characteristic == wifiPwCharacteristic && status == BluetoothGatt.GATT_SUCCESS) {
                readWifiApSsid();
                wifiApOn();
            }
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic) {
            parseBtData(characteristic.getUuid().toString(), characteristic.getValue(), true);
            // 'gattHelper.processNext()' is executed after parsing the response so as not to disturb the data reception.
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor descriptor, int status) {
            if (gattHelper != null)
                gattHelper.processNext();

            if (status != BluetoothGatt.GATT_SUCCESS)
                Log.e("BLE", "onDescriptorWrite status " + status);
            else {
                // Characteristic notifications have been subscribed
                if (descriptor.getCharacteristic() == commandRespCharacteristic) {
                    sendBtPairComplete();
                    getHardwareInfo();
                    getUTCDateTime();
                } else if (descriptor.getCharacteristic() == queryRespCharacteristic) {
                    registerForAllStatusValueUpdates();
                    getLivestreamStatus();
                }
            }
        }

        @Override
        public void onReadRemoteRssi(BluetoothGatt gatt, int rssi, int status) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                btRssi = rssi;

                notifyDataChanged();
            } else {
                Log.e("BLE", "onReadRemoteRssi status " + status);
            }

            if (gattHelper != null)
                gattHelper.processNext();
        }
    };

    private void handleCharacteristicRead(@NonNull BluetoothGattCharacteristic characteristic, int status) {
        if (status == BluetoothGatt.GATT_SUCCESS) {
            parseBtData(characteristic.getUuid().toString(), characteristic.getValue(), false);
        } else if (status == BluetoothGatt.GATT_FAILURE) {
            Log.e("BLE", "onCharacteristicRead status GATT_FAILURE");
        } else if (status == BluetoothGatt.GATT_INSUFFICIENT_ENCRYPTION) {
            Log.e("BLE", "onCharacteristicRead status INSUFFICIENT_ENCRYPTION");
        } else {
            Log.e("BLE", "onCharacteristicRead status " + status);
        }

        if (gattHelper != null)
            gattHelper.processNext();
    }

    private void initCommunication() {
        if (!communicationInitiated && commandCharacteristic != null && commandRespCharacteristic != null && settingsCharacteristic != null && settingsRespCharacteristic != null && queryCharacteristic != null && queryRespCharacteristic != null && modelNoCharacteristic != null && wifiSsidCharacteristic != null && wifiPwCharacteristic != null && wifiStateCharacteristic != null && nwManRespCharacteristic != null) {
            communicationInitiated = true;

            startCrcNotification();
            startSrcNotification();
            startQrcNotification();
            startNmcNotification();

            readWifiApPw();
        }
    }

    private final Handler deviceTimeUpdateHandler = new Handler();
    Runnable timeUpdater = new Runnable() {
        @Override
        public void run() {
            deviceTime.add(Calendar.SECOND, 1);

            deviceTimeUpdateHandler.postDelayed(this, 1000);
        }
    };

    private void parseBtData(String characteristicUuid, byte[] valueBytes, boolean isCustomUuid) {
        if (isCustomUuid) { // onCharacteristicChanged
            byte[] message = responseAssembler.add(characteristicUuid, valueBytes);
            if (message != null) handlePackage(characteristicUuid, message);
        } else { // onCharacteristicRead
            switch (characteristicUuid) {
                case modelNoUUID:
                    ByteBuffer byteBuffer = ByteBuffer.allocate(8);
                    byteBuffer.put(valueBytes);
                    String decoded = new String(byteBuffer.array(), StandardCharsets.UTF_8);
                    modelID = Integer.parseInt(decoded, 16);
                    handleModelId();
                    break;
                case wifiSsidUUID:
                    ByteBuffer byteBuffer2 = ByteBuffer.allocate(33);
                    byteBuffer2.put(valueBytes);
                    wifiSSID = new String(byteBuffer2.array(), StandardCharsets.UTF_8).trim();
                    saveNewDisplayName(wifiSSID);
                    break;
                case wifiPwUUID:
                    ByteBuffer byteBuffer3 = ByteBuffer.allocate(64);
                    byteBuffer3.put(valueBytes);
                    wifiPSK = new String(byteBuffer3.array(), StandardCharsets.UTF_8).trim();
                    break;
                case wifiStateUUID:
                    wifiApState = (int) valueBytes[0];
                    break;
                //endregion
            }
        }

        doIfBtConnected();
    }

    private void handlePackage(String characteristicUuid, byte[] message) {
        try {
            parsePackage(characteristicUuid, message);
        } catch (RuntimeException e) {
            // An unexpected layout must not block the operations that are still waiting
            Log.e("handlePackage", "Response can't be read", e);
        } finally {
            if (gattHelper != null)
                gattHelper.processNext();
        }

        notifyDataChanged();
    }

    private void parsePackage(String characteristicUuid, byte[] message) {
        if (isProtobuf(message)) {
            parseProtobuf(message);
        } else {
            int commandId = message[0] & 0xFF;
            int error = message[1];

            if (error == 0) {
                if (Objects.equals(characteristicUuid, settingsRespUUID)) {
                    if (commandId != 91 /* keep alive */) {
                        // A setting was changed. Get an update of the current settings
                        if (providesAvailableOptions) {
                            getAvailableOptions();
                        } else {
                            getAllSettings();
                        }
                    }
                } else {
                    parseBtResponsePack(message);
                }
            } else {
                logErrorResponse(error, commandId);
            }
        }
    }

    private void parseProtobuf(byte[] message) {
        /*
         * Steps to compiling protocol buffers with Windows:
         * 1. Download compiler from 'https://github.com/protocolbuffers/protobuf/releases/latest' and extract
         * 2. Download needed protocol buffers from 'https://github.com/gopro/OpenGoPro/tree/main/protobuf'
         * 3. Copy or move downloaded protocol buffers to path of protoc
         * 3. run 'protoc -I=C:\Users\%USER%\Downloads\protoc-29.2-win64\bin --java_out=C:\Users\%USER%\Downloads\protoc-29.2-win64\bin\java C:\Users\%USER%\Downloads\protoc-29.2-win64\bin\your.proto'
         */
        // Remove FeatureID and ActionID to parse protobuf
        byte[] byteArray = Arrays.copyOfRange(message, 2, message.length);

        int responseActionID = message[1] & 0xff;

        Log.d("parseBtData", "Protobuf msg received with responseActionID: " + responseActionID);

        switch (responseActionID) {
            // Network Management Feature 0x02
            case 11:
                // Handle case 0x0B
                // Async status update response
                try {
                    NetworkManagement.NotifStartScanning notifStartScanning = NetworkManagement.NotifStartScanning.parseFrom(byteArray);
                    scanningState = notifStartScanning.getScanningState();

                    if (scanningState == NetworkManagement.EnumScanning.SCANNING_SUCCESS)
                        getApEntries(notifStartScanning.getScanId());
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }
                break;
            case 12:
                // Handle case 0x0C
                // Async status update response
                try {
                    NetworkManagement.NotifProvisioningState response = NetworkManagement.NotifProvisioningState.parseFrom(byteArray);
                    provisioningState = response.getProvisioningState();
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }
                break;
            case 130:
                // Handle case 0x82
                // Start scan response
                try {
                    NetworkManagement.ResponseStartScanning response = NetworkManagement.ResponseStartScanning.parseFrom(byteArray);
                    scanningState = response.getScanningState();

                    notifyNetworkChanged();
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }
                break;
            case 131:
                // Handle case 0x83
                // Get AP entries response
                try {
                    NetworkManagement.ResponseGetApEntries response = NetworkManagement.ResponseGetApEntries.parseFrom(byteArray);
                    apEntries = response.getEntriesList();

                    notifyNetworkChanged();
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }
                break;
            case 132:
                // Handle case 0x84
                // Connect AP response
                try {
                    NetworkManagement.ResponseConnect response = NetworkManagement.ResponseConnect.parseFrom(byteArray);
                    provisioningState = response.getProvisioningState();
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }
                break;
            case 133:
                // Handle case 0x85
                // Connect new AP response
                try {
                    NetworkManagement.ResponseConnectNew response = NetworkManagement.ResponseConnectNew.parseFrom(byteArray);
                    provisioningState = response.getProvisioningState();
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }
                break;
            case 233:
                // Handle case 0xE9
                // Request set camera control status response
                break;
            case 235:
                // Handle case 0xEB
                // Request set turbo active response
                break;
            case 249:
                // Handle case 0xF9
                // Request set live stream response (ResponseGeneric)
                /*try {
                    ResponseGenericOuterClass.ResponseGeneric responseGeneric = ResponseGenericOuterClass.ResponseGeneric.parseFrom(byteArray);
                    // Should live stream response be handled? Not currently necessary
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }*/
                break;
            case 242: // Handle case 0xF2 (Synchronously via initial response to RequestGetPresetStatus)
            case 243: // Handle case 0xF3 (Asynchronously when Preset change if registered in RequestGetPresetStatus)
                handlePresetStatusNotification(byteArray);
                break;
            case 244: // Handle case 0xF4 (Request get live stream status response)
            case 245: // Handle case 0xF5 (Async live stream status)
                try {
                    liveStreamStatus = LiveStreaming.NotifyLiveStreamStatus.parseFrom(byteArray);

                    notifyDataChanged();
                } catch (InvalidProtocolBufferException e) {
                    Log.e("parseBtData", e.getMessage());
                }
                break;
            default:
                break;
        }
    }

    private void logErrorResponse(int error, int commandId) {
        if (commandId == 91 /* keep alive */)
            return;

        String errorString;
        switch (error) {
            case 1:
                errorString = "Error";
                break;
            case 2:
                errorString = "Invalid Parameter";
                break;
            default:
                errorString = "Unknown error";
        }
        Log.e("GoProDevice", btDeviceName + " responds with error code " + error + " (" + errorString + ") to command id " + commandId);
        // A stop is refused by a camera that isn't recording: only a start that was refused is news.
        if (commandId == 1 && lastShutterOn) showToast(String.format(res.getString(R.string.str_start_refused), displayName), Toast.LENGTH_LONG);
    }

    private boolean isProtobuf(byte[] response) {
        if (response.length > 2) {
            int msgFeatureID = response[0] & 0xff;
            int msgActionID = response[1] & 0xff;

            for (int i1 = 0; i1 < featureIDs.length; i1++) {
                int currentFeatureID = featureIDs[i1];
                int[] currentActionIDs = actionIDs[i1];

                if (msgFeatureID == currentFeatureID) {
                    for (int currentActionID : currentActionIDs) {
                        if (msgActionID == currentActionID) {
                            return true;
                        }
                    }
                }
            }
        }

        return false;
    }

    private void handleModelId() {
        if (modelID >= HERO11_BLACK) {
            // Hero 11+
            keepAliveInterval = 3000;
            keepAlive_msg = keepAlive_v2;
            startStream_query = streamStart_query_v3;
            stopStream_query = streamStop_query_v2;
            getMediaList_query = mediaList_query_v2;
            getThumbNail_query = thumbNail_query_v2;
        } else if (modelID >= HERO9_BLACK) {
            // Hero 9+
            keepAliveInterval = 3000;
            keepAlive_msg = keepAlive_v2;
            startStream_query = streamStart_query_v3;
            stopStream_query = streamStop_query_v2; //TODO test
            getMediaList_query = mediaList_query_v2; //TODO test
            getThumbNail_query = thumbNail_query_v2;
        } else if (modelID >= HERO8_BLACK) {
            // Hero 8 TODO and Max ?
            keepAlive_msg = keepAlive_v2;
            startStream_query = streamStart_query_v2;
            stopStream_query = streamStop_query_v1;
            getMediaList_query = mediaList_query_v1;
            getThumbNail_query = thumbNail_query_v1;
        } else {
            // -Hero 7
            keepAlive_msg = keepAlive_v1; //TODO test
            startStream_query = streamStart_query_v1; //TODO test
            stopStream_query = streamStop_query_v1; //TODO test
            getMediaList_query = mediaList_query_v1;
            getThumbNail_query = thumbNail_query_v1;
            preset = new GoPreset(_context, -2);
        }

        // getSettingsJson(); // Comment line out -> Only used to get Settings-JSON from new Models
        queryAllStatusValues();
        getAvailableOptions();
    }

    private void parseBtResponsePack(byte[] byteArray) {
        int commandId = byteArray[0] & 0xFF;
        //int error = byteArray[1];
        int nextStart = 2;

        ByteBuffer byteBuffer;
        int nextLen;

        switch (commandId) {
            case 13:
                // DateTime successfully set
                showToast(_context.getResources().getString(R.string.str_set_dt_success), Toast.LENGTH_SHORT);
                getUTCDateTime();
                return;
            case 14:
                if (byteArray.length >= 11) {
                    // UTC DateTime received
                    int year = ((byteArray[3] & 0xFF) << 8) | (byteArray[4] & 0xFF);
                    int month = byteArray[5];
                    int day = byteArray[6];
                    int hour = byteArray[7];
                    int minute = byteArray[8];
                    int second = byteArray[9];

                    deviceTime = Calendar.getInstance();
                    deviceTime.set(year, month - 1, day, hour, minute, second);

                    // Check whether the difference from the current time is 15 seconds or more
                    Calendar currentTime = Calendar.getInstance();
                    long timeDifference = Math.abs(currentTime.getTimeInMillis() - deviceTime.getTimeInMillis());
                    if (timeDifference >= 15000) {
                        setUTCDateTime();
                        showToast(String.format(_context.getResources().getString(R.string.str_clock_is_wrong), displayName), Toast.LENGTH_LONG);
                    }

                    // Update the device time continuously
                    deviceTimeUpdateHandler.removeCallbacksAndMessages(null);
                    deviceTimeUpdateHandler.post(timeUpdater);
                }
                return;
            case 23:
                // AP Setting written
                queryAllStatusValues();
                return;
            case 60:
                // Hardware info -> Model ID, model name, board type, firmware version, serial number, AP SSID, AP MAC Address
                nextLen = byteArray[nextStart];

                // Model ID
                byteBuffer = ByteBuffer.allocate(nextLen);
                byteBuffer.put(byteArray, nextStart + 1, nextLen);
                byteBuffer.flip();
                modelID = byteBuffer.getInt();
                handleModelId();

                nextStart = nextStart + 1 + nextLen;
                nextLen = byteArray[nextStart];

                // model name
                byteBuffer = ByteBuffer.allocate(nextLen);
                byteBuffer.put(byteArray, nextStart + 1, nextLen);
                modelName = new String(byteBuffer.array(), StandardCharsets.UTF_8).trim();
                sharedPreferences.edit().putString("model_name_" + btDeviceName, modelName).apply();

                nextStart = nextStart + 1 + nextLen;
                nextLen = byteArray[nextStart];

                // board type
                byteBuffer = ByteBuffer.allocate(nextLen);
                byteBuffer.put(byteArray, nextStart + 1, nextLen);
                boardType = new String(byteBuffer.array(), StandardCharsets.UTF_8).trim();

                nextStart = nextStart + 1 + nextLen;
                nextLen = byteArray[nextStart];

                // firmware
                byteBuffer = ByteBuffer.allocate(nextLen);
                byteBuffer.put(byteArray, nextStart + 1, nextLen);
                fwVersion = new String(byteBuffer.array(), StandardCharsets.UTF_8).trim();

                nextStart = nextStart + 1 + nextLen;
                nextLen = byteArray[nextStart];

                // serial number
                byteBuffer = ByteBuffer.allocate(nextLen);
                byteBuffer.put(byteArray, nextStart + 1, nextLen);
                serialNumber = new String(byteBuffer.array(), StandardCharsets.UTF_8).trim();

                nextStart = nextStart + 1 + nextLen;
                nextLen = byteArray[nextStart];

                // AP SSID
                byteBuffer = ByteBuffer.allocate(nextLen);
                byteBuffer.put(byteArray, nextStart + 1, nextLen);
                wifiSSID = new String(byteBuffer.array(), StandardCharsets.UTF_8).trim();
                saveNewDisplayName(wifiSSID);

                nextStart = nextStart + 1 + nextLen;
                nextLen = byteArray[nextStart];

                // AP MAC Address
                byteBuffer = ByteBuffer.allocate(nextLen);
                byteBuffer.put(byteArray, nextStart + 1, nextLen);
                StringBuilder sb = new StringBuilder(new String(byteBuffer.array(), StandardCharsets.UTF_8).trim());
                sb.insert(2, ':');
                sb.insert(5, ':');
                sb.insert(8, ':');
                sb.insert(11, ':');
                sb.insert(14, ':');
                wifiBSSID = sb.toString().toUpperCase();
                return;
            case 83:
                // response for registerForAllStatusValueUpdates()
                autoValueUpdatesRegistered = true;
            case 147: // 0x93: status values pushed by the camera
            case 19:
                // All status values
                for (int index = nextStart; index < byteArray.length; ) {
                    int statusID = byteArray[index] & 0xff;

                    if (byteArray.length > index + 1)
                        nextLen = byteArray[index + 1] & 0xff;
                    else
                        break;

                    if (byteArray.length < index + 2 + nextLen)
                        break;

                    if (nextLen > 0) {
                        byteBuffer = ByteBuffer.allocate(nextLen);
                        byteBuffer.put(byteArray, index + 2, nextLen);
                        handleStatusData(statusID, byteBuffer);
                    }

                    index += nextLen + 2;
                }
                deliverOwedStop();
                return;
            case 162:
            case 50:
                if (byteArray.length == 2) {
                    // GoPro does not provide available setting options
                    providesAvailableOptions = false;
                    Log.i("GoProDevice", "'" + btDeviceName + "', model '" + modelName + "' does not provide the available setting options!");
                } else {
                    // Available option IDs for all settings
                    ArrayList<Pair<Integer, Integer>> newOptions = new ArrayList<>();

                    for (int index = nextStart; index < byteArray.length; ) {
                        int settingId = byteArray[index] & 0xff;
                        if (byteArray.length > index + 1) nextLen = byteArray[index + 1];
                        else break;

                        if (nextLen > 0) {
                            int optionId = byteArray[index + 2];

                            newOptions.add(new Pair<>(settingId, optionId));
                        }

                        index += nextLen + 2;
                    }
                    availableSettingsOptions = newOptions;
                }

                getAllSettings();
                return;
            case 146:
            case 18:
                // All settings
                // The screens read goSettings from other threads: replace it only when the new list is complete
                ArrayList<GoSetting> newSettings = new ArrayList<>();

                for (int index = nextStart; index < byteArray.length; ) {
                    int settingID = byteArray[index] & 0xff;
                    if (byteArray.length > index + 1) {
                        nextLen = byteArray[index + 1];
                        if (byteArray.length < index + 2 + nextLen) {
                            //nextLen = byteArray.length - index - 2;
                            break;
                        }
                    } else {
                        break;
                    }

                    if (nextLen > 0) {
                        byteBuffer = ByteBuffer.allocate(nextLen);
                        byteBuffer.put(byteArray, index + 2, nextLen);
                        handleSettingData(settingID, byteBuffer, newSettings);
                    }

                    index += nextLen + 2;
                }

                newSettings.sort(Comparator.comparing(GoSetting::getGroupName));
                newSettings.sort(Comparator.comparingInt(GoSetting::getSettingId));
                goSettings = newSettings;

                notifySettingsChanged();
                return;
            case 59:
                // Settings JSON gzip
                byteBuffer = ByteBuffer.allocate(byteArray.length - 2);
                byteBuffer.put(byteArray, 2, byteArray.length - 2);
                byteBuffer.flip();

                String json_str = decompress(byteBuffer.array());
                Log.i("JSON", json_str);
                return;
            default:
        }
    }

    private void handlePresetStatusNotification(byte[] byteArray) {
        ArrayList<GoProtoPreset> newGoProtoPresets = new ArrayList<>();
        try {
            PresetStatus.NotifyPresetStatus notifyPresetStatus = PresetStatus.NotifyPresetStatus.parseFrom(byteArray);
            List<PresetStatus.PresetGroup> presetGroupArrayList = notifyPresetStatus.getPresetGroupArrayList();
            PresetStatus.PresetGroup notGroupedPresetGroup = PresetStatus.PresetGroup.parseFrom(byteArray);

            for (PresetStatus.PresetGroup presetGroup : presetGroupArrayList) {
                List<PresetStatus.Preset> presetList = presetGroup.getPresetArrayList();
                for (PresetStatus.Preset preset : presetList) {
                    GoProtoPreset goProtoPreset = new GoProtoPreset(_context, preset, _application);
                    if (goProtoPreset.isValid()) newGoProtoPresets.add(goProtoPreset);
                }
            }

            List<PresetStatus.Preset> notGroupedPresets = notGroupedPresetGroup.getPresetArrayList();
            for (PresetStatus.Preset notGroupedPreset : notGroupedPresets) {
                GoProtoPreset goProtoPreset = new GoProtoPreset(_context, notGroupedPreset, _application);
                if (goProtoPreset.isValid()) newGoProtoPresets.add(goProtoPreset);
            }
        } catch (InvalidProtocolBufferException e) {
            e.printStackTrace();
        }
        if (!newGoProtoPresets.isEmpty()) {
            if (goProtoPresets.isEmpty()) {
                goProtoPresets = newGoProtoPresets;
            } else {
                // replace by id
                for (GoProtoPreset newPreset : newGoProtoPresets) {
                    for (GoProtoPreset oldPreset : goProtoPresets) {
                        if (newPreset.getId() == oldPreset.getId()) {
                            oldPreset.setSettingsFromNewPreset(newPreset);
                        }
                    }
                }
            }
            // The current preset is usually reported before this list
            selectProtoPreset(preset.getId());
        }
    }

    private void selectProtoPreset(int presetId) {
        for (GoProtoPreset goProtoPreset : goProtoPresets) {
            if (goProtoPreset.getId() == presetId) protoPreset = goProtoPreset;
        }
    }

    public boolean hasProtoPresets() {
        return !goProtoPresets.isEmpty();
    }

    public ArrayList<GoProtoPreset> getGoProtoPresets() {
        return goProtoPresets;
    }

    private static String decompress(byte[] compressed) {
        final int BUFFER_SIZE = 32;
        ByteArrayInputStream is = new ByteArrayInputStream(compressed);
        StringBuilder string = new StringBuilder();
        try {
            GZIPInputStream gis = new GZIPInputStream(is, BUFFER_SIZE);
            byte[] data = new byte[BUFFER_SIZE];
            int bytesRead;
            while ((bytesRead = gis.read(data)) != -1) {
                string.append(new String(data, 0, bytesRead));
            }
            gis.close();
            is.close();
        } catch (Exception ignore) {

        }
        return string.toString();
    }

    private void setRecording(int seconds) {
        recordingSeconds = seconds;

        boolean wasRecording = isRecording;
        isRecording = seconds != 0;

        if (isRecording && !wasRecording) {
            ShutterLog.logShutter(_context, displayName, "started");
            // Without a word about encoding, missing progress is the only sign of the end
            if (!encodingKnown) initShutterWatchdog();
        } else if (!isRecording && wasRecording) {
            ShutterLog.logShutter(_context, displayName, "stopped");
        }
    }

    /** Runs on USB alone. A camera that doesn't tell and still answers at 0% has no battery either. */
    public boolean hasNoBattery() {
        return batteryPresent != null ? !batteryPresent : batteryKnown && remainingBatteryPercent == 0;
    }

    private void handleStatusData(int statusID, ByteBuffer buffer) {
        switch (statusID) {
            case 1:
                batteryPresent = buffer.get(0) != 0;
                break;
            case 2:
                isCharging = buffer.get(0) == 4;
                break;
            case 6:
                isHot = buffer.get(0) != 0;
                break;
            case 85:
                isCold = buffer.get(0) != 0;
                break;
            case 8: // Is the camera busy?
                isBusy = buffer.get(0) != 0;
                break;
            case 55: // Is the preview available with what the camera is doing now?
                previewAvailable = buffer.get(0) != 0;
                Log.i("GoProDevice", "Preview available: " + previewAvailable + ", recording: " + isRecording);
                break;
            case 10: // Is the camera encoding? Also true for the moment of a photo
                encoding = buffer.get(0) != 0;
                encodingKnown = true;
                if (!encoding) setRecording(0);
                break;
            case 13: // Video progress counter
                lastVideoProgressReceived = new Date();
                buffer.flip();
                int videoProgress = buffer.getInt();
                setRecording(encodingKnown && !encoding ? 0 : videoProgress);
                break;
            case 35: // Remaining video time in seconds as integer
                buffer.flip();
                if (buffer.remaining() >= 4) remainingVideoSeconds = buffer.getInt();
                break;
            case 43:
            case 89:
                int modeId = buffer.get(0);
                mode = new GoMode(_context, modeId);
                break;
            case 54: // Remaining space on the sdcard in Kilobytes as integer
                buffer.flip();
                long memBytes = buffer.getLong();
                if (memBytes != 0) remainingMemory = getReadableFileSize(memBytes * 1024);
                else remainingMemory = res.getString(R.string.str_NA);
                break;
            case 69: // AP state as boolean
                wifiApState = (int) buffer.get(0);
                break;
            case 70: // Internal battery percentage as percent
                remainingBatteryPercent = buffer.get(0);
                batteryKnown = true;
                break;
            case 97: // Current Preset ID as integer
                buffer.flip();
                int presetID = buffer.getInt();
                preset = new GoPreset(_context, presetID);
                selectProtoPreset(presetID);
                break;
            case 114: // Camera control status ID as integer
                // 0: Camera Idle: No one is attempting to change camera settings
                // 1: Camera Control: Camera is in a menu or changing settings. To intervene, app must request control
                // 2: Camera External Control: An outside entity (app) has control and is in a menu or modifying settings
                int ccStatus = buffer.get(0);
                if (ccStatus == 0) {
                    getCurrentPreset();
                }
                break;
            /*default:
                Log.e("handleStatusData", String.format("unhandled statusID 0x%02X received", statusID));*/
        }
    }

    private void handleSettingData(int settingID, ByteBuffer buffer, ArrayList<GoSetting> target) {
        GoSetting goSetting = new GoSetting(_application, settingID, buffer.get(0), availableSettingsOptions);

        if (goSetting.isValid()) {
            target.add(goSetting);

            if (goSetting.getSettingId() == 59 /* Auto Off */ && goSetting.getCurrentOptionId() != 0 /* NEVER */ && !autoOffDisableAsked && !((MyApplication) _application).isAutoOffToIgnore() && modelID < HERO9_BLACK) {
                autoOffDisableAsked = true;
                askAutoOffDisable(goSetting.getCurrentOptionName());
            }
        }
    }

    private void askAutoOffDisable(String offTime) {
        new Handler(Looper.getMainLooper()).post(() -> {
            Activity screen = ((MyApplication) _application).getVisibleActivity();
            if (screen == null) return;

            new AlertDialog.Builder(screen)
                    .setTitle(res.getString(R.string.str_enabled_auto_off_title))
                    .setMessage(String.format(res.getString(R.string.str_enabled_auto_off_msg), displayName, offTime))
                    .setPositiveButton(res.getString(R.string.str_Disable), (dialog, which) -> setSetting(59, 0))
                    .setNegativeButton(res.getString(R.string.str_Ignore), null)
                    .show();
        });
    }

    private void doIfBtConnected() {
        if (btConnectionStage != BT_CONNECTED && modelID > 0 && !Objects.equals(wifiPSK, "") && !Objects.equals(wifiSSID, "")) {
            btConnectionStage = BT_CONNECTED;

            if (checkConnected != null) {
                checkConnected.cancel();
                checkConnected.purge();
            }
            if (retryConnectBt != null) {
                retryConnectBt.cancel();
                retryConnectBt.purge();
            }

            //start timed actions
            initTimedActions();

            requestGetPresetStatus();

            notifyDataChanged();
        }
    }

    //region BT Communication tools
    private void requestHighPriorityConnection() {
        if (bluetoothGatt != null) {
            try {
                bluetoothGatt.getClass().getMethod("requestConnectionPriority", Integer.TYPE).invoke(bluetoothGatt, 1);
            } catch (Exception e) {
                Log.e("requestHighPriorityConnection", "Failed!");
            }
        }
    }

    public void disconnectGoProDevice() {
        disconnectGoProDevice(false, false);
    }

    public void disconnectGoProDeviceByUser() {
        disconnectGoProDevice(true, false);
    }

    private void disconnectGoProDevice(boolean withoutReconnect, boolean keepWifi) {
        Log.d("disconnectBt", "Disconnect forced");
        expectedDisconnect = true;
        this.shouldNotBeReconnected = withoutReconnect;
        if (!keepWifi && isWifiConnected()) wiFiHelper.disconnectWifi();

        if (bluetoothGatt != null) {
            gattHelper.setNotification(commandRespCharacteristic, false, null);
            gattHelper.setNotification(settingsRespCharacteristic, false, null);
            gattHelper.setNotification(nwManRespCharacteristic, false, null);
            gattHelper.setNotification(queryRespCharacteristic, false, success -> gattHelper.disconnect());
        }

        commandCharacteristic = null;
        commandRespCharacteristic = null;
        settingsCharacteristic = null;
        settingsRespCharacteristic = null;
        queryCharacteristic = null;
        queryRespCharacteristic = null;
        nwManRespCharacteristic = null;
        modelNoCharacteristic = null;
        wifiSsidCharacteristic = null;
        wifiPwCharacteristic = null;
        wifiStateCharacteristic = null;

        communicationInitiated = false;

        deviceTimeUpdateHandler.removeCallbacksAndMessages(null);

        setDisconnected();
    }

    private synchronized void closeGatt() {
        BluetoothGatt old = bluetoothGatt;
        if (old == null) return;
        bluetoothGatt = null;
        old.disconnect();
        old.close();
    }

    private void cancelConnectTimers() {
        if (retryConnectBt != null) retryConnectBt.cancel();
        if (checkConnected != null) checkConnected.cancel();
    }

    private void setDisconnected() {
        boolean attemptFailed = btConnectionStage == BT_CONNECTING || btConnectionStage == BT_FETCHING_DATA;
        cancelConnectTimers();
        closeGatt();
        partsWithoutAnswer.clear();

        actionTimer.cancel();
        actionTimer.purge();

        if (gattHelper != null)
            gattHelper.reset();

        responseAssembler.reset();

        btConnectionStage = BT_NOT_CONNECTED;
        expectedDisconnect = false;
        autoValueUpdatesRegistered = false;
        communicationInitiated = false;
        camBtAvailable = false;
        registerForAutoValueUpdatesCounter = 0;
        goProtoPresets = new ArrayList<>();
        scanningState = NetworkManagement.EnumScanning.SCANNING_UNKNOWN;
        apEntries = new ArrayList<>();
        liveStreamStatus = new LiveStreaming.NotifyLiveStreamStatus();
        provisioningState = NetworkManagement.EnumProvisioning.PROVISIONING_UNKNOWN;

        wifiApState = -1;
        isHot = false;
        isCold = false;
        previewAvailable = true;
        encodingKnown = false;
        batteryPresent = null; // a battery can be put in or taken out while we are away
        // While the preview runs on over WiFi, the last word stands until Bluetooth is back
        if (!isWifiConnected()) {
            isRecording = false;
            recordingSeconds = 0;
        }

        notifyDataChanged();

        // Update "connected cameras" notification.
        com.sepp89117.goeasypro_android.NotificationHelper.refreshConnectedNotification(_application);

        if (attemptFailed && connectBtCallback != null) connectBtCallback.onBtConnectionStateChange(false);
    }

    /** True if this device is currently connected via Bluetooth (GATT). */
    public boolean isBtConnected() {
        return btConnectionStage != BT_NOT_CONNECTED;
    }

    private void startCrcNotification() {
        setNotification(commandRespCharacteristic, "startCrcNotification");
    }

    private void startSrcNotification() {
        setNotification(settingsRespCharacteristic, "startSrcNotification");
    }

    private void startQrcNotification() {
        setNotification(queryRespCharacteristic, "startQrcNotification");
    }

    private void startNmcNotification() {
        setNotification(nwManRespCharacteristic, "startNmcNotification");
    }

    private void setNotification(BluetoothGattCharacteristic characteristic, String tag) {
        if (gattHelper == null || characteristic == null || !gattHelper.setNotification(characteristic, true, success -> {
            if (success) {
                BluetoothGattDescriptor descriptor = characteristic.getDescriptors().get(0);
                if (!gattHelper.writeDescriptor(descriptor, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE, success2 -> {
                    if (!success2) {
                        Log.e(tag, "Error 2");
                        showToast(String.format(res.getString(R.string.str_connect_cam_problem), displayName), Toast.LENGTH_SHORT);
                        disconnectGoProDevice();
                    }
                })) {
                    Log.e(tag, "Error 3");
                    showToast(String.format(res.getString(R.string.str_connect_cam_problem), displayName), Toast.LENGTH_SHORT);
                    disconnectGoProDevice();
                }
            } else {
                Log.e(tag, "Error 4");
                showToast(String.format(res.getString(R.string.str_connect_cam_problem), displayName), Toast.LENGTH_SHORT);
                disconnectGoProDevice();
            }
        })) {
            Log.e(tag, "Error 1");
            showToast(String.format(res.getString(R.string.str_connect_cam_problem), displayName), Toast.LENGTH_SHORT);
            disconnectGoProDevice();
        }
    }

    /**
     * Ends the camera's pairing screen. Sent after every connection, as GoPro's own SDK does: a camera
     * that isn't pairing answers "success" and nothing changes.
     */
    private void sendBtPairComplete() {
        byte[] msg = {0x0f, 0x03, 0x01, 0x08, 0x00, 0x12, 0x09, 'G', 'o', 'E', 'a', 's', 'y', 'P', 'r', 'o'};
        if (gattHelper == null || !gattHelper.writeCharacteristic(nwManCmdCharacteristic, msg, null)) {
            Log.e("sendBtPairComplete", "not sent");
        }
    }

    public void setNewCamName(String newName) {
        if (wiFiHelper != null) {
            wiFiHelper.disconnectWifi();
        }
        wifiApOff();

        // The name of the camera is also its Wifi SSID, so we change the SSID to change the camera name
        byte[] ssidBytes = newName.getBytes(StandardCharsets.UTF_8);
        if (gattHelper == null || !gattHelper.writeCharacteristic(wifiSsidCharacteristic, ssidBytes, success -> {
            if (success) {
                // The password must then also be written so that the camera accepts the new SSID
                byte[] pwBytes = wifiPSK.getBytes(StandardCharsets.UTF_8);
                if (gattHelper == null || !gattHelper.writeCharacteristic(wifiPwCharacteristic, pwBytes, null)) {
                    Log.e("setCamName", "Password not sent");
                }
            }
        })) {
            Log.e("setCamName", "SSID not sent");
        }
    }
    //endregion

    //region BT Readings

    private void readWifiApSsid() {
        if (gattHelper == null || !gattHelper.readCharacteristic(wifiSsidCharacteristic, null)) {
            Log.e("readWifiApSsid", "failed action");
        }
    }

    private void readWifiApPw() {
        if (gattHelper == null || !gattHelper.readCharacteristic(wifiPwCharacteristic, null)) {
            Log.e("readWifiApPw", "failed action");
        }
    }

    private void readWifiApState() {
        if (gattHelper == null || !gattHelper.readCharacteristic(wifiStateCharacteristic, null)) {
            Log.e("readWifiApState", "failed action");
        }
    }

    private void readBtRssi() {
        if (((MyApplication) _application).isAppPaused())
            return;

        if (gattHelper == null || !gattHelper.readRemoteRssi()) {
            Log.e("readBtRssi", "failed action");
        }
    }
    //endregion

    //region BT Settings (0x0074)

    private void keepAlive() {
        if (modelID > HERO8_BLACK) {
            byte[] msg = {0x03, 0x5B, 0x01, 0x42};
            if (gattHelper == null || !gattHelper.writeCharacteristic(settingsCharacteristic, msg, success -> {
                if (success) {
                    lastKeepAlive = new Date();
                } else {
                    Log.e("keepAlive", "not sent");
                }
            })) {
                Log.e("keepAlive", "not sent");
            }
        } /* else {
            // Even the GoPro app writes '03 5b 01 42' as Keep Alive and gets an error back from the GoPro
        } */
    }

    public void setSetting(int settingId, int optionId) {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x03, (byte) settingId, 0x01, (byte) optionId};
        if (gattHelper == null || !gattHelper.writeCharacteristic(settingsCharacteristic, msg, null)) {
            Log.e("setSetting", "not sent");
        }
    }
    //endregion

    //region BT Commands (0x0072)

    public void getHardwareInfo() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x3C};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, null)) {
            Log.e("getHardwareInfo", "not sent");
        }
    }

    public void getUTCDateTime() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x0E};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, null)) {
            Log.e("getUTCDateTime", "not sent");
        }
    }

    public void setUTCDateTime() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = getDateTimeBytes();
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, null)) {
            Log.e("setUTCDateTime", "not sent");
        }
    }

    private static byte[] getDateTimeBytes() {
        Calendar currentTime = Calendar.getInstance();

        int year = currentTime.get(Calendar.YEAR);
        int month = currentTime.get(Calendar.MONTH) + 1; // Month is 0 indexed
        int day = currentTime.get(Calendar.DAY_OF_MONTH);
        int hour = currentTime.get(Calendar.HOUR_OF_DAY);
        int minute = currentTime.get(Calendar.MINUTE);
        int second = currentTime.get(Calendar.SECOND);

        byte yyH = (byte) ((year >> 8) & 0xFF);
        byte yyL = (byte) (year & 0xFF);
        return new byte[]{0x09, 0x0d, 0x07, yyH, yyL, (byte) month, (byte) day, (byte) hour, (byte) minute, (byte) second};
    }

    public void setSubMode(int mode, int subMode) {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x05, 0x03, 0x01, (byte) mode, 0x01, (byte) subMode};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, success -> {
            if (success && !autoValueUpdatesRegistered) {
                new Handler(Looper.getMainLooper()).postDelayed(this::queryAllStatusValues, 1500);
            }
        })) {
            Log.e("setSubMode", "not sent");
        }
    }

    public void getSettingsJson() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x3B};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, null)) {
            Log.e("getSettingsJson", "not sent");
        }
    }

    public void shutterOn() {
        shutterHandler.removeCallbacksAndMessages(null); // a new recording makes an older stop void
        stopOwedSince = 0;
        sendShutter(true);
    }

    /** Sent again until the camera reports that it no longer records: a stop must not get lost. */
    public void shutterOff() {
        shutterHandler.removeCallbacksAndMessages(null);
        stopPressedAt = System.currentTimeMillis();
        stopOwedSince = 0;
        stop(1);
    }

    private volatile long stopPressedAt = 0;
    /** When the stop was pressed that the camera could not be given: it gets it once it is back. 0: none. */
    private volatile long stopOwedSince = 0;

    /** Called with the first statuses after a reconnect, and with all later ones. */
    private void deliverOwedStop() {
        long since = stopOwedSince;
        if (since == 0 || !encodingKnown) return;
        stopOwedSince = 0;
        if (!encoding) return;
        if (StopCheck.recordingIsNewer(since, System.currentTimeMillis(), recordingSeconds)) {
            Log.i("shutterOff", "owed stop dropped: the recording is a new one");
            return;
        }
        showToast(String.format(res.getString(R.string.str_stop_delivered), displayName), Toast.LENGTH_LONG);
        shutterHandler.post(() -> stop(1));
    }

    private final Handler shutterHandler = new Handler(Looper.getMainLooper());
    /** HERO10 takes about two seconds to save the video, and reports itself as recording until then. */
    private static final int STOP_CHECK_MS = 3500;

    private void stop(int attempt) {
        if (!sendShutter(false)) return;
        shutterHandler.postDelayed(() -> {
            StopCheck.Next next = StopCheck.after(attempt, btConnectionStage >= BT_FETCHING_DATA, encoding);
            if (next == StopCheck.Next.DONE) return;
            Log.w("shutterOff", "still recording after stop " + attempt);
            if (next == StopCheck.Next.AGAIN) stop(attempt + 1);
            else if (btConnectionStage < BT_FETCHING_DATA) oweStop();
            else showToast(String.format(res.getString(R.string.str_stop_failed), displayName), Toast.LENGTH_LONG);
        }, STOP_CHECK_MS);
    }

    private volatile boolean lastShutterOn = false;

    private boolean sendShutter(boolean on) {
        lastShutterOn = on;
        byte[] msg = {0x03, 0x01, 0x01, (byte) (on ? 1 : 0)};
        if (btConnectionStage >= BT_FETCHING_DATA && gattHelper != null && gattHelper.writeCharacteristic(commandCharacteristic, msg, null))
            return true;

        Log.e("shutter", "not sent");
        if (on) showToast(String.format(res.getString(R.string.str_start_not_sent), displayName), Toast.LENGTH_LONG);
        else oweStop();
        return false;
    }

    private void oweStop() {
        stopOwedSince = stopPressedAt;
        showToast(String.format(res.getString(R.string.str_stop_owed), displayName), Toast.LENGTH_LONG);
    }

    public void sleep() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x05};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, success -> {
            if (success) {
                connectBtCallback = null;
                disconnectGoProDeviceByUser();
            }
        })) {
            Log.e("sleep", "not sent");
        }
    }

    public void wifiApOn() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x03, 0x17, 0x01, 0x01};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, success -> {
            if (success && !autoValueUpdatesRegistered) {
                readWifiApState();
            }
        })) {
            Log.e("wifiApOn", "not sent");
        }
    }

    public void wifiApOff() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        if (isWifiConnected())
            wiFiHelper.disconnectWifi();

        byte[] msg = {0x03, 0x17, 0x01, 0x00};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, success -> {
            if (success && !autoValueUpdatesRegistered) {
                readWifiApState();
            }
        })) {
            Log.e("wifiApOff", "not sent");
        }
    }


    public void locateOn() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x03, 0x16, 0x01, 0x01};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, null)) {
            Log.e("locateOn", "not sent");
        }
    }


    public void locateOff() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x03, 0x16, 0x01, 0x00};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, null)) {
            Log.e("locateOff", "not sent");
        }
    }


    public void highlight() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x18};
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, null)) {
            Log.e("highlight", "not sent");
        }
    }


    public void setPreset(String presetName) {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = presetCmds.getOrDefault(presetName, new byte[]{0x06, 0x40, 0x04, 0x00, 0x00, 0x00, 0x00});
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, success -> {
            if (success && !autoValueUpdatesRegistered) {
                new Handler(Looper.getMainLooper()).postDelayed(this::queryAllStatusValues, 1500);
            }
        })) {
            Log.e("setPreset", "not sent");
        }
    }

    public void setPresetById(int id) {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        ByteBuffer buffer = ByteBuffer.allocate(4);
        buffer.putInt(id);
        byte[] idBytes = buffer.array();

        byte[] cmd = new byte[]{(byte) (idBytes.length + 2), 0x40, 0x04};

        byte[] msg = new byte[cmd.length + idBytes.length];
        System.arraycopy(cmd, 0, msg, 0, cmd.length);
        System.arraycopy(idBytes, 0, msg, cmd.length, idBytes.length);
        if (gattHelper == null || !gattHelper.writeCharacteristic(commandCharacteristic, msg, success -> {
            if (success && !autoValueUpdatesRegistered) {
                new Handler(Looper.getMainLooper()).postDelayed(this::queryAllStatusValues, 1500);
            }
        })) {
            Log.e("setPresetById", "not sent");
        }
    }
    //endregion

    //region BT Queries (0x0076)

    private void registerForAllStatusValueUpdates() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x53};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, null)) {
            Log.e("registerForAllStatusValueUpdates", "not sent");
        }
    }


    public void queryAllStatusValues() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x13};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastMemoryQuery = new Date();
            }
        })) {
            Log.e("queryAllStatusValues", "not sent");
        }
    }


    private void getAvailableOptions() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x32};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastSettingUpdate = new Date();
            }
        })) {
            Log.e("getAvailableOptions", "not sent");
        }
    }


    private void getAllSettings() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x01, 0x12};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastSettingUpdate = new Date();
            }
        })) {
            Log.e("getAllSettings", "not sent");
        }
    }


    private void getMemory() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x02, 0x13, 0x36};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastMemoryQuery = new Date();
            }
        })) {
            Log.e("getMemory", "not sent");
        }
    }


    private void getBatteryLevel() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x02, 0x13, 0x46};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastMemoryQuery = new Date();
            }
        })) {
            Log.e("getBatteryLevel", "not sent");
        }
    }


    private void getCurrentPreset() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x02, 0x13, 0x61};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastOtherQueries = new Date();
            }
        })) {
            Log.e("getCurrentPreset", "not sent");
        }
    }


    private void getCurrentMode() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x02, 0x13, 0x2b};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastOtherQueries = new Date();
            }
        })) {
            Log.e("getCurrentMode", "not sent");
        }
    }


    private void getLivestreamStatus() {
        if (btConnectionStage < BT_FETCHING_DATA)
            return;

        byte[] msg = {0x02, (byte)0xf5, 0x74};
        if (gattHelper == null || !gattHelper.writeCharacteristic(queryCharacteristic, msg, success -> {
            if (success) {
                lastOtherQueries = new Date();
            }
        })) {
            Log.e("getCurrentMode", "not sent");
        }
    }
    //endregion

    //region Protobuf
    public boolean requestSetTurboActive(boolean active) {
        byte[] protobufMsg = new TurboTransfer.RequestSetTurboActive.Builder()
                .setActive(active)
                .build()
                .toByteArray();

        return sendProto(commandCharacteristic, 0xF1, 0x6B, protobufMsg);
    }

    private boolean requestGetPresetStatus() {
        byte[] protobufMsg = new RequestGetPresetStatusOuterClass.RequestGetPresetStatus.Builder()
                .addRegisterPresetStatus(RequestGetPresetStatusOuterClass.EnumRegisterPresetStatus.REGISTER_PRESET_STATUS_PRESET)
                .addRegisterPresetStatus(RequestGetPresetStatusOuterClass.EnumRegisterPresetStatus.REGISTER_PRESET_STATUS_PRESET_GROUP_ARRAY)
                .build()
                .toByteArray();

        return sendProto(queryCharacteristic, 0xF5, 0x72, protobufMsg);
    }

    public boolean requestStartAPScan() {
        byte[] protobufMsg = new NetworkManagement.RequestStartScan.Builder()
                .build()
                .toByteArray();

        return sendProto(nwManCmdCharacteristic, 0x02, 0x02, protobufMsg);
    }

    public boolean getApEntries(int scanID) {
        byte[] protobufMsg = new NetworkManagement.RequestGetApEntries.Builder()
                .setStartIndex(0)
                .setMaxEntries(8)
                .setScanId(scanID)
                .build()
                .toByteArray();

        return sendProto(nwManCmdCharacteristic, 0x02, 0x03, protobufMsg);
    }

    public boolean connectToAP(String ssid) {
        byte[] protobufMsg = new NetworkManagement.RequestConnect.Builder()
                .setSsid(ssid)
                .build()
                .toByteArray();

        return sendProto(nwManCmdCharacteristic, 0x02, 0x04, protobufMsg);
    }

    public boolean connectToNewAP(String ssid, String password) {
        byte[] protobufMsg = new NetworkManagement.RequestConnectNew.Builder()
                .setSsid(ssid)
                .setPassword(password)
                .build()
                .toByteArray();

        return sendProto(nwManCmdCharacteristic, 0x02, 0x05 /* REQUEST_WIFI_CONNECT_NEW */, protobufMsg);
    }

    public boolean requestGetLiveStream(String url, int windowSize, int lens, boolean encode) {
        byte[] protobufMsg = new LiveStreaming.RequestSetLiveStreamMode.Builder()
                .setUrl(url.trim())
                .setWindowSize(LiveStreaming.EnumWindowSize.forNumber(windowSize))
                .setLens(LiveStreaming.EnumLens.forNumber(lens))
                .setEncode(encode)
                .build()
                .toByteArray();

        return sendProto(commandCharacteristic, 0xF1, 0x79, protobufMsg);
    }

    private boolean sendProto(BluetoothGattCharacteristic characteristic, int featureID, int messageID, byte[] protobufMsg) {
        if (btConnectionStage < BT_FETCHING_DATA || gattHelper == null)
            return false;

        byte[] protoHeader = {(byte) featureID, (byte) messageID};
        byte[] payload = new byte[protoHeader.length + protobufMsg.length];
        System.arraycopy(protoHeader, 0, payload, 0, protoHeader.length);
        System.arraycopy(protobufMsg, 0, payload, protoHeader.length, protobufMsg.length);

        List<byte[]> packets = packetizeMessage(payload);

        for (int i = 0; i < packets.size(); i++) {
            byte[] packet = packets.get(i);
            if (i < packets.size() - 1) partsWithoutAnswer.add(packet);
            if (!gattHelper.writeCharacteristic(characteristic, packet, null)) return false;
        }
        return true;
    }

    //endregion

    //region Callback Interfaces
    public interface PairCallbackInterface {
        void onPairingFinished(boolean paired);
    }

    private PairCallbackInterface pairCallback;

    public void pair(PairCallbackInterface _pairCallback) {
        pairCallback = _pairCallback;

        try {
            Method m = bluetoothDevice.getClass().getMethod("createBond", (Class<?>[]) null);
            Object result = m.invoke(bluetoothDevice, (Object[]) null);

            if (result != null && (boolean) result) {
                IntentFilter filter = new IntentFilter();
                filter.addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED);

                BroadcastReceiver pairingReceiver = new BroadcastReceiver() {

                    @Override
                    public void onReceive(Context context, Intent intent) {
                        if (Objects.equals(intent.getAction(), BluetoothDevice.ACTION_BOND_STATE_CHANGED)) {
                            BluetoothDevice device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                            if (device == null || !Objects.equals(device.getAddress(), btMacAddress)) return;
                            int state = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR);

                            if (state == BluetoothDevice.BOND_BONDED) {
                                btPaired = true;
                                connectBt(null);

                                if (pairCallback != null) pairCallback.onPairingFinished(true);
                                _context.unregisterReceiver(this);
                            } else if (state == BluetoothDevice.BOND_NONE) {
                                if (pairCallback != null) pairCallback.onPairingFinished(false);
                                _context.unregisterReceiver(this);
                            }
                        }
                    }
                };
                _context.registerReceiver(pairingReceiver, filter);
            } else {
                showToast(String.format(res.getString(R.string.str_pairing_failed), displayName), Toast.LENGTH_SHORT);
            }
        } catch (Exception e) {
            if (pairCallback != null) pairCallback.onPairingFinished(false);
        }
    }

    public interface ConnectBtCallbackInterface {
        void onBtConnectionStateChange(boolean connected);
    }

    private ConnectBtCallbackInterface connectBtCallback;
    private Timer checkConnected = null;
    private Timer retryConnectBt = null;

    private void initGattHelper() {
        if (gattHelper != null)
            gattHelper.reset();
        gattHelper = new GattHelper(bluetoothGatt, 125, 5000);
    }

    public void connectBt(ConnectBtCallbackInterface _connectBtCallback) {
        shouldNotBeReconnected = false;
        connectBtCallback = _connectBtCallback;

        // Timers of an earlier attempt would otherwise cut off this one.
        cancelConnectTimers();
        closeGatt();

        bluetoothGatt = bluetoothDevice.connectGatt(_context, false, gattCallback);
        initGattHelper();
        if (bluetoothGatt != null) {
            btConnectionStage = BT_CONNECTING;

            notifyDataChanged();

            // Timeout retryConnectBt
            retryConnectBt = new Timer();
            retryConnectBt.schedule(new TimerTask() {
                @Override
                public void run() {
                    if (bluetoothGatt != null && btConnectionStage != BT_CONNECTED) {
                        Log.e("connectBt", "retryConnectBt");
                        closeGatt();
                        communicationInitiated = false;
                        responseAssembler.reset();
                        bluetoothGatt = bluetoothDevice.connectGatt(_context, false, gattCallback);
                        initGattHelper();
                    }
                }
            }, 10000);

            // Timeout connecting
            checkConnected = new Timer();
            checkConnected.schedule(new TimerTask() {
                @Override
                public void run() {
                    if (btConnectionStage != BT_CONNECTED) {
                        Log.e("connectBt", "BT connection timeout");
                        // A preview over WiFi may still be running while Bluetooth reconnects: leave it alone
                        disconnectGoProDevice(false, true);
                    }
                }
            }, 35000);
        } else {
            btConnectionStage = BT_NOT_CONNECTED;

            notifyDataChanged();
        }
    }

    public interface NetworkChangedCallbackInterface {
        void onNetworkChanged();
    }

    public interface DataChangedCallbackInterface {
        void onDataChanged();
    }

    public interface SettingsChangedCallbackInterface {
        void onSettingsChanged();
    }

    // Several screens can listen at the same time. The owner is the screen: it has one listener of each kind,
    // so setting it again replaces its own, and it must remove it (null) when it is destroyed.
    private final Map<Object, NetworkChangedCallbackInterface> networkListeners = new ConcurrentHashMap<>();
    private final Map<Object, DataChangedCallbackInterface> dataListeners = new ConcurrentHashMap<>();
    private final Map<Object, SettingsChangedCallbackInterface> settingsListeners = new ConcurrentHashMap<>();

    public void setNetworkListener(Object owner, NetworkChangedCallbackInterface listener) {
        set(networkListeners, owner, listener);
    }

    public void setDataListener(Object owner, DataChangedCallbackInterface listener) {
        set(dataListeners, owner, listener);
    }

    public void setSettingsListener(Object owner, SettingsChangedCallbackInterface listener) {
        set(settingsListeners, owner, listener);
    }

    private static <T> void set(Map<Object, T> listeners, Object owner, T listener) {
        if (listener == null) listeners.remove(owner);
        else listeners.put(owner, listener);
    }

    private void notifyNetworkChanged() {
        networkListeners.values().forEach(NetworkChangedCallbackInterface::onNetworkChanged);
    }

    private void notifyDataChanged() {
        dataListeners.values().forEach(DataChangedCallbackInterface::onDataChanged);
    }

    private void notifySettingsChanged() {
        settingsListeners.values().forEach(SettingsChangedCallbackInterface::onSettingsChanged);
    }

    public interface WifiConnectionChangedInterface {
        void onWifiConnectionChanged();
    }

    public void connectWifi(WifiConnectionChangedInterface _wifiConnectionChangedCallback) {
        if (isWifiConnected()) {
            new Thread(_wifiConnectionChangedCallback::onWifiConnectionChanged).start();
            return;
        }

        final boolean mustTurnOn = wifiApState != 1;
        if (mustTurnOn) wifiApOn();

        // The thread below must use this helper even if a newer attempt replaces the field meanwhile
        final WiFiHelper helper;
        try {
            helper = new WiFiHelper(_context, _wifiConnectionChangedCallback);
            wiFiHelper = helper;
        } catch (Exception e) {
            e.printStackTrace();
            showToast("WiFi error: " + e.getMessage(), Toast.LENGTH_SHORT);
            return;
        }

        new Thread(() -> {
            try {
                // Android scans once when asked and then not again for a long time, so the access point
                // must be up by then. The camera reports it as on a few seconds before it can be found.
                for (int i = 0; mustTurnOn && wifiApState != 1 && i < 25; i++) Thread.sleep(200);
                Thread.sleep(mustTurnOn ? 4000 : 500);
            } catch (InterruptedException e) {
                e.printStackTrace();
            }

            try {
                helper.connectWifi(wifiSSID, wifiPSK, wifiBSSID);
            } catch (Exception e) {
                e.printStackTrace();
                showToast(_context.getString(R.string.str_camera_wifi_not_connected), Toast.LENGTH_SHORT);
            }
        }).start();
    }

    /** Leaves the camera's WiFi, or withdraws a connection request that is still waiting. */
    public void releaseWifi() {
        if (wiFiHelper != null) wiFiHelper.release();
    }

    public boolean isWifiConnected() {
        return wiFiHelper != null && wiFiHelper.isConnected();
    }

    //endregion

    public boolean removeBtBond() {
        shutterHandler.removeCallbacksAndMessages(null); // nothing more to say about a forgotten camera
        stopOwedSince = 0;
        disconnectGoProDevice();

        try {
            Method m = bluetoothDevice.getClass().getMethod("removeBond", (Class<?>[]) null);
            Object result = m.invoke(bluetoothDevice, (Object[]) null);

            if (result != null && (boolean) result) {
                btPaired = false;
                return true;
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
        return false;
    }

    //region Helpers
    private Timer shutterWatchdogTimer = new Timer();
    private Date lastVideoProgressReceived = new Date();

    private void initShutterWatchdog() {
        TimerTask timerTask = new TimerTask() {
            @Override
            public void run() {
                long now = new Date().getTime();

                if (now - lastVideoProgressReceived.getTime() > 1500) {
                    isRecording = false;
                    shutterWatchdogTimer.cancel();
                    shutterWatchdogTimer.purge();
                }
            }
        };

        shutterWatchdogTimer = new Timer();
        shutterWatchdogTimer.schedule(timerTask, 0, 500);
    }

    private void initTimedActions() {
        actionTimer.cancel();
        actionTimer.purge();

        lastKeepAlive = new Date();
        lastMemoryQuery = new Date();
        lastOtherQueries = new Date();
        lastBatteryRead = new Date();
        lastSettingUpdate = new Date();

        TimerTask timedActions = new TimerTask() {
            @Override
            public void run() {
                if (btConnectionStage < BT_CONNECTED) return;

                long now = new Date().getTime();

                // Send "keep alive" every 60 or 3 seconds
                if (now - lastKeepAlive.getTime() > keepAliveInterval) {
                    if (!isRecording && (!((MyApplication) _application).isAppPaused() || ((MyApplication) _application).shouldKeptAliveWhenPaused()))
                        keepAlive();
                    lastKeepAlive = new Date();
                }

                // Query "Remaining space"
                if ((!autoValueUpdatesRegistered || Objects.equals(remainingMemory, "NC")) && now - lastMemoryQuery.getTime() > 7000) {
                    getMemory();
                    lastMemoryQuery = new Date();
                }

                // Often only while a screen shows the settings: every round reads all of them
                boolean settingsNeeded = !settingsListeners.isEmpty() || goSettings.isEmpty();
                if (now - lastSettingUpdate.getTime() > (settingsNeeded ? 5000 : 30000)) {
                    lastSettingUpdate = new Date();
                    // update settings
                    if (providesAvailableOptions) getAvailableOptions();
                    else getAllSettings();
                }

                // Some other queries
                if (now - lastOtherQueries.getTime() > 3000) {
                    if (!autoValueUpdatesRegistered || Objects.equals(preset.getTitle(), "NC")) {
                        getCurrentPreset();
                        getCurrentMode();
                    }

                    if (Objects.equals(wifiPSK, "")) {
                        readWifiApPw();
                    }

                    if (!autoValueUpdatesRegistered && registerForAutoValueUpdatesCounter < 4) {
                        registerForAutoValueUpdatesCounter++;
                        registerForAllStatusValueUpdates();
                    } else if (!autoValueUpdatesRegistered) {
                        showToast(String.format(res.getString(R.string.str_connect_cam_problem), displayName), Toast.LENGTH_SHORT);

                        Log.e("registerForAutoValueUpdates", "max tries reached");
                        disconnectGoProDevice();
                    }

                    readBtRssi();

                    lastOtherQueries = new Date();
                }

                // Read "Battery level"
                if ((!autoValueUpdatesRegistered || remainingBatteryPercent == 0) && now - lastBatteryRead.getTime() > 10000) {
                    getBatteryLevel();
                    lastBatteryRead = new Date();
                }

            }
        };

        actionTimer = new Timer();
        actionTimer.schedule(timedActions, 0, 250);
    }

    private void showToast(String text, int duration) {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                Toast.makeText(_context, text, duration).show();
            } catch (Exception ignore) {

            }
        });
    }

    //endregion
}
