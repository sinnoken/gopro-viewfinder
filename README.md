# Viewfinder for GoPro

[繁體中文](README.zh-TW.md)

Use your Android phone as a wireless viewfinder: open the app and see what the camera sees. Made for placing a GoPro where you can't look at its screen.

<p>
  <img src="docs/screenshots/en_preview.png" width="49%" alt="Preview with grid and center lines">
  <img src="docs/screenshots/en_hot.png" width="49%" alt="Recording, with warnings">
</p>
<p>
  <img src="docs/screenshots/en_recording_portrait.png" width="24%" alt="Recording, phone upright">
  <img src="docs/screenshots/en_choose.png" width="24%" alt="Several cameras are on">
  <img src="docs/screenshots/en_failed.png" width="24%" alt="No connection">
</p>

<sub>Real app screens, drawn by the automated tests. The picture inside the preview is an illustration.</sub>

- One paired camera connects by itself. With several, the app opens the one that is switched on and asks only when more than one is.
- The camera's settings, battery and recording time stay above the picture, the buttons beside the shutter. Tap the picture to clear it.
- On Auto, a GoPro doesn't tell which shutter speed or ISO it picked, so the app shows "Auto".
- No Location switch needed from Android 12.

**Status:** early version. Made for HERO9, HERO10 and HERO12 Black. All three tested on a Pixel 8a (Android 16).

## Use

1. Download the APK from [Releases](../../releases) and install it.
2. First time: allow "Nearby devices", put the camera in pairing mode and tap **Add camera**. Confirm once when Android asks about the camera's Wi-Fi.
3. After that: switch the camera on and open the app.

A HERO12 shows the picture while it records. A HERO9 or HERO10 gives none during a recording; it comes back afterwards, soonest when you start the recording in this app. If the connection is unstable, set the camera's Wi-Fi band to 2.4 GHz.

## Several cameras from a browser

[`web/`](web/) holds Multicam Remote, a separate web app that starts and stops several cameras at once over Bluetooth. It has no preview and doesn't share code with the Android app. Tried with HERO9, 10 and 12 on a Windows PC; still a test version.

<p align="center">
  <img src="docs/screenshots/web_en_laptop.png" width="74%" alt="Four cameras recording, on a computer">
  <img src="docs/screenshots/web_en_phone.png" width="24%" alt="The cameras on a phone">
</p>

<sub>Demo mode: the cameras are simulated.</sub>

## Origin and license

Based on [GoEasyPro Android](https://github.com/sepp89117/GoEasyPro_Android) 1.8.2 by [sepp89117](https://github.com/sepp89117), who wrote the camera protocol, Bluetooth, Wi-Fi, media and settings code. Its full history is part of this repository, and its [original README](docs/README.upstream.md) lists features, credits and libraries. All of its functions are still there under **All functions**.

Modified by sinnoken since December 2026: new start screen, automatic camera choice, shorter preview delay, connection recovery, own application ID.

License: [GPL-3.0](LICENSE.md), as the original.

This is an unofficial app, not affiliated with or endorsed by GoPro, Inc. GoPro and HERO are trademarks of GoPro, Inc.
