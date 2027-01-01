# Multicam Remote

[繁體中文（完整說明）](README.zh-TW.md)

A browser remote for several GoPro cameras at once, over Web Bluetooth: start, stop, tag, load presets, switch the camera WiFi, sleep. Shows battery, free space, recording time and heat warnings per camera. It can be installed as an app (PWA) and starts offline.

Control only: no preview, no live stream, no downloads, no server. For a picture, use the Android app in [`app/`](../app).

<p align="center">
  <img src="../docs/screenshots/web_en_laptop.png" width="74%" alt="Four cameras recording, on a computer">
  <img src="../docs/screenshots/web_en_phone.png" width="24%" alt="The cameras on a phone">
</p>

<sub>Demo mode: the cameras are simulated.</sub>

**Status:** test version. Tried on a Windows PC with HERO9, 10 and 12: connecting, reconnecting, recording, stopping, photos, modes, waking up, and all three together. Android phones and other models have not been fully tested.

Needs Chrome or Edge on Android or a computer. Safari, iPhone, iPad and Firefox have no Web Bluetooth.

```bash
cd web
npm ci
npm run dev           # http://localhost:5173, add ?demo=1 for simulated cameras
npm run typecheck
npm test
npm run test:e2e      # uses the installed Chrome; set CHROME_PATH if it isn't /usr/bin/google-chrome
npm run build         # dist/, the installable version; serve over HTTPS
npm run build:single  # dist-single/index.html, one file
```

The code was written from a behavioural spec and the official [Open GoPro](https://github.com/gopro/OpenGoPro) SDK, not copied from the Android app. License: [GPL-3.0](../LICENSE.md), like the rest of this repository.

Unofficial, not affiliated with or endorsed by GoPro, Inc.
