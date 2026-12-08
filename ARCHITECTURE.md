# 系統架構文件（ARCHITECTURE）

本文件說明 **Theo Jansen's Strandbeest 3D 模擬器** 的系統架構、各模組職責、渲染管線與每幀資料流程。

## 1. 系統總覽與核心設計原則

1. **純幾何解析運動學（Zero Physics Engine）**：所有 26 隻機械腿的關節座標皆由 `src/kinematics/jansen.ts` 透過圓-圓交點公式即時解析求解，確保 11 根連桿長度誤差維持在浮點數精度內，避免物理約束求解器常見的抖動或拉長。
2. **高效率批次渲染（`InstancedMesh`）**：26 隻腿的 260 根活動 PVC 連桿、130 個關節套蓋、26 個足墊、52 片曲柄臂、26 支曲柄銷與 600 個沙地足跡皆採 `THREE.InstancedMesh` 更新，搭配類別內預先配置的可重複使用 `Vector3` / `Quaternion` / `Matrix4` 暫存物件，消除熱迴圈 GC 停頓。
3. **雙 Pass 平面鏡面反射管線**：`StrandbeestCanvas` 每幀先以 Y 軸鏡像攝影機將仿生獸渲染至 `0.75×` 解析度的離屏 `WebGLRenderTarget`，再於主渲染 Pass 中由 `SunsetBeach` 的自訂 GLSL 片段著色器取樣並疊加波紋扭曲與 Fresnel 反射。
4. **零依賴單檔部署（`file://` 相容）**：`vite.config.ts` 內建 `standaloneFileHtmlPlugin`，建置時以 Rollup IIFE 格式將所有 JS 與 CSS 內嵌至根目錄 `index.html`，避開瀏覽器對本地 `file://` 載入 ES Module 的 CORS 限制，且音效完全由 Web Audio API 程序化生成，無需任何外部資產檔案。

## 2. 系統架構圖

```mermaid
flowchart TB
    subgraph UI["React UI 層"]
        App["App.tsx<br/>(isPlaying, windSpeed, mechanismMode, soundEnabled, telemetry)"]
        Pill["ControlPill.tsx<br/>(底部懸浮膠囊與機構說明標籤)"]
        Canvas["StrandbeestCanvas.tsx<br/>(Three.js Renderer / OrbitControls / RAF 主迴圈)"]
    end

    subgraph Core["運動學與音效核心"]
        Jansen["kinematics/jansen.ts<br/>(26 腿 11 連桿圓-圓交點求解與零滑動積分)"]
        Audio["audio/BeachAudio.ts<br/>(Web Audio API 海浪與海風合成)"]
    end

    subgraph Scene["3D 場景與 Shader 模組"]
        Model["scene/StrandbeestModel.ts<br/>(26 腿 InstancedMesh / 桁架 / 6 風帆 / 機構疊層)"]
        Mat["scene/materials.ts<br/>(PBR 材質集)"]
        Beach["scene/SunsetBeach.ts<br/>(夕陽天空球 / Gerstner 海浪 / 沙紋法線 / 濕沙反射)"]
        Footprints["scene/FootprintTrail.ts<br/>(600 實例多排交錯足跡池)"]
    end

    App --> Pill
    App --> Canvas
    Pill -- "控制事件回呼" --> App
    Canvas -- "10 Hz 遙測回報" --> App

    Canvas --> Jansen
    Canvas --> Model
    Canvas --> Beach
    Canvas --> Footprints
    Canvas --> Audio

    Model --> Mat
    Jansen -- "ChassisKinematicsState" --> Model
    Jansen -- "ChassisKinematicsState" --> Footprints
    Beach -- "waveWash (0..1)" --> Audio
```

## 3. 核心模組詳解

### 3.1 運動學模組：`src/kinematics/jansen.ts`

負責所有幾何運算與非滑動推進積分，完全獨立於 Three.js（純 TypeScript 數學模組）：

- **常數與幾何尺度**：
  - `HOLY_NUMBERS`：Theo Jansen 11 根活動連桿長度（`b=41.5`, `c=39.3`, `d=40.1`, `e=55.8`, `f=39.4`, `g=36.7`, `h=65.7`, `i=49.0`, `j=50.0`, `k=61.9`, `m=15.0`）與 2 個機架偏置（`a=38.0`, `l=7.8`）。
  - `JANSEN_SCALE = 0.012`（100 Jansen 單位 = `1.2 m`）。
  - `LOCUS_CENTER_OFFSET = 37.6`：原始足端水平軌跡範圍為 `[3.7, 71.5]`，平移 `-37.6` 後使足端平坦軌跡對稱分布於質心 `x = 0` 正下方，單一曲軸偏置於 `CRANKSHAFT_X = -0.4512 m`，固定樞軸位於 `FIXED_PIVOT_X = +0.0048 m, FIXED_PIVOT_Y = -0.0936 m`。
  - `NUM_LEGS = 26`、`LEG_SPACING = 0.12 m`（總脊長 `3.0 m`）、`PHASE_CYCLES = 1.75`（Leg 1 位於 `+Z` 鏡頭側，Leg 26 位於 `-Z` 海岸側）。
