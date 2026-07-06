# ASTRA FINDER — 詳細設計書 v1.0

**PC内のフォルダを星座マップとして可視化する macOS アプリ（Tauri v2 / Rust）**

- 設計: Fable（リーダー） / 実装: opus / 磨き: codex
- この文書は「そのまま実装に落とせる」ことを目的とする。数値・式・シグネチャはすべて規範（normative）。変更する場合は理由を添えてリーダーに報告すること。

---

## 0. コンセプト

ディスクの中身を「夜空」として見る。

- **ファイル = 星**。大きいファイルほど明るく大きい。種類（コード/画像/音楽…）で色が違う。
- **フォルダ = 星座**。フォルダ内のファイル群が一つのクラスタを成し、星座線（最小全域木）で結ばれる。フォルダ中心には金色の「アンカー星」が輝き、名前ラベルが浮かぶ。
- **階層 = 銀河構造**。ルート直下のフォルダが銀河内に散らばる星座群になり、サブフォルダはその周縁の小クラスタとして再帰的にぶら下がる。
- 操作は「宇宙を眺める」感覚：ドラッグで公転、ホイールでカーソルに吸い込まれるズーム、クリックで星に意識をフォーカス。

美学の方針（codexも従うこと）:
1. **黒は黒すぎず**。背景は真っ黒ではなく、ごく僅かに青みのある深宇宙。星の加算合成が美しく乗る土台。
2. **光は加算で**。星・線・グローはすべて additive blending。重なるほど明るくなる＝密度がそのまま視覚になる。
3. **動きは常に減衰する**。慣性・トゥイーン・瞬きすべて指数減衰かイージングを通す。線形補間の等速な動きを一切出さない。
4. **UIはガラス**。HUDは半透明ダークガラス。宇宙の上に浮かぶ計器であって、宇宙を隠す壁ではない。

---

## 1. アーキテクチャ

```
┌────────────────────────── Tauri v2 App ──────────────────────────┐
│  Rust (src-tauri)                     WebView (src, vanilla TS)  │
│  ┌─────────────┐   Galaxy JSON   ┌──────────────────────────┐    │
│  │ scanner.rs  │──┐  (IPC)   ┌──▶│ main.ts  (state/IPC)     │    │
│  │ category.rs │  ├─────────▶│   │ render/ (WebGL2, GLSL)   │    │
│  │ layout.rs   │──┘  events  │   │ ui/     (HUD, DOM)       │    │
│  │ commands.rs │  scan-progress   └──────────────────────────┘    │
│  └─────────────┘                                                  │
└──────────────────────────────────────────────────────────────────┘
```

- **重い処理は全部 Rust**：ファイルスキャン（並列 walk）、カテゴリ判定、**レイアウト計算（クラスタ配置・MST）**まで Rust 側で完結し、GPU にそのまま流せる flat な数値配列（`Galaxy`）を一度の IPC で返す。
- **フロントは描画と操作だけ**：WebGL2 + 自前 GLSL。three.js 等の3Dライブラリは**使わない**（点とラインだけなので不要。依存を増やさない）。ビルドは Vite + vanilla-ts テンプレート。
- 対象 OS: macOS のみ（`open -R` 等を素直に使ってよい）。

### 1.1 リポジトリ構成（この通りに作る）

```
astra-finder/
├── docs/                      # 本設計書・スキーマ
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   └── src/
│       ├── main.rs            # エントリ（lib.rs呼び出しのみ）
│       ├── lib.rs             # Builder、コマンド登録、状態(ScanState)
│       ├── commands.rs        # #[tauri::command] 群
│       ├── scanner.rs         # 並列ディレクトリ走査
│       ├── category.rs        # 拡張子→カテゴリ
│       ├── layout.rs          # 銀河レイアウト（本設計の心臓部）
│       ├── mst.rs             # Prim法 最小全域木
│       └── model.rs           # serde構造体（Galaxy等）
├── src/
│   ├── index.html
│   ├── main.ts                # 起動・IPC・アプリ状態機械
│   ├── state.ts               # AppState型・イベントバス
│   ├── render/
│   │   ├── renderer.ts        # GLコンテキスト・パス順序・ループ
│   │   ├── camera.ts          # オービットカメラ（慣性・フォーカス）
│   │   ├── stars.ts           # 星（コア/グロー2パス）
│   │   ├── anchors.ts         # アンカー星（十字フレア）
│   │   ├── lines.ts           # 星座線
│   │   ├── background.ts      # 背景グラデ＋遠景星野
│   │   ├── ring.ts            # 選択リング
│   │   ├── picker.ts          # スクリーン空間ピッキング
│   │   └── shaders.ts         # GLSL文字列（全シェーダここに集約）
│   └── ui/
│       ├── hud.ts             # 上下バー・統計・ヘルプ
│       ├── labels.ts          # フォルダラベル（DOM投影）
│       ├── panel.ts           # 右サイド情報パネル
│       ├── search.ts          # 検索
│       ├── settings.ts        # 設定ポップオーバー・凡例
│       └── styles.css
├── package.json
└── vite.config.ts
```

