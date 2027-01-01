# GoPro 設定清單：Hero 9、10、12 實際回報

三台合計 106 個。官方 SDK（0.22.0）有寫的 40 個，沒寫的 66 個。

- 由 `results/` 的量測結果和 App 的 `go_settings.json` 整理，2027-01-01。
- 沒有傾斜角度或水平儀的數值：只有水平鎖定（165、166）的開關。狀態 86 只分辨相機是正放、倒放還是側放，不是角度。
- 名稱取自 App 內附的對照表（來自原專案 GoEasyPro）；表上沒有、但官方有的，用官方名稱。
- ✓：那台有回報這個設定。有回報不代表能改，也不代表在目前的模式有作用。
- 另有 229（Digital Lens，官方沒寫）：三台單獨問都會回答，但不在這份「全部設定」的回覆裡，所以沒有計入。

## 官方有寫（40）

| 編號 | 名稱 | Hero 9 | Hero 10 | Hero 12 | 已知選項 |
|---|---|---|---|---|---|
| 2 | Resolution | ✓ | ✓ | ✓ | 4K、4K SuperView、2.7K、2.7K SuperView、2.7K 4:3、1440…共 36 個 |
| 3 | Frames Per Second | ✓ | ✓ | ✓ | 240、120、100、90、80、60…共 14 個 |
| 5 | Interval | ✓ | ✓ | ✓ | 0.5 Seconds、1 Second、2 Seconds、5 Seconds、10 Seconds、30 Seconds…共 12 個 |
| 30 | Interval | ✓ | ✓ | ✓ | 1 Photo / 0.5 Sec、1 Photo / 1 Sec、1 Photo / 2 Sec、5 seconds、10 seconds、1 Photo / 5 Sec…共 26 個 |
| 32 | Interval | ✓ | ✓ | ✓ | Continuous、15 Seconds、20 Seconds、30 Seconds、4 Seconds、5 Seconds…共 21 個 |
| 43 | Field of View | ✓ | ✓ | ✓ | Wide、Medium、Narrow、Superview、Linear |
| 59 | Auto Off | ✓ | ✓ | ✓ | NEVER、1 MIN、2 MIN、3 MIN、5 MIN、15 MIN…共 7 個 |
| 83 | GPS | ✓ | ✓ | – | OFF、ON |
| 88 | LCD Brightness | ✓ | ✓ | ✓ | 10%、20%、30%、40%、50%、60%…共 10 個 |
| 91 | LED | ✓ | ✓ | ✓ | OFF、Front OFF、ON、All On、All Off、Front Off Only…共 7 個 |
| 108 | Aspect Ratio | – | – | ✓ | 4:3、16:9、8:7、9:16 |
| 121 | Lens | ✓ | ✓ | ✓ | Wide、Narrow、Superview、Linear、Narrow、Max SuperView…共 13 個 |
| 122 | Lens | ✓ | ✓ | ✓ | 12MP Wide、Linear、Wide、Max SuperView、Narrow、Wide…共 16 個 |
| 123 | Lens | ✓ | ✓ | ✓ | Linear、Wide、Max SuperView、Narrow、Wide、Linear…共 12 個 |
| 125 | Output | ✓ | ✓ | ✓ | Standard、Raw、HDR、SuperPhoto |
| 128 | Format | ✓ | ✓ | ✓ | Video、Photo、Photo、Video |
| 134 | Anti-Flicker | ✓ | ✓ | ✓ | 60Hz、50Hz、60Hz、50Hz |
| 135 | Hypersmooth | ✓ | ✓ | ✓ | Off、On、High、Boost、Auto Boost、Standard |
| 156 | Duration | ✓ | ✓ | ✓ | No Limit、15 Seconds、30 Seconds、1 Minute、5 Minutes、15 Minutes…共 12 個 |
| 157 | Duration | ✓ | ✓ | ✓ | No Limit、15 Seconds、30 Seconds、1 Minute、5 Minutes、15 Minutes…共 11 個 |
| 162 | Max Lens Mod Enable | ✓ | ✓ | – | OFF、ON |
| 167 | HindSight | ✓ | ✓ | ✓ | 15 Seconds、30 Seconds、Off |
| 168 | Scheduled Capture | ✓ | ✓ | ✓ | Off |
| 171 | Interval | – | – | ✓ | Off、0.5s、1s、2s、5s、10s…共 10 個 |
| 172 | Duration | – | – | ✓ | Off、15 Seconds、30 Seconds、1 Minute、5 Minutes、15 Minutes…共 10 個 |
| 173 | Video Performance Modes | – | ✓ | – | Maximum Video Performance、Extended Battery、Tripod / Stationary Video |
| 175 | Controls | – | – | ✓ | Easy、Pro |
| 176 | Speed | – | – | ✓ | 8x Ultra Slo-Mo、4x Super Slo-Mo、2x Slo-Mo、1x Speed / Low Light、4x Super Slo-Mo、2x Slo-Mo…共 90 個 |
| 178 | Wi-fi Band | – | – | ✓ | 2.4GHz、5GHz |
| 179 | Trail Length | – | – | ✓ | Short、Long、Max |
| 182 | Bit Rate | – | – | ✓ | Standard、High |
| 183 | Bit Depth | – | – | ✓ | 8-Bit、10-Bit |
| 184 | Profiles | – | – | ✓ | Standard、HDR、Log、HLG HDR |
| 186 | Video Mode | – | – | ✓ | Highest Quality、Standard Quality、Basic Quality、Standard Video、HDR Video |
| 187 | Lapse Mode | – | – | ✓ | TimeWarp、Star Trails、Light Painting、Vehicle Lights、Max TimeWarp、Max Star Trails…共 10 個 |
| 189 | Max Lens Mod | – | – | ✓ | None、Max Lens 1.0、Max Lens 2.0、Ultra Wide、Macro、ND 4…共 11 個 |
| 190 | Max Lens Mod Enable | – | – | ✓ | Off、On |
| 191 | Photo Mode | – | – | ✓ | Super Photo、Night Photo |
| 192 | Aspect Ratio | – | – | ✓ | 4:3、16:9、8:7 |
| 193 | Framing | – | – | ✓ | Widescreen、Vertical、Full Frame、Traditional、Widescreen、Full Frame…共 8 個 |

