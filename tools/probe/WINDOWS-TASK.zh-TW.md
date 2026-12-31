# 任務：在 Windows 上測 GoPro 重連

給在 Windows 執行的 Claude Code。用繁體中文回報，先講結論。

## 要回答的問題

Hero 10 在 macOS 上斷線後連不回來：連線一建立就斷，系統錯誤碼 762、634，要在相機叫出配對畫面才會好。同一台接 Android 手機正常。官方 gopro/OpenGoPro 的 #656、#597 有相同案例。**同一台 Hero 10 在 Windows 上會不會也這樣？** 目前沒有人確認過。

## 準備

1. 確認有 Node 22 以上、Google Chrome、藍牙已開啟。
2. 在 `web/` 執行 `npm ci`，然後在 `tools/probe` 執行 `node test.mjs`，要看到 `ALL PASSED`。先設定 `CHROME_PATH` 為 chrome.exe 的完整路徑。
3. 請使用者：關掉手機的 GoPro 取景器和其他會連相機的程式；相機開機並叫出配對畫面（偏好設定 → 無線連線 → 連接裝置 → GoPro Quik App）。
4. Windows 跳出配對視窗時，由使用者按同意。

## 要測的（在 `tools/probe`）

名稱用相機藍牙名稱的後四碼。Hero 10 是 `4582`，Hero 12 是 `5303`。

1. `node run.mjs --name 4582 --tests read,reconnect --rounds 5`
2. 重連都成功，才做：`node run.mjs --name 4582 --tests reconnect-recording --rounds 3`
3. `node run.mjs --name 4582 --tests control,rules,sleep`
   再請使用者站到相機旁，跑 `--tests button`，照畫面指示按相機快門
4. Hero 12 重複 1～3 當對照。
5. `node compare.mjs results/*.json > protocol-matrix.md`

這一次跑過後不要再叫出配對畫面，除非連不回來；叫出過要記下來，因為那會改變結果。

## 另外要測：兩台裝置同時連一台相機

照 `README.zh-TW.md` 的「兩台裝置同時連一台相機」做，先 Hero 12 再 Hero 10。只有這一項要請使用者打開手機的取景器，其他項目都要關掉。用 `--tests read,rules,button`。

## 規則

- 第 2、3 項會錄影、拍照、切換模式、開關 Wi‑Fi，開始前先告訴使用者。
- 連不回來時相機可能還在錄影：請使用者按快門停止。
- 不要格式化記憶卡、刪除影片、改相機設定或重設連線；需要重設時先問使用者。
- 不要改 `app/`、`web/` 的程式，不要發布版本。
- `results/*.json` 不含序號和 Wi‑Fi 名稱，可以提交；提交到 `windows-test` 分支，推送前先問使用者。

## 回報

- 每台重連成功幾次、每次幾秒；錄影中斷線的另外列。
- 連不回來時，附 `results` 裡那幾次的 `error` 和 `steps`，看卡在哪一步。
- 一句結論：Windows 能不能取代 Mac 控制 Hero 10。
- 沒測到的要明講，不要推測。