### 1.2 依存クレート / プラグイン

```toml
# src-tauri/Cargo.toml
[dependencies]
tauri = { version = "2", features = [] }
tauri-plugin-dialog = "2"     # フォルダ選択
tauri-plugin-opener = "2"     # 開く/Finderで表示
serde = { version = "1", features = ["derive"] }
serde_json = "1"
jwalk = "0.8"                 # 並列walk
rayon = "1"
parking_lot = "0.12"
```

フロント依存は `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`, vite, typescript のみ。

---

## 2. データモデルと JSON スキーマ

### 2.1 IPC コマンド（Rust → TS シグネチャ）

```rust
#[tauri::command(async)]
fn scan_galaxy(app: AppHandle, state: State<ScanState>, path: String, opts: ScanOptions)
    -> Result<Galaxy, String>;   // 走査中 "scan-progress" イベントをemit

#[tauri::command]
fn cancel_scan(state: State<ScanState>);          // AtomicBoolを立てる

#[tauri::command]
fn reveal_in_finder(path: String) -> Result<(), String>;  // open -R 相当
#[tauri::command]
fn open_path(path: String) -> Result<(), String>;
```

```rust
#[derive(Deserialize)]
pub struct ScanOptions {
    pub include_hidden: bool,      // default false（ドットファイル無視）
    pub follow_symlinks: bool,     // default false
    pub max_files: u32,            // default 150_000
    pub max_depth: u32,            // default 8
    pub excluded_names: Vec<String>, // default ["node_modules",".git","target",".cache",".Trash"]
}
```

進捗イベント（100ms スロットリングで emit）:

```json
// event: "scan-progress"
{ "phase": "scan" | "layout", "files_seen": 12345, "dirs_seen": 678, "current_path": "/Users/.../src" }
```

### 2.2 Galaxy スキーマ（IPC 応答・規範）

設計原則：**GPUに直行できる flat 配列**（stars/anchors/lines/labels）と、**操作用のノード表**（nodes）の二層。TypeScript 型で示す（Rust 側は同名 serde 構造体）。実例は `docs/galaxy.example.json`。

```ts
interface Galaxy {
  meta: {
    root_path: string;        // スキャンしたルートの絶対パス
    root_name: string;
    file_count: number;
    dir_count: number;
    total_bytes: number;
    scan_ms: number;
    layout_ms: number;
    truncated: boolean;       // max_files 到達で打ち切った
    generated_at: string;     // ISO8601
  };

  // ノード表。配列 index === id。files も dirs も混在。
  nodes: Node[];

  // ファイル星。index を「星index」と呼ぶ（node id とは別）。
  stars: {
    count: number;
    node_id: number[];        // 星index → node id
    position: number[];       // f32 ×3N（x,y,z 連続。world単位）
    size: number[];           // f32 ×N（ワールドサイズ係数 1.6..7.0）
    category: number[];       // u8 ×N（§3.2 の 0..9）
    seed: number[];           // f32 ×N（0..1、瞬き位相・個体差用）
  };

  // フォルダのアンカー星（各dirに1つ。rootにも1つ）
  anchors: {
    count: number;
    node_id: number[];
    position: number[];       // f32 ×3A
    size: number[];           // f32 ×A（4.0..12.0）
    seed: number[];
  };

  // 星座線。position直書き（indexed drawにしない：実装単純さ優先）
  lines: {
    count: number;            // 線分本数 L
    position: number[];       // f32 ×6L（x1,y1,z1,x2,y2,z2）
    category: number[];       // u8 ×L（線の色相＝そのdirの支配カテゴリ）
    kind: number[];           // u8 ×L（0=星-星のMST線, 1=親アンカー→子アンカー）
  };

  // ラベル（重要フォルダ上位 ≤120 のみ）
  labels: {
    count: number;
    node_id: number[];
    position: number[];       // f32 ×3K（アンカー位置と同じ）
    text: string[];
    importance: number[];     // f32、表示優先度（大きいほど優先）
  };
}

interface Node {
  id: number;
  parent: number | null;      // 親dirのnode id（rootはnull）
  name: string;
  kind: 0 | 1;                // 0=file, 1=dir
  bytes: number;              // fileは自身、dirは配下合計
  modified: number;           // unix秒
  category: number;           // fileのみ有効。dirは支配カテゴリ（配下バイト数最大のカテゴリ）
  path?: string;              // ★dirのみ絶対パスを持つ（JSON肥大防止）。
                              //   fileのpathは nodes[parent].path + "/" + name で復元する
  file_count?: number;        // dirのみ：配下ファイル総数（再帰）
  dir_count?: number;         // dirのみ：直下サブdir数
  cluster?: { x: number; y: number; z: number; r: number }; // dirのみ：クラスタ球
  truncated?: boolean;        // このdir以下が打ち切られた
}
```