## 官方沒寫，但知道名稱（66）

| 編號 | 名稱 | Hero 9 | Hero 10 | Hero 12 | 已知選項 |
|---|---|---|---|---|---|
| 6 | Interval | ✓ | ✓ | ✓ | Max、5 Minutes、20 Minutes、60 Minutes、120 Minutes |
| 13 | ISO Max | ✓ | ✓ | ✓ | 6400、1600、400、3200、800、1200…共 10 個 |
| 19 | Shutter | ✓ | ✓ | ✓ | Auto、2 Seconds、5 Seconds、10 Seconds、15 Seconds、20 Seconds…共 7 個 |
| 24 | ISO Max | ✓ | ✓ | ✓ | 800、400、200、100、1600、3200 |
| 31 | Shutter | ✓ | ✓ | ✓ | Auto、2 Seconds、5 Seconds、10 Seconds、15 Seconds、20 Seconds…共 9 個 |
| 37 | ISO Max | ✓ | ✓ | ✓ | 800、400、200、100、1600、3200 |
| 41 | Resolution | ✓ | ✓ | ✓ | 4K、4K SuperView、2.7K、2.7K SuperView、2.7K 4:3、1440…共 17 個 |
| 42 | Frames Per Second | ✓ | ✓ | ✓ | 240、120、100、90、80、60…共 14 個 |
| 44 | BNR Resolution | ✓ | ✓ | ✓ | 4K、4K SuperView、2.7K、2.7K SuperView、2.7K 4:3、1440…共 17 個 |
| 45 | BNR Frames Per Second | ✓ | ✓ | ✓ | 240、120、100、90、80、60…共 14 個 |
| 47 | Window Size | ✓ | ✓ | ✓ | Default、240、240 3:4 Subsample、240 1:2 Subsample、480、480 3:4 Subsample…共 11 個 |
| 48 | Privacy | ✓ | ✓ | – | Ask、Public、Hidden |
| 54 | Quick Capture | ✓ | ✓ | ✓ | OFF、ON |
| 60 | Secondary Stream GOP Size | ✓ | ✓ | – | Default、3、4、8、15、30 |
| 61 | Secondary Stream IDR Interval | ✓ | ✓ | – | Default、1、2、4 |
| 62 | Secondary Stream Bit Rate | ✓ | ✓ | ✓ | 250 Kbps、400 Kbps、600 Kbps、700 Kbps、800 Kbps、1 Mbps…共 12 個 |
| 64 | Secondary Stream Window Size | ✓ | ✓ | ✓ | Default、240、240 3:4 Subsample、240 1:2 Subsample、480、480 3:4 Subsample…共 13 個 |
| 65 | GOP Size | ✓ | ✓ | – | Default、3、4、8、15、30 |
| 66 | IDR Interval | ✓ | ✓ | – | Default、1、2、4 |
| 67 | Bit Rate | ✓ | ✓ | – | 250 Kbps、400 Kbps、600 Kbps、700 Kbps、800 Kbps、1 Mbps…共 12 個 |
| 75 | ISO Min | ✓ | ✓ | ✓ | 800、400、200、100、1600、3200 |
| 76 | ISO Min | ✓ | ✓ | ✓ | 800、400、200、100、1600、3200 |
| 79 | Audio Protune | ✓ | – | – | Off、On |
| 84 | Language | ✓ | ✓ | ✓ | English、Chinese、German、Italian、Spanish、Japanese…共 12 個 |
| 85 | Voice Control Language | ✓ | ✓ | ✓ | English - US、English - UK、English - AUS、German、French、Italian…共 15 個 |
| 86 | Voice Control Enable | ✓ | ✓ | ✓ | OFF、ON |
| 87 | Beeps | ✓ | ✓ | ✓ | Mute、Low、Medium、Medium、High |
| 96 | No Audio Track | ✓ | – | – | OFF、ON |
| 102 | ISO Min | ✓ | ✓ | ✓ | 6400、1600、400、3200、800、200…共 8 個 |
| 103 | Auto Lock | ✓ | ✓ | ✓ | Off、On、On、On |
| 104 | Wake On Voice | ✓ | – | – | OFF、ON |
| 105 | Photo Timer | ✓ | ✓ | ✓ | Off、3 Seconds、10 Seconds |
| 106 | Video Compression | ✓ | ✓ | – | Compatible、HEVC、H.264 + HEVC |
| 111 | Speed | ✓ | ✓ | ✓ | 15X、30X、2X、5X、10X、Auto |
| 112 | Landscape Lock | ✓ | ✓ | ✓ | OFF、UP、DOWN、Landscape、All、Locked 0…共 10 個 |
| 114 | Protune | ✓ | ✓ | ✓ | OFF、ON |
| 115 | White Balance | ✓ | ✓ | ✓ | Auto、5500K、6500K、Native、4000K、6000K…共 11 個 |
| 116 | Color | ✓ | ✓ | ✓ | GoPro、Flat、Natural、Log、Vibrant、GP-Log |
| 117 | Sharpness | ✓ | ✓ | ✓ | High、Medium、Low |
| 118 | EV Comp | ✓ | ✓ | ✓ | 2.0、1.5、1.0、0.5、0.0、-0.5…共 9 個 |
| 124 | Bit Rate | ✓ | ✓ | – | Low、High、Standard |
| 126 | Output | ✓ | ✓ | ✓ | Standard、Raw |
| 129 | Lower Left | ✓ | ✓ | ✓ | Off、Zoom、Lens、Slo-Mo、Low Light、White Balance…共 44 個 |
| 130 | Lower Right | ✓ | ✓ | ✓ | Off、Zoom、Lens、Slo-Mo、Low Light、White Balance…共 44 個 |
| 131 | Upper Left | ✓ | ✓ | ✓ | Off、Zoom、Lens、Slo-Mo、Low Light、White Balance…共 44 個 |
| 132 | Upper Right | ✓ | ✓ | ✓ | Off、Zoom、Lens、Slo-Mo、Low Light、White Balance…共 44 個 |
| 133 | MegaPixels | ✓ | – | – | 8MP、12MP、12MP、8MP |
| 139 | RAW Audio | ✓ | ✓ | ✓ | Low、Medium、High、Off |
| 144 | Mode | ✓ | ✓ | ✓ | Video、Time Lapse Video、Looping、Single Photo、Photo、Night Photo…共 17 個 |
| 145 | Shutter | ✓ | ✓ | ✓ | Auto、1/24、1/25、1/30、1/48、1/50…共 62 個 |
| 146 | Shutter | ✓ | ✓ | ✓ | Auto、1/125、1/250、1/500、1/1000、1/2000 |
| 147 | Burst Rate | ✓ | ✓ | ✓ | 3 Photos / 1 Second、5 Photos / 1 Second、10 Photos / 1 Second、10 Photos / 3 Seconds、30 Photos / 1 Second、30 Photos / 3 Seconds…共 13 個 |
| 148 | Max HyperSmooth | ✓ | ✓ | ✓ | OFF、ON、Standard |
| 149 | Wind | ✓ | ✓ | ✓ | Off、On、Auto、On |
| 153 | Mode Button | ✓ | ✓ | ✓ | RealTime、HiLight、Speed Ramp |
| 154 | Front LCD Mode | ✓ | ✓ | ✓ | Screen Off、Status Only、Actual View、Full Screen |
| 155 | Speed Ramp | ✓ | ✓ | – | 1X、1/2X、1X、1/2X、Real Speed、Half Speed |
| 158 | Screen Saver Front | ✓ | ✓ | ✓ | Never、Match Rear Screen、1 Min、2 Min、3 Min、5 Min |
| 159 | Screen Saver Rear | ✓ | ✓ | ✓ | Never、1 Min、2 Min、3 Min、5 Min |
| 160 | Bit Rate | ✓ | ✓ | ✓ | Standard、High |
| 161 | Default Mode | ✓ | ✓ | ✓ | Last Used Video、Last Used Photo、Last Used Time Lapse、Last Used Video、Last Used Photo、Last Used Time Lapse…共 8 個 |
| 163 | Max Lens Mod | ✓ | ✓ | – | OFF、ON |
| 164 | Media Mod | ✓ | ✓ | ✓ | Front、Back、Front + Back、Camera Mics |
| 165 | Horizon Lock | ✓ | ✓ | ✓ | Off、On |
| 166 | Horizon Lock | ✓ | ✓ | ✓ | Off、On |
| 169 | Mods | ✓ | ✓ | ✓ | Standard Mic、Standard Mic+、Powered Mic、Powered Mic+、Line In |