- **核心函式**：
  - `circleIntersection(p1, r1, p2, r2, sideSign)`：解析計算兩圓交點並依方向向量左右側選取唯一分支。
  - `solveLeg2D(theta)`：依序求解 `O, A, P -> B, C -> D -> E -> F` 共 8 個 2D 關節座標。
  - `sampleFootLocus2D(segments)`：取樣 140 點封閉 D 形足跡曲線供機構模式渲染。
  - `solveChassisStep(prevCrankAngle, crankAngle)`：求解全部 26 隻腿的前後幀位置，找出最低足端 `minFootY` 以決定機身高度 `chassisY = -minFootY + FOOT_PAD_RADIUS`，並對所有滿足 `F.y - minFootY <= GROUND_CONTACT_TOLERANCE (0.011 m)` 的接地足端以權重平均 `-dxLocal`，輸出零滑動前進位移 `deltaWorldX`。

### 3.2 仿生獸 3D 模型：`src/scene/StrandbeestModel.ts` & `src/scene/materials.ts`

- **靜態結構**：
  - `buildChassisTruss()`：建立偏置鋼製曲軸主幹、中央固定樞軸管、右側平衡管、上層脊樑與 9 組 A 形三角肋架。
  - `buildUpperTrussAndSails()`：建立高架 3D 梯形支撐桁架（`y = 0.27 m` 升至 `0.76 m`）與 7 根曲面帆桅，將總長均分為 6 個帆艙並掛載 **6 面雙面暖白透光曲面布帆**（每面為 `10 × 14` 細分 `BufferGeometry`，每幀依 `windSpeed` 與相位動態更新頂點鼓脹與波動並重算法線）。
- **動態機構（`InstancedMesh`）**：
  - `legRodMesh`（260 支連桿，依 `zLayer ∈ {-0.012, 0, +0.012}` 分層避開穿模）、`jointCapMesh`（130 個深灰關節套蓋）、`footPadMesh`（26 個黑橡膠足墊）、`crankWebMesh`（52 片曲柄臂）、`crankPinMesh`（26 支曲柄銷）。
- **機構模式覆蓋層（`mechanismGroup`）**：
  - 啟用時隱藏 `legRodMesh` 中 Leg 1（`legIndex === 0`）的 10 根原色連桿，改以 `highlightRodMesh`（11 支亮橘色連桿，含曲柄 `O -> P`）繪製；同時顯示偏置白色曲軸圓環（`TorusGeometry`）、曲柄銷白點、青白色發光封閉足跡管線（核心管 + Additive 外光暈管）與足端追蹤白點。

### 3.3 夕陽海岸與 Shader：`src/scene/SunsetBeach.ts`

- **夕陽天空球（`skyDome`）**：`ShaderMaterial`（`THREE.BackSide`），以 `acos(dot(dir, uSunDir))` 計算四層指數衰減柔和夕陽輝光、旋轉 FBM 雲絮，並沿 `dir.y = 0` 疊加方向性暖橘薄霧帶。
- **無限海灘與海面（`beachMesh`）**：以 `MeshStandardMaterial` 搭配 `onBeforeCompile` 注入自訂 GLSL，保留 Three.js 原生 `DirectionalLight` 銳利長陰影，並在世界座標 `vBeachWorldPos.xz` 上計算：
  - **乾沙區**：`sandRippleField()` 使用 2D FBM 域扭曲與雙角度分支波紋，直接於 `#include <normal_fragment_maps>` 擾動 PBR 表面法線以承接低角度夕陽光影。
  - **動態濕沙區**：位於 `coastCurve`（約 `z = -2.42 m`，平行 `+X` 步行方向）至 `wetEdge` 之間，粗糙度降至 `0.04`，於 `#include <emissivemap_fragment>` 混合天空 Fresnel 反射、金色陽光高光與離屏 `uReflectionMap` 的仿生獸腿部倒影。
  - **有機海浪與白沫**：`organicOceanWave()` 疊加 6 個非正交方向 Gerstner 類波與旋轉 FBM 微波紋，生成半透明藍綠/金光淺海、週期性沖岸浪緣（`WAVE_PERIOD = 7.4 s`）與蕾絲白沫。
  - **無縫地平線薄霧**：於 `#include <fog_fragment>` 以與天空球完全一致的方位角薄霧色取代單色霧，消除海天交界線。

### 3.4 多排交錯足跡系統：`src/scene/FootprintTrail.ts`