データ量の目安：150k星で position ≈ 450k float → JSON 約 8–12MB。Tauri IPC は問題なく通る。フロントで受領後すぐ `Float32Array`/`Uint8Array` に詰め替え、元の number[] は捨てる。（将来 >300k 星対応時は `tauri::ipc::Response` のバイナリに切替える——今回はやらない）

---

## 3. ビジュアル仕様

### 3.1 空間と単位

- ワールド単位は無次元。**銀河半径 R = 600**。
- 座標系: 右手系、+Y が上。銀河は XZ 平面方向に扁平（y を潰す）。
- カメラ far = 12000、遠景星野は半径 4800 の天球。

### 3.2 カテゴリと星のパレット（規範。変更禁止）

| # | category | 拡張子（代表。category.rs に全列挙） | 色 (hex) | イメージ |
|---|----------|--------------------------------------|----------|----------|
| 0 | code     | rs ts tsx js jsx py go c cpp h java swift kt rb sh vue svelte | `#6FE7FF` | シアン、電子的 |
| 1 | document | md txt pdf doc docx rtf tex epub pages | `#FFF2C9` | 暖かい紙白 |
| 2 | image    | png jpg jpeg gif webp svg heic raw psd ai | `#E39FFF` | 菫色 |
| 3 | audio    | mp3 wav flac aac m4a ogg aiff | `#FFC46B` | 琥珀 |
| 4 | video    | mp4 mov mkv avi webm m4v | `#FF8A7A` | 赤橙（巨星） |
| 5 | archive  | zip tar gz 7z rar dmg pkg | `#EAD97C` | 鈍い金 |
| 6 | data     | json csv tsv xml yaml yml toml db sqlite parquet | `#7BEFB2` | 翡翠 |
| 7 | binary   | app exe dylib so bin wasm o a | `#B9C4E8` | 鋼青 |
| 8 | config   | lock plist ini cfg conf env gitignore editorconfig | `#8FA0FF` | 薄藍 |
| 9 | other    | （上記以外すべて） | `#C9D2E8` | 淡い星白 |

- アンカー星は常に **`#FFE3B3`（温かい金白）**。星座の「主星」であることを色で区別する。
- フォルダの「支配カテゴリ」= 配下の合計バイト数が最大のカテゴリ。星座線とラベルの色相に使う。

### 3.3 星の大きさ・光り方

- **サイズ（ワールド係数）**: `size = clamp(1.6 + 1.1 * log10(1 + bytes/1024), 1.6, 7.0)`
  （1KB≈1.6、1MB≈4.9、1GB≈7.0。ログスケールで巨大ファイルが「一等星」になる）
- **アンカー**: `size = clamp(4.0 + 1.4 * log10(1 + file_count_recursive), 4.0, 12.0)`
- **描画は2パス（両方 GL_POINTS・加算合成・深度書き込みOFF・深度テストOFF）**:
  1. **グローパス**: 点サイズ ×3.2、`alpha = 0.22 * exp(-d²·3.5)`（d は点内正規化半径0..1）。柔らかい光暈。
  2. **コアパス**: 点サイズ ×1.0、`intensity = exp(-d²·9.0)`。中心は白へ寄せる: `color = mix(categoryColor, vec3(1.0), intensity*0.55)`。芯が白熱している星になる。
- **瞬き（twinkle）**: 頂点シェーダで
  `tw = 0.88 + 0.12 * sin(uTime * ω + seed * 6.2832)`、`ω = mix(0.6, 1.8, fract(seed*7.31))`
  輝度に tw、点サイズに `0.95+0.05*tw` を掛ける。**控えめに**。星空は静かに揺れる。
- **点サイズの遠近**: `gl_PointSize = size * tw * uPixelRatio * uFocalPx / dist`、clamp `[1.5, 64]` px。
  `uFocalPx = (viewport_h/2) / tan(fov/2)`。
- **アンカーの十字フレア**: アンカー専用フラグメントで
  `spike = (exp(-|p.x|*14.0) + exp(-|p.y|*14.0)) * exp(-d*2.0) * 0.6`（p は pointCoord を -1..1 化）
  を輝度に加算。回折スパイクのある主星になる。ポイントサイズはコアの ×4.5 で描く。

### 3.4 星座線

- 各 dir の**直下ファイル星**を Prim 法の最小全域木（MST）で接続（kind=0）。星座の線画らしい「無駄のない繋がり」が出る。
  - 直下ファイル数 > 48 のときは**バイト数上位48星のみ**を MST 対象にする（線の飽和防止。星自体は全部描く）。
  - 直下ファイル数 < 2 なら線なし。
