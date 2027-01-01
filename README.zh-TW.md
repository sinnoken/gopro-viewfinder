# 取景器 for GoPro

[English](README.md)

把 Android 手機當成 GoPro 的無線取景螢幕：打開 app 就看到相機的畫面。適合把 GoPro 架在看不到螢幕的位置。

<p>
  <img src="docs/screenshots/zh_preview.png" width="49%" alt="預覽畫面，含九宮格和中心線">
  <img src="docs/screenshots/zh_hot.png" width="49%" alt="錄影中與警告">
</p>
<p>
  <img src="docs/screenshots/zh_recording_portrait.png" width="24%" alt="直拿手機、錄影中">
  <img src="docs/screenshots/zh_choose.png" width="24%" alt="同時開著多台時選相機">
  <img src="docs/screenshots/zh_failed.png" width="24%" alt="連不到相機">
</p>

<sub>畫面由自動測試以實際的 app 介面產生，預覽裡的風景是示意圖。</sub>

- 只配對一台時自動連線；配對多台時自動找有開機的那台，同時開好幾台才會問。
- 上方固定顯示相機設定、電量和錄影時間，按鈕固定在快門旁；點一下畫面可以全部收起。
- 設成自動時，GoPro 不會回報當下的快門和 ISO，所以顯示「自動」。
- Android 12 以上不用開定位。

**狀態**：早期版本，以 Hero 9、10、12 Black 為目標。三台都搭配 Pixel 8a（Android 16）實測過。

## 使用

1. 到 [Releases](../../releases) 下載 APK 並安裝。
2. 第一次使用：允許「鄰近裝置」權限，相機進入配對模式，按「加入相機」。系統詢問是否連接相機的 Wi-Fi 時，按連線。
3. 之後只要相機開機、打開 app。

Hero 12 錄影時也看得到畫面。Hero 9、10 錄影時相機不提供畫面，停止後會自動回來；從 App 按快門，畫面回來得最快。連線不穩時，請把相機的 Wi-Fi 頻段改成 2.4 GHz。

## 用瀏覽器控制多台相機

[`web/`](web/README.zh-TW.md) 是獨立的網頁 app「Multicam Remote」，用藍牙同時控制多台相機開拍和停止。它沒有預覽畫面，也沒有和 Android app 共用程式碼。已在 Windows 電腦上用 Hero 9、10、12 試過，仍是測試版。

<p align="center">
  <img src="docs/screenshots/web_zh_laptop.png" width="74%" alt="電腦上同時控制四台相機，錄影中">
  <img src="docs/screenshots/web_zh_phone.png" width="24%" alt="手機上的相機清單">
</p>

<sub>示範模式的畫面，相機是模擬的。</sub>

## 來源與授權

改自 [sepp89117](https://github.com/sepp89117) 的 [GoEasyPro Android](https://github.com/sepp89117/GoEasyPro_Android) 1.8.2。相機協定、藍牙、Wi-Fi、媒體與設定的程式都出自原作者，完整 commit 紀錄保留在這個 repo，功能、致謝與函式庫清單見[原版 README](docs/README.upstream.md)。原版功能都在「完整功能」裡。

sinnoken 自 2026 年 12 月起修改：新的啟動畫面、自動選台、縮短預覽延遲、斷線恢復、獨立的 app ID。

授權：[GPL-3.0](LICENSE.md)，與原版相同。

這是非官方 app，與 GoPro, Inc. 沒有關係，也未獲其認可。GoPro 與 HERO 是 GoPro, Inc. 的商標。
