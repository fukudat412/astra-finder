# Astra Finder

PC 内のフォルダを **星座マップ**として可視化する macOS アプリ（Tauri v2 / Rust + WebGL2）。
大きいファイルほど明るい星、フォルダは星座（最小全域木で結線）、階層は銀河構造として描画します。

詳細設計は [`docs/DESIGN.md`](docs/DESIGN.md)（規範）を参照。

## 必要環境

- macOS (Apple Silicon / Intel)
- Rust 1.77+ / Cargo
- Node.js 20+ / pnpm 10+

## 開発

```bash
pnpm install          # 依存インストール（初回のみ）
pnpm tauri dev        # 開発ビルドで起動（HMR 付き）
```

起動後、ツールバーの「フォルダを選択…」から任意のフォルダを選ぶと、スキャン→銀河描画まで一連で動きます。

## ビルド

```bash
pnpm tauri build      # リリース版 .app を生成
# → src-tauri/target/release/bundle/macos/Astra Finder.app
```

## テスト

```bash
cd src-tauri && cargo test        # レイアウト決定論・hash01・重なり解消 ほか
```

## 構成

- `src-tauri/` … Rust。スキャン（`scanner.rs`）・カテゴリ判定（`category.rs`）・
  銀河レイアウト（`layout.rs`）・MST（`mst.rs`）・IPC（`commands.rs`）。
  重い処理は全て Rust 側で完結し、GPU に直行できる flat 配列（`Galaxy`）を一度の IPC で返す。
- `src/` … フロント（vanilla TS + 自前 WebGL2/GLSL。3D ライブラリ不使用）。
  描画（`render/`）・HUD/UI（`ui/`）・状態機械（`main.ts`）。

## デバッグ用ツール

- `cargo run --example scan_demo -- <dir> [out.json]`
  … フォルダをスキャンして `Galaxy` の件数・meta をコンソール出力。第2引数を渡すと
  IPC と同形の JSON をダンプします。
- `src/dev.html` + `src/dev.ts`
  … その JSON を Tauri なしでブラウザ描画する検証ハーネス（`pnpm dev` → `/dev.html`）。
  `?dist=` `?theta=` `?phi=` `?select=<starIndex>` でカメラ/選択を制御できます。