- 親 dir アンカー → 子 dir アンカーを直線で接続（kind=1）。階層の骨格。
- 描画: `gl.LINES`、加算合成、深度OFF。
  - kind=0: 支配カテゴリ色 × alpha **0.16**
  - kind=1: `#FFE3B3` × alpha **0.09**
  - v1 は線幅1px（WebGLの制約）。太さ・グラデ付き線への昇格は codex 課題（§10）。

### 3.5 背景

1. **画面グラデーション**（フルスクリーン三角形、深度OFF、最初に描く）:
   放射グラデ。中心(視野中央) `#0A0E22` → r=0.8 `#04050C` → 角 `#020208`。
   さらに `y` 方向に ±3% だけ紫 `#0D0A1E` を混ぜ、完全な同心円に見せない。
2. **遠景星野**: 半径4800の球面上に **1800個** の固定星（レイアウトとは無関係の飾り）。
   生成は Rust ではなくフロントで疑似乱数（mulberry32, seed=42）。
   サイズ 0.8–1.6px、色は white↔`#BFD4FF` を 7:3、alpha 0.35–0.8、瞬き周期はメイン星の半分の振幅。
   カメラ回転にのみ追従（平行移動しない＝無限遠）。
3. ネビュラ（星雲ノイズ）は v1 では**入れない**。codex の磨きフェーズで追加（§10）。

### 3.6 選択・ホバーの光

- **ホバー**: 対象星の輝度×1.5・サイズ×1.35（uniform `uHoverIndex` を頂点シェーダで比較）。250ms 遅延でツールチップ（DOM）。カーソルは `pointer`。
- **選択リング**: 選択星の位置にビルボード四角形1枚。フラグメントで annulus:
  `ring = smoothstep(0.02, 0.0, abs(d - uRingR))`、`uRingR` は 0.72→0.9 を周期1.6sで往復（sinイージング）、alpha 0.8→0.3 を同期。色は星のカテゴリ色。
- **検索マッチ**: 星ごとの `flags` 属性バッファ（Uint8）。bit0=matched。検索アクティブ中、matched は輝度×1.6、非マッチは alpha×0.25（宇宙が静かに沈み、答えだけが光る）。

---

## 4. レイアウトアルゴリズム（layout.rs）

**決定論であること**（同じ木→同じ銀河）。乱数は使わず、パスの FNV-1a ハッシュから導く:

```rust
fn hash01(s: &str) -> f32 {           // FNV-1a 64bit → [0,1)
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() { h ^= b as u64; h = h.wrapping_mul(0x100000001b3); }
    ((h >> 40) as f32) / 16_777_216.0
}
```

### 4.1 クラスタ半径

```
cluster_r(dir) = clamp(14.0 * file_count_recursive(dir)^0.42, 10.0, 180.0)
```

### 4.2 第1階層（ルート直下 dir）＝銀河内の星座配置

1. n 個の方向を **Fibonacci球**で生成:
   `y_i = 1 - 2(i+0.5)/n`, `r_i = √(1-y²)`, `θ_i = i·2.39996323`（黄金角）→ 単位ベクトル `(r·cosθ, y, r·sinθ)`。
2. **扁平化**: `y *= 0.38`（銀河らしい円盤感）。正規化し直す。
3. **距離のばらつき**: `dist_i = R * (0.6 + 0.5 * hash01(path_i))`（R=600）。
4. `center_i = dir · dist_i`。
5. **重なり解消**（同階層すべてのペア、24反復）:
   ```
   for 24 iters: for each pair (a,b):
     need = a.r + b.r + 18.0
     if |ca-cb| < need: 両者を中点から need/2 になるまで対称に押し出す
     （y成分の押し出しは×0.5 に減衰＝円盤を保つ）
   ```
6. ルート自身のアンカーは原点。ルート直下に**ファイル**が直接ある場合、原点まわり半径 `cluster_r(root)×0.5` の円盤に §4.4 で配置。

### 4.3 第2階層以降（サブdir）＝星座の伴クラスタ

親クラスタ（中心 C、半径 r_p）に対し子dir k 個:

1. 子の方向: Fibonacci球 k 点を、`hash01(parent_path)` から作る回転（Y軸回転 `hash·2π` → X軸回転 `hash·0.9`）で回す（毎回同じ向きに並ぶのを防ぐ）。
2. 子の距離: `r_p * (0.55 + 0.30 * hash01(child_path))`。
3. 子の半径: `min(cluster_r(child), r_p * 0.45)`（親からはみ出しすぎない）。
4. 兄弟間で §4.2-5 と同じ重なり解消を 12 反復。
5. 再帰。**max_depth を超えた dir はアンカーのみ**置き、配下は集約（星は出さない。nodeには truncated を立てる）。

