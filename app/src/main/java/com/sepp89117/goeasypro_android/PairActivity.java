package com.sepp89117.goeasypro_android;

import static com.sepp89117.goeasypro_android.gopro.GoProDevice.BT_CONNECTED;
import static com.sepp89117.goeasypro_android.gopro.GoProDevice.BT_CONNECTING;
import static com.sepp89117.goeasypro_android.gopro.GoProDevice.BT_FETCHING_DATA;
import static com.sepp89117.goeasypro_android.gopro.GoProDevice.BT_NOT_CONNECTED;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.Animation;
import android.view.animation.AnimationUtils;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;

import com.sepp89117.goeasypro_android.gopro.GoProDevice;

import java.util.ArrayList;
import java.util.Objects;

public class PairActivity extends AppCompatActivity {
    private boolean receiverRegistered = false;
    private ListView listView;
    private ArrayList<String> mDeviceStrList;
    private final ArrayList<Integer> colors = new ArrayList<>(); // of the lines in mDeviceStrList
    private ArrayList<GoProDevice> pairedGoProDevices;
    private ArrayList<GoProDevice> newGoProDevices;
    private BluetoothAdapter bluetoothAdapter;
    private ImageView bt_search_symbol;
    private Button btn_scan;
    private Animation fadeAnimation;

