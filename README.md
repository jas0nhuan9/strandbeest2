# Theo Jansen's Strandbeest — 3D 互動式仿生獸模擬器

以 **React 18 + TypeScript + Three.js + 自訂 GLSL Shader + Web Audio API** 打造的互動式 3D 海灘仿生獸（Strandbeest）模擬器。本專案不使用物理引擎近似，而是以**解析幾何圓-圓交點**精確求解 Theo Jansen 經典 11 連桿（「Holy Numbers」），並結合程序化夕陽海岸、濕沙鏡面反射、多排交錯足跡、機構可視化模式與即時合成海浪海風音效。

## 核心功能

- **精確 11 連桿幾何求解器（無物理引擎）**
  - 採用 Theo Jansen 經典 13 個神聖數字（11 根連桿長度 `b`–`m` + 2 個固定機架偏置 `a`, `l`），透過精確 2D 圓-圓交點計算每一幀所有關節位置。
  - **單排 26 隻非鏡像機械腿（`NUM_LEGS = 26`）**共用單一偏置曲軸，並將 26 個曲軸相位均勻分佈於 `1.75` 個完整 360° 週期，使每一瞬間約有 31%（約 8 隻腿）平貼沙地，形成流暢的波浪步態。
- **零滑動接地推進計算**
  - 機身前進位移（`deltaWorldX`）直接由當前處於接地階段的足墊水平位移加權積分得出，確保落地的黑色足墊緊貼沙地、完全不打滑。
- **PVC 管桁架與 6 面動態風帆**
  - 完整建構暖米黃色 PVC 管底盤、高架梯形 3D 支撐桁架、深灰關節套蓋、黑色橡膠足墊，以及 6 面雙面透光暖白色曲面布帆；風帆鼓脹與波動幅度會隨風速即時變化。
- **程序化夕陽海岸與即時濕沙鏡面反射**
  - 自訂 GLSL 夕陽天空球（指數衰減柔和夕陽與高空雲絮）、6 方向層疊 Gerstner/FBM 有機海浪與白沫、2D 域扭曲細緻風吹沙紋法線，以及與天空球方向性融合的無縫地平線薄霧。
  - 透過獨立平面反射 RenderTarget，在退潮濕沙帶呈現仿生獸 26 隻機械腿與夕陽天空的即時鏡面倒影與低角度銳利長影。
- **26 腿多排交錯沙地足跡**
  - 以單一 `InstancedMesh` 物件池（上限 600 個）在每隻腿踏入接地相時印下柔和暖棕凹陷足跡，隨距離平滑淡出，並嚴格限制僅生成於機身下方與後方。
- **機構模式（MECHANISM）與程序化音效（SOUND）**
  - **MECHANISM**：以亮橘色高亮顯示最前端的 **Leg 1** 完整 11 連桿，疊加白色偏置曲軸圓環、發光青白色封閉 D 形足部軌跡線與即時追蹤白點，並顯示 `LEG 1 OF 26 · FOOT FLAT FOR 31% OF EACH TURN` 說明標籤。
  - **SOUND**：純 Web Audio API 即時合成與海浪週期（`7.4 s`）同步的浪濤聲，以及隨風速滑桿動態變化的海風聲。

## 啟動方式

### 方式一：直接雙擊開啟（推薦，無需伺服器）

本專案已透過 Vite 自訂外掛將完整程式碼與樣式打包成支援 `file://` 協定的單檔 HTML：

1. 在 Finder 中開啟 `/Users/jasonhuang/Vibe/strandbeest2`。
2. 直接雙擊 **`index.html`** 即可在瀏覽器中立即執行。

### 方式二：開發伺服器與重新建置

需求環境：Node.js 18+ 與 npm。

```bash
cd /Users/jasonhuang/Vibe/strandbeest2

# 安裝相依套件
npm install

# 啟動 Vite 開發伺服器（自動開啟 dev.html，預設 http://localhost:5173）
npm run dev

# TypeScript 型別檢查 + 重新建置可直接雙擊的根目錄 index.html 與 dist/index.html
npm run build

# 預覽建置結果
npm run preview
```

## 互動操作說明

- **3D 視角控制（OrbitControls）**：
  - 左鍵拖曳：環繞旋轉視角
  - 右鍵拖曳：平移視角
  - 滾輪：縮放遠近（鏡頭會自動跟隨仿生獸沿海岸前進）
- **底部懸浮控制列**：
  - **Play / Pause 按鈕**：暫停或繼續行走模擬（暫停時海浪與天空仍會緩慢流動）
  - **Wind 滑桿（`0.0` – `15.0 m/s`）**：即時控制曲軸轉速、行走速度、風帆鼓脹與海風音量
  - **即時遙測讀數**：顯示當前步行速度（`m/s`）與曲軸轉速（`RPM`）
  - **MECHANISM**：切換 Leg 1 機構連桿與足部軌跡可視化
  - **SOUND**：開關純 Web Audio API 合成的海浪與海風環境音

## 專案結構

```text
strandbeest2/
├── index.html                      # 自動生成的獨立單檔 HTML（支援 file:// 直接雙擊開啟）
├── dev.html                        # Vite 開發與建置輸入入口
├── vite.config.ts                  # Vite 設定與單檔 IIFE 打包外掛
├── package.json                    # 相依套件與指令
├── tsconfig.json                   # TypeScript 嚴格模式設定
└── src/
    ├── main.tsx                    # React DOM 掛載入口
    ├── App.tsx                     # 狀態管理與主版面配置
    ├── index.css                   # 全螢幕視口與底部玻璃擬態控制列樣式
    ├── kinematics/
    │   └── jansen.ts               # 精確 11 連桿圓-圓交點求解器與零滑動積分
    ├── scene/
    │   ├── StrandbeestModel.ts     # 26 腿 InstancedMesh、梯形桁架、6 面風帆與機構模式覆蓋層
    │   ├── materials.ts            # PVC 管、關節套蓋、足墊、透光布帆與亮橘高亮材質
    │   ├── SunsetBeach.ts          # 夕陽天空球、Gerstner/FBM 海浪、沙紋法線與濕沙鏡面 Shader
    │   ├── FootprintTrail.ts       # 26 腿多排交錯沙地足跡物件池
    │   └── GroundPlane.ts          # 第一階段遺留的參考網格地面（目前場景未使用）
    ├── audio/
    │   └── BeachAudio.ts           # 純 Web Audio API 海浪與海風合成器
    └── components/
        ├── StrandbeestCanvas.tsx   # Three.js 場景、雙 Pass 反射管線與主動畫迴圈
        └── ControlPill.tsx         # 底部懸浮控制列與機構模式說明標籤
```