### 4.4 ファイル星の配置（dir 直下）

黄金角スパイラルの傾き円盤:

1. 円盤法線: `hash01(dir_path)` から極角 `≤35°` 傾けた単位ベクトル（`tilt = hash·0.61 rad`、方位 `hash(path+"n")·2π`）。
2. i 番目（バイト数降順に並べる＝大きい星ほど中心）:
   ```
   φ = i * 2.39996323 + hash01(dir_path)*6.2832
   ρ = disc_r * sqrt((i+0.5)/n) * 0.9      // disc_r = cluster_r * 0.55
   面内座標 (ρcosφ, ρsinφ) を円盤基底で3D化
   法線方向ジッタ: ± disc_r*0.12 * (hash01(file_path)-0.5)*2
   ```
3. dir のアンカー星はクラスタ中心 C に置く。

### 4.5 MST（mst.rs）

Prim 法 O(n²)。n ≤ 48 なので十分速い。座標は配置後のワールド座標を使う。

```rust
pub fn mst(points: &[[f32; 3]]) -> Vec<(u32, u32)>  // n-1 本のエッジ
```

### 4.6 ラベルの重要度

`importance = log2(1+bytes) * pow(0.82, depth)`（depth: root=0）。上位120 dir をラベル化。

### 4.7 出力

走査木を深さ優先で歩き、nodes（id 採番=DFS順）・stars・anchors・lines・labels の flat 配列に詰めて `Galaxy` を返す。`meta.layout_ms` を計測して入れる。

**Rustユニットテスト（必須）**:
- `hash01` の既知値スナップショット。
- 小さな合成木（dir3個/file10個）でレイアウトが**完全に再現可能**（2回実行してビット一致）。
- 重なり解消後、第1階層の全ペアが `dist ≥ ra+rb+17.9` を満たす。

---

## 5. 画面レイアウト（HUD / DOM）

```
┌────────────────────────────────────────────────────────────────┐
│ ✦ ASTRA FINDER   ~ / Users / gondo / Projects ▸     [🔍 search ] ⚙ [フォルダ…]│ ← top bar
│                                                                │
│                                                                │
│                    （全面 WebGL キャンバス）                      │
│                                            ┌──────────────┐   │
│                                            │  info panel   │   │ ← 選択時のみ
│                                            │  (320px)      │   │   右からスライドイン
│ ● code ● doc ● img …                       └──────────────┘   │
│ 84,213 stars · 312 GB          drag 回転 · scroll ズーム · click 選択│ ← bottom bar
└────────────────────────────────────────────────────────────────┘
```

- **キャンバス**: 全面。`devicePixelRatio` は min(dpr, 2)。リサイズで即追従。
- **top bar**（高さ44px・左右16px padding・上端から浮かせない、バー自体がガラス）:
  - 左: `✦ ASTRA FINDER`（11px, letter-spacing 0.22em, color `rgba(200,215,255,.65)`）＋ パンくず（現在ルートのパス。各セグメントはクリックでそのdirへカメラフォーカス）。
  - 右: 検索ボックス（幅220px、`/`キーでフォーカス）、⚙（設定ポップオーバー）、`フォルダを選択…` ボタン。
- **bottom bar**（高さ36px）: 左に凡例（カテゴリ色ドット10個＋名前、ホバーで該当カテゴリの星以外を dim）。中央に統計 `84,213 stars · 312 GB`（tabular-nums）。右に操作ヘルプ（初回10秒で opacity 0 にフェード、以降マウスが下端に来たら再表示）。
- **info panel**: 幅320px、右端。`transform: translateX(340px)→0`、340ms `cubic-bezier(0.22,1,0.36,1)`。内容は §7.4。
- **ガラス様式（全HUD共通）**: `background: rgba(8,10,20,0.55); backdrop-filter: blur(18px); border: 1px solid rgba(140,160,255,0.15); border-radius: 12px;`（バーは radius 0、パネル/ポップオーバーは12px）
- **フォント**: `-apple-system, "SF Pro Text", "Hiragino Sans", sans-serif`。数値は `font-variant-numeric: tabular-nums`。本文12px、パネル見出し16px/600。文字色 `rgba(225,232,255,0.92)`、二次 `rgba(160,175,215,0.6)`。
- **空状態（初回起動）**: 中央にガラスカード（360px）。`✦` マーク、コピー「フォルダを選んで、あなたのディスクを星空に。」、`[フォルダを選択…]` ボタン。背景では遠景星野だけが静かに瞬いている。
- **スキャン中**: 同カードが進捗表示に変わる。プログレスバー（不定長→ファイル数ベース）、`files_seen` のカウントアップ、`current_path` を1行（中央省略）。キャンセルボタン。
- **truncated バッジ**: meta.truncated 時、bottom bar 統計の隣に `⚠ 一部のみ表示（150,000ファイル上限）`。