    private static final int LIGHT_BLUE = Color.argb(255, 0, 0x9F, 0xe0);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_pair);

        //get globals
        bluetoothAdapter = getSystemService(BluetoothManager.class).getAdapter();
        pairedGoProDevices = ((MyApplication) this.getApplication()).getGoProDevices();

        newGoProDevices = new ArrayList<>();

        //set mDeviceStrList
        mDeviceStrList = new ArrayList<>();

        listView = findViewById(R.id.file_listView);
        listView.setOnItemClickListener((parent, view, position, id) -> {
            GoProDevice newGoProDevice = newGoProDevices.get(position);
            if (!newGoProDevice.btPaired) {
                AlertDialog alert = new AlertDialog.Builder(PairActivity.this)
                        .setTitle(getString(R.string.str_pairing_title))
                        .setMessage(getString(R.string.str_pairing_message))
                        .setCancelable(true)
                        .create();
                alert.show();

                show(position, newGoProDevice, R.string.str_status_pairing, LIGHT_BLUE);
                newGoProDevice.pair(
                        paired -> {
                            if (paired) {
                                pairedGoProDevices.add(newGoProDevice);
                                newGoProDevice.connectBt(
                                        connected -> {
                                            alert.dismiss();
                                            if (connected)
                                                show(position, newGoProDevice, R.string.str_status_connected, Color.GREEN);
                                            else
                                                show(position, newGoProDevice, R.string.str_status_disconnected, Color.RED);
                                        });
                            } else {
                                alert.dismiss();
                                show(position, newGoProDevice, R.string.str_status_not_paired, Color.RED);
                                Toast.makeText(getApplicationContext(), getString(R.string.str_pairing_failed, newGoProDevice.btDeviceName), Toast.LENGTH_SHORT).show();
                            }
                        });
            } else {
                if (newGoProDevice.btConnectionStage != BT_NOT_CONNECTED) {
                    Toast.makeText(getApplicationContext(), getString(R.string.str_device_already_connected), Toast.LENGTH_SHORT).show();
                } else {
                    show(position, newGoProDevice, R.string.str_status_connecting, LIGHT_BLUE);
                    newGoProDevice.connectBt(connected -> {
                        if (connected) {
                            if (newGoProDevice.btConnectionStage == BT_CONNECTED) {
                                show(position, newGoProDevice, R.string.str_status_connected, Color.GREEN);
                            } else if (newGoProDevice.btConnectionStage == BT_CONNECTING || newGoProDevice.btConnectionStage == BT_FETCHING_DATA) {
                                show(position, newGoProDevice, R.string.str_status_connecting, LIGHT_BLUE);
                            } else {
                                show(position, newGoProDevice, R.string.str_status_disconnected, Color.RED);
                            }
                        } else {
                            show(position, newGoProDevice, R.string.str_status_disconnected, Color.RED);
                        }
                    });
                }
            }
        });
        setListAdapter();

        bt_search_symbol = findViewById(R.id.bt_search_symbol);
        btn_scan = findViewById(R.id.buttonScan);
        fadeAnimation = AnimationUtils.loadAnimation(this, R.anim.tween);

        if (isBtEnabled()) {
            findBtDevices();
        }
    }


    public void onClickScan(View v) {
        if (isBtEnabled()) {
            findBtDevices();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        try {
            unregisterReceiver(receiver);
        } catch (Exception ignored) {

        }
    }

    @SuppressLint("MissingPermission")
    private void findBtDevices() {
        // Register for broadcasts when a device is discovered.
        if (!receiverRegistered) {
            receiverRegistered = true;
            registerReceiver(receiver, new IntentFilter(BluetoothDevice.ACTION_FOUND));
            registerReceiver(receiver, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED));
            registerReceiver(receiver, new IntentFilter(BluetoothAdapter.ACTION_DISCOVERY_STARTED));
            registerReceiver(receiver, new IntentFilter(BluetoothAdapter.ACTION_DISCOVERY_FINISHED));
        }

        bluetoothAdapter.startDiscovery();
    }

    private void show(int position, GoProDevice camera, int status, int color) {
        runOnUiThread(() -> {
            mDeviceStrList.set(position, camera.btDeviceName + "\n" + getString(status));
            colors.set(position, color);
            setListAdapter();
        });
    }

    private void setListAdapter() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {

                listView.setAdapter(new ArrayAdapter<String>(getApplicationContext(), R.layout.bt_listitem, mDeviceStrList) {
                    @NonNull
                    @Override
                    public View getView(int position, View convertView, @NonNull ViewGroup parent) {
                        TextView textView = (TextView) super.getView(position, convertView, parent);

                        textView.setTextColor(colors.get(position));
                        return textView;
                    }
                });
            }
        });
    }

    @SuppressLint("MissingPermission")
    // Create a BroadcastReceiver for ACTION_FOUND.
    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (BluetoothDevice.ACTION_FOUND.equals(action)) {
                // Discovery has found a device. Get the BluetoothDevice
                // object and its info from the Intent.
                BluetoothDevice device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                String deviceName = device.getName();
                String deviceHardwareAddress = device.getAddress(); // MAC address

                //iterate paired devices for equals
                for (int i = 0; i < pairedGoProDevices.size(); i++) {
                    String iAddress = pairedGoProDevices.get(i).btMacAddress;
                    if (Objects.equals(iAddress, deviceHardwareAddress)) {
                        pairedGoProDevices.get(i).camBtAvailable = true;
                        return;
                    }
                }

                //is not a paired device
                if (deviceName != null && deviceName.contains("GoPro ")) {
                    GoProDevice goProDevice = ((MyApplication) getApplication()).getOrCreateCamera(device);
                    goProDevice.btMacAddress = deviceHardwareAddress;
                    goProDevice.camBtAvailable = true;

                    for (int i = 0; i < newGoProDevices.size(); i++) {
                        String iAddress = newGoProDevices.get(i).btMacAddress;
                        if (Objects.equals(iAddress, deviceHardwareAddress)) {
                            return;
                        }
                    }

                    newGoProDevices.add(goProDevice);
                    mDeviceStrList.add("");
                    colors.add(Color.RED);
                    show(mDeviceStrList.size() - 1, goProDevice, R.string.str_status_not_paired, Color.RED);
                }
            } else if (BluetoothAdapter.ACTION_STATE_CHANGED.equals(action)) {
                if (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, -1) == BluetoothAdapter.STATE_OFF) {
                    isBtEnabled();
                }
            } else if (BluetoothAdapter.ACTION_DISCOVERY_STARTED.equals(action)) {
                btn_scan.setEnabled(false);
                //Toast.makeText(getApplicationContext(), "Discovering nearby bluetooth devices...", Toast.LENGTH_SHORT).show();
                bt_search_symbol.setVisibility(View.VISIBLE);
                bt_search_symbol.startAnimation(fadeAnimation);
            } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(action)) {
                btn_scan.setEnabled(true);
                fadeAnimation.cancel();
                bt_search_symbol.setVisibility(View.INVISIBLE);
                //Toast.makeText(getApplicationContext(), "Discovery finished!", Toast.LENGTH_SHORT).show();
            }
        }
    };

    private boolean isBtEnabled() {
        //check bluetooth is enabled
        if (!bluetoothAdapter.isEnabled()) {
            //request bluetooth enable
            Intent enableBtIntent = new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE);
            startActivityIntent.launch(enableBtIntent);
            return false;
        }
        return true;
    }

    //on activate bt result
    ActivityResultLauncher<Intent> startActivityIntent = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (isBtEnabled()) {
                    findBtDevices();
                }
            });
}