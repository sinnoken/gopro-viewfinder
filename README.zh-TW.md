# 取景器 for GoPro

[English](README.md)

把 Android 手機當成 GoPro 的無線取景螢幕：打開 app 就看到相機的畫面。適合把 GoPro 架在看不到螢幕的位置。

- 只配對一台時自動連線；配對多台時自動找有開機的那台，同時開好幾台才會問。
- 畫面上只有影像、九宮格、中心線和快門，其他按鈕點一下畫面才出現。
- Android 12 以上不用開定位。

**目前狀態：** 早期版本，以 Hero 9、10、12 和 Android 13 為目標，還沒有實機測試。

## 使用

1. 到 [Actions](../../actions) 最新一次成功（綠勾）的執行，在「Artifacts」下載 APK 並安裝（需登入 GitHub）。
2. 第一次使用：允許「鄰近裝置」權限，相機進入配對模式，按「配對相機」。系統詢問是否連接相機的 WiFi 時，按連線。
3. 之後只要相機開機、打開 app。

Hero 9 和 10 錄影時預計不會有預覽，停止錄影後畫面會自動回來。連線不穩時，請把相機的 WiFi 頻段改成 2.4 GHz。

## 來源與授權

改自 [sepp89117](https://github.com/sepp89117) 的 [GoEasyPro Android](https://github.com/sepp89117/GoEasyPro_Android) 1.8.2。相機協定、藍牙、WiFi、媒體與設定的程式都出自原作者，完整 commit 紀錄保留在這個 repo，功能、致謝與函式庫清單見[原版 README](README.upstream.md)。原版功能都在「更多」裡。

sinnoken 自 2026 年 12 月起修改：新的啟動畫面、自動選台、縮短預覽延遲、斷線恢復、獨立的 app ID。

授權：[GPL-3.0](LICENSE.md)，與原版相同。

這是非官方 app，與 GoPro, Inc. 沒有關係，也未獲其認可。GoPro 與 HERO 是 GoPro, Inc. 的商標。