### 5.1 フォルダラベル（labels.ts）

- DOM の `<div class="label">` を使い、毎フレーム viewProj で投影して `transform: translate3d()`。
- 表示条件: そのクラスタの**スクリーン半径** `sr = cluster.r * uFocalPx / dist` が `24px ≤ sr ≤ viewport_h*0.9` の範囲。範囲端 ±20% でフェード。
- 同時表示は最大 **40**。importance 降順で採用。単純衝突回避: 採用済みラベルと中心距離 < 60px の候補はスキップ。
- 様式: 11px、letter-spacing 0.14em、大文字化しない（フォルダ名をそのまま）、色は支配カテゴリ色を白へ55%寄せて alpha 0.75。テキストシャドウ `0 0 8px rgba(0,0,0,0.8)`。アンカー星の**下 14px** に中央揃え。クリック可（→フォーカス）。

---

## 6. カメラと操作（camera.ts）

### 6.1 モデル

球面オービット。状態:

```ts
target: vec3        // 注視点 T（初期 [0,0,0]）
theta: number       // 方位角（初期 0.6）
phi: number         // 極角（初期 1.15、clamp [0.16, 2.98]）
dist: number        // 距離（初期 1600、clamp [30, 5000]）
velTheta, velPhi    // 慣性角速度
fov = 55° , near 0.5, far 12000
```

`eye = T + dist * (sinφ·cosθ, cosφ, sinφ·sinθ)`、up は +Y 固定。

### 6.2 入力マッピング

| 入力 | 挙動 |
|------|------|
| 左ドラッグ | `velTheta -= dx*0.005/frame`、`velPhi -= dy*0.005/frame`（ドラッグ中は速度直結、離すと慣性へ） |
| 慣性 | 毎フレーム `vel *= exp(-4.0*dt)`。\|vel\|<1e-4 で0に |
| ホイール | `dist *= exp(deltaY * 0.0012)`（§6.3 のズーム・トゥ・カーソル併用） |
| 右ドラッグ / Shift+ドラッグ | パン: `T += (-dx*right + dy*upVec) * dist * 0.0011`、\|T\|≤1500 clamp |
| クリック（星） | 選択（§7.3） |
| クリック（空） / Esc | 選択解除・パネル閉 |
| ダブルクリック（星） | Finderで表示（reveal_in_finder） |
| ラベル/アンカー クリック | クラスタへフォーカス（§6.4） |
| `F` | 全体フレーミング（T→原点、dist→1600 へトゥイーン） |
| `/` | 検索へフォーカス |
| トラックパッドピンチ | wheel+ctrl として dist 変更（macOSはこれで届く） |

### 6.3 ズーム・トゥ・カーソル

ホイール時、カーソルのレイと「T を通り視線に垂直な平面」の交点 P を求め、

```
zoomFactor = exp(deltaY * 0.0012)
dist *= zoomFactor
T = mix(P, T, zoomFactor)   // ズームインで注視点がカーソル下へ吸い寄る
```

（ズームアウト時は自然に T が P から離れて元へ戻る方向に動く。clamp は dist にのみ）

### 6.4 フォーカストゥイーン

対象（星 or クラスタ）に対し `T → 対象位置`、`dist → max(cluster.r*4, 60)`（星なら 60）を **800ms cubicInOut** で補間。θφ は動かさない（視線の向きを保ったまま滑空する感覚）。トゥイーン中に手動入力が入ったら即中断して入力を優先。

### 6.5 アイドルドリフト

20秒間無操作で `velTheta = 0.02 rad/s` の自動公転を開始（イーズイン3秒）。入力で即停止。設定でOFF可。

---

## 7. インタラクション詳細

### 7.1 ピッキング（picker.ts）

- 星の**スクリーン投影座標を毎フレームは計算しない**。pointermove/click 時のみ:
  - 全星+アンカーを viewProj で投影（Float32Array 直走査。150k点×クリック時のみ ≈ 2ms、許容）。
  - カーソルから **10px** 以内で最近傍のものを返す（アンカーは半径14px）。z が手前を優先。
- 戻り値 `{kind: "star"|"anchor", index, nodeId} | null`。
- hover は pointermove を rAF で間引いて同処理（移動中のみなので実測コスト小）。

### 7.2 ホバー

§3.6。ツールチップ DOM: ガラス小片（padding 6px 10px、radius 8px）。ファイル: `名前` + 二次色でサイズ。アンカー: `フォルダ名` + `n files`。カーソルの右下 14px 追従。

### 7.3 クリック（選択）

1. picker で対象決定。星なら選択リング表示・info panel オープン。
2. カメラを**対象方向へ30%だけ**寄せる: `T = mix(T, starPos, 0.3)` を 500ms トゥイーン（全部寄せない。世界の中の位置感覚を保つ）。
3. panel の「フォーカス」ボタンで §6.4 の完全フォーカス。