- 單一 `InstancedMesh` 物件池（`MAX_FOOTPRINTS = 600`），搭配自訂 `InstancedBufferAttribute('aAlpha')` 控制逐實例透明度與 `createFootprintTexture()` 產生的柔邊暖棕色橢圓凹陷貼圖（最高不透明度 `0.46`）。
- **逐腿觸地偵測**：首幀僅記錄各腿初始狀態不預先生成足跡；行走時（`deltaWorldX > 1e-6`），每當任一腿由懸空轉為接地（`leg.grounded && !wasGrounded[i]`）且距離該腿上次印記超過 `PER_LEG_STRIDE_COOLDOWN = 0.85 m`，即於 `(footWorldX, leg.z)` 印下一枚足跡。
- **嚴格前緣裁切**：每幀對所有啟用中的足跡執行邊界檢查，凡是位於前緣接觸線之前（`fx > worldX + 0.42`）、落後超過 `15.0 m` 或超過壽命 `28.0 s` 的實例，一律立即設為 `scale = 0` 與 `alpha = 0`。

### 3.5 程序化海岸音效：`src/audio/BeachAudio.ts`

- 首次開啟 `SOUND` 時延遲建立 `AudioContext`（符合瀏覽器自動播放政策），生成 4 秒雙聲道粉紅噪聲循環緩衝並分流為兩組濾波通道：
  - **海浪聲（Surf）**：低通濾波（深層浪湧）+ 帶通濾波（白沫嘶聲），其截止頻率與增益直接綁定 `SunsetBeach.update()` 回傳的 `waveWash (0..1)`。
  - **海風聲（Wind）**：高 Q 帶通濾波疊加低頻陣風調變，隨 `windSpeed (0..15 m/s)` 平滑調整音量與中心頻率。

### 3.6 場景容器、UI 與打包配置

- **`src/components/StrandbeestCanvas.tsx`**：管理 Three.js 生命週期、高架 3/4 海岸預設鏡頭（`(-4.5, 2.75, 4.95)` 看向 `(0.35, 1.05, -0.55)`）、追蹤仿生獸的 `DirectionalLight` 陰影視錐（`2048 × 2048` `PCFSoftShadowMap`）、`OrbitControls`、雙 Pass 反射與 10 Hz 節流遙測回報。
- **`src/components/ControlPill.tsx` & `src/App.tsx`**：單向資料流管理播放狀態、風速、機構模式、音效開關與即時 `m/s` / `RPM` 顯示。
- **`vite.config.ts` & `dev.html`**：`standaloneFileHtmlPlugin` 於 `generateBundle` 階段收集 IIFE JS 與 CSS，組裝為獨立 `index.html` 並同時輸出至專案根目錄與 `dist/index.html`。
- **`src/scene/GroundPlane.ts`**：早期開發階段的網格測試地面模組，目前已由 `SunsetBeach.ts` 取代，未於現行執行管線中載入。

## 4. 每幀資料與渲染流程

```mermaid
sequenceDiagram
    participant RAF as requestAnimationFrame
    participant Canvas as StrandbeestCanvas
    participant Jansen as solveChassisStep
    participant Model as StrandbeestModel
    participant Foot as FootprintTrail
    participant Beach as SunsetBeach
    participant Audio as BeachAudio
    participant GPU as WebGLRenderer

    RAF->>Canvas: animate(now) 計算 dt
    alt isPlaying === true
        Canvas->>Jansen: solveChassisStep(prevAngle, crankAngle)
        Jansen-->>Canvas: { legs[26], chassisY, deltaWorldX }
        Canvas->>Canvas: worldX += deltaWorldX，同步平移鏡頭、OrbitControls 與太陽陰影視錐
        Canvas->>Model: update(kinState, worldX, simTime, wind, mechMode)
        Canvas->>Foot: update(kinState, worldX, simTime)
    else 暫停狀態
        Canvas->>Model: update(staticState, worldX, simTime, wind, mechMode)
    end
    Canvas->>Beach: update(envTime, worldX, wind)
    Beach-->>Canvas: waveWash (0..1)
    Canvas->>Audio: update(waveWash, wind, envTime)
    Canvas->>GPU: Pass 1 — mirrorCamera 渲染 Strandbeest 至 reflTarget
    Canvas->>GPU: Pass 2 — camera 渲染完整夕陽海岸場景（取樣 reflTarget）
    Canvas-->>Canvas: 每 100ms 節流更新 React Telemetry (walkSpeed, crankRpm)
```

## 5. 效能與資源管理

- **React 隔離**：高頻率動畫狀態（`crankAngle`, `worldX`, `simTime`, `envTime`）完全保留於 `StrandbeestCanvas` 的 `useEffect` 閉包與 `stateRef` 中，不觸發 React 重繪；UI 遙測數據以 100 ms（~10 Hz）節流回傳。
- **GPU 記憶體清理**：元件卸載時統一取消 `requestAnimationFrame`、移除 `resize` 監聽，並依序釋放 `OrbitControls`、`BeachAudio`、`reflTarget`、`StrandbeestModel`、`FootprintTrail`、`SunsetBeach` 與 `WebGLRenderer` 的幾何體、材質與貼圖資源。
