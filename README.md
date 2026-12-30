# Viewfinder for GoPro

[繁體中文](README.zh-TW.md)

Use your Android phone as a wireless viewfinder: open the app and see what the camera sees. Made for placing a GoPro where you can't look at its screen.

- One paired camera connects by itself. With several, the app opens the one that is switched on and asks only when more than one is.
- The screen shows the picture, a grid with center lines and a shutter button. Tap the picture for everything else.
- No Location switch needed from Android 12.

**Status:** early version. Made for HERO9, HERO10 and HERO12 Black on Android 13; not yet tested on real devices.

## Use

1. Download the APK from the newest green run under [Actions](../../actions) (section "Artifacts", sign-in required) and install it.
2. First time: allow "Nearby devices", put the camera in pairing mode and tap **Pair a camera**. Confirm once when Android asks about the camera's WiFi.
3. After that: switch the camera on and open the app.

HERO9 and HERO10 are expected to stop the preview while they record; the picture comes back afterwards. If the connection is unstable, set the camera's WiFi band to 2.4 GHz.

## Origin and license

Based on [GoEasyPro Android](https://github.com/sepp89117/GoEasyPro_Android) 1.8.2 by [sepp89117](https://github.com/sepp89117), who wrote the camera protocol, Bluetooth, WiFi, media and settings code. Its full history is part of this repository, and its [original README](README.upstream.md) lists features, credits and libraries. All of its functions are still there under **More**.

Modified by sinnoken since December 2026: new start screen, automatic camera choice, shorter preview delay, connection recovery, own application ID.

License: [GPL-3.0](LICENSE.md), as the original.

This is an unofficial app, not affiliated with or endorsed by GoPro, Inc. GoPro and HERO are trademarks of GoPro, Inc.