### 7.4 info panel の内容

- **ファイル**: カテゴリ色ドット＋名前（16px/600）、パス（11px、中央省略、クリックでコピー）、サイズ（human: 1.4 GB）、更新日（YYYY/MM/DD HH:mm）、カテゴリ名。ボタン `[Finderで表示] [開く]`。
- **フォルダ**: 上記に加え、配下統計（files / subdirs / total）、**配下の大きいファイル Top5**（名前+サイズ、クリックでその星へフォーカス）、`[この星座へフォーカス]`。
  Top5 はフロントで nodes を親リンク辿りで集計（dir配下の file ノードを bytes 降順）。150k nodes の走査はパネル表示時のみ・1回なので許容。

### 7.5 検索（search.ts）

- 2文字以上で発火。`nodes[].name` の部分一致（小文字化）。上限500件。
- マッチ星の flags を立て（§3.6）、件数を検索窓下に表示 `「shader」 34 件`。
- Enter で次のマッチへ §6.4 フォーカス（循環）。Esc でクリア（flags 全消去・dim解除）。

### 7.6 設定ポップオーバー（⚙）

トグル: 星座ライン（on）/ ラベル（on）/ 自動ドリフト（on）/ 隠しファイル（off・変更時「再スキャンが必要です」表示＋再スキャンボタン）/ 品質 High|Low（Low: dpr=1固定・グローパス点サイズ×2.4に縮小）。下部にカテゴリ凡例（色と名前の一覧）。

---

## 8. 描画パイプライン（renderer.ts）

### 8.1 GL 設定

- WebGL2。`alpha: false, antialias: true, depth: false, powerPreference: "high-performance"`。
- 深度バッファ不使用（全パス加算 or 不透明背景で、順序制御のみで足りる）。
- ブレンド: 背景以外は `gl.blendFunc(gl.SRC_ALPHA, gl.ONE)`（加算）。

### 8.2 フレームループ

```ts
function frame(tMs: number) {
  const dt = min((tMs - prev) / 1000, 0.05); prev = tMs;
  camera.update(dt);                      // 慣性・トゥイーン・ドリフト
  const vp = camera.viewProj();           // mat4
  gl.clearColor(0.008, 0.01, 0.028, 1); gl.clear(COLOR);
  background.draw(vp, t);                 // グラデ→遠景星野
  if (show.lines)  lines.draw(vp, t);
  stars.drawGlow(vp, t);  anchors.drawGlow(vp, t);
  stars.drawCore(vp, t);  anchors.drawCore(vp, t);
  ring.draw(vp, t);                       // 選択中のみ
  labels.update(vp);                      // DOM投影（表示中のみ）
  requestAnimationFrame(frame);
}
```

- uniforms 共通: `uViewProj, uTime, uPixelRatio, uFocalPx, uHoverIndex, uSearchActive`。
- VAO は galaxy 受領時に一度だけ構築（position/size/category/seed/flags）。flags のみ `bufferSubData` で更新。
- パレットは `uniform vec3 uPalette[10]` に §3.2 の値を linear 化して渡す。

### 8.3 シェーダ一覧（shaders.ts に文字列で集約）

| 名前 | 用途 | 要点 |
|------|------|------|
| `bgVert/bgFrag` | 背景グラデ | フルスクリーン三角形、§3.5-1 の放射グラデ |
| `farVert/farFrag` | 遠景星野 | 点。view の回転成分のみ適用（平行移動無視） |
| `starVert` | 星/アンカー共用頂点 | 遠近点サイズ・twinkle・hover boost・flags dim |
| `starCoreFrag` | コア | `exp(-d²·9)`・白寄せ |
| `starGlowFrag` | グロー | `0.22·exp(-d²·3.5)` |
| `anchorCoreFrag` | アンカー | コア＋十字フレア（§3.3） |
| `lineVert/lineFrag` | 星座線 | 頂点色（カテゴリ×kind別alpha） |
| `ringVert/ringFrag` | 選択リング | ビルボード・annulus・脈動 |

### 8.4 パフォーマンス予算

- 60fps @ 150k 星（点2パス＝30万頂点/フレームは GPU 的に軽い）。
- ドローコール/フレーム ≤ 10。
- JS 毎フレーム処理はカメラ数式とラベル最大40個の投影のみ。ピッキングはイベント時のみ。
- 起動→初回描画（空状態）1s 以内。100k ファイルのスキャン+レイアウト 10s 以内（M2 Mac 目安）。

---

## 9. アプリ状態機械（main.ts / state.ts）

```
IDLE（空状態カード）
  → フォルダ選択 → SCANNING（進捗カード、cancel可）
     → 成功 → READY（galaxy描画。以後 HUD 全機能有効）
     → 失敗/cancel → IDLE（トースト表示）
READY → フォルダ再選択 → SCANNING（現galaxyは表示したまま、カードを重ねる）
```

- ルート記憶: 最後に成功した root_path を `localStorage` に保存。次回起動時は空状態カードに「前回: ~/Projects を再スキャン」ボタンを出す（自動スキャンはしない）。

### 9.1 tauri.conf.json（要点）

```json
{
  "app": { "windows": [{
    "title": "Astra Finder", "width": 1280, "height": 800,
    "minWidth": 960, "minHeight": 640,
    "titleBarStyle": "Overlay", "hiddenTitle": true,
    "backgroundColor": "#04050C"
  }]},
  "identifier": "com.fukuda.astrafinder"
}
```

（titleBarStyle Overlay のため、top bar の左端はトラフィックライト分 **78px** 空ける）

---

## 10. マイルストーンと分担

### opus（メイン実装）— M1→M4 の順に。各M完了時に `pnpm tauri dev` で動作確認

- **M1 データ**: scanner/category/layout/mst/model/commands。`cargo test` 3本（§4.7）green。ダミーfrontで Galaxy を console 出力し、件数と meta を確認。
- **M2 描画コア**: renderer/camera/stars/anchors/background。自分のホームの適当なフォルダで銀河が回り、ズームでき、瞬く。
- **M3 構造とUI**: lines/labels/picker/ring/panel/hud。ホバー・クリック・フォーカス・パンくず・凡例・統計。
- **M4 仕上げ**: search/settings/空状態/進捗/cancel/reveal/open/truncatedバッジ/localStorage。

**受け入れ基準（opus 完了条件）**:
1. `フォルダを選択…` → ~/Documents 等を選ぶ → 進捗カード → 銀河表示まで一連が動く。
2. ドラッグ回転に慣性がある。ホイールズームがカーソル方向に吸い込まれる。
3. 星ホバーで明るくなりツールチップ。クリックでリング＋パネル。ダブルクリックで Finder が開く。
4. ラベルはズームに応じて出入りし、クリックで星座へ滑らかにフォーカスする。
5. 検索で非マッチが沈み、Enter で順にフォーカスが飛ぶ。
6. 150k ファイル級で 60fps（Activity Monitor で GPU 確認、体感カクつき無し）。
7. `cargo test` green。`pnpm tauri build` が通る。

### codex（磨き）— opus から受領後。**優先度順**

1. **ブルーム**: FBO に輝度抽出（threshold 0.6）→ 分離ガウシアン2パス（半径は解像度の1/300）→ 加算合成。品質Lowでは無効。
2. **ネビュラ背景**: simplex noise 2オクターブのフラグメントを背景グラデに重ねる。銀河の支配カテゴリ上位2色を極低alpha（≤0.05）でティント。静的（時間アニメ不要）。
3. **線の質感**: gl.LINES → スクリーン空間クアッド化（太さ1.5px、端フェード、中心→端でalpha減衰）。
4. **操作の気持ちよさ**: ズーム慣性（dist にもばね）、フォーカスのイージング調整、ホバーの明滅をスプリング（臨界減衰）に、パネル開閉の質感。
5. **ラベル/HUDタイポグラフィ微調整**、ラベル衝突回避の改善（グリッドベース）。
6. **アプリアイコン**（✦ を金白グラデで、深紺の角丸背景）、About。
7. 余力があれば: アンカーのレンズフレア強化、選択時に同フォルダの星座線だけ alpha 2倍、スクリーンショット書き出し（Cmd+S で PNG 保存）。

**codex 完了条件**: 上記1–5実施、60fps 維持、`pnpm tauri build` 成功。変更点のビフォーアフターを箇条書きで報告。

### 最終レビュー（Fable）

codex 完了後、リーダーがスクリーンショットベースでビジュアルレビューし、修正指示を出す。**完了報告時は必ずスクリーンショット（全景・ズームイン・選択状態の3枚）を撮って共有すること**（`screencapture` コマンド可）。

---

## 11. エッジケースと守り

- 権限で読めない dir: 黙ってスキップし `dirs_skipped` を meta に加算（HUDには出さない）。
- シンボリックリンク: 既定で辿らない。
- 0 byte ファイル: size 最小値 1.6 の星として出す。
- 空フォルダ: アンカーのみ（線・星なし）。
- スキャン対象がファイル単体/存在しないパス: エラートースト「フォルダを選択してください」。
- 巨大パス名: パネル・ツールチップは CSS `text-overflow` + 中央省略（JS で先頭/末尾 24 文字ずつ）。
- ウィンドウ最小化中: rAF が止まるのに任せる（追加処理不要）。

---

*設計: Fable — 2026-07-05。質問・逸脱相談は agmsg で astra 宛に。*
