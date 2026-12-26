<p align="center">
  <img src="docs/images/app-icon.png" width="96" height="96" alt="鳴潮ガチャアシスタント Pro アイコン">
</p>

<h1 align="center">鳴潮ガチャアシスタント Pro</h1>

<p align="center">すべての喚取を記録し、あなたの運を可視化</p>
<p align="center">
  <img src="https://img.shields.io/badge/%E5%AF%BE%E5%BF%9COS-Windows%2010%20%2F%2011-1f2937?style=flat-square" alt="Windows 10 または 11">
  <img src="https://img.shields.io/badge/%E3%82%AB%E3%83%BC%E3%83%89%E3%83%97%E3%83%BC%E3%83%AB-1.0%20%E3%80%9C%204.0-0d9488?style=flat-square" alt="カードプール 1.0 〜 4.0">
  <img src="https://img.shields.io/badge/%E3%83%A9%E3%82%A4%E3%82%BB%E3%83%B3%E3%82%B9-MIT-2563eb?style=flat-square" alt="MIT ライセンス">
</p>
<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-6b7280?style=flat-square" alt="简体中文"></a>
  <a href="README.en.md"><img src="https://img.shields.io/badge/English-6b7280?style=flat-square" alt="English"></a>
  <img src="https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-0d9488?style=flat-square" alt="日本語">
  <a href="README.ko.md"><img src="https://img.shields.io/badge/%ED%95%9C%EA%B5%AD%EC%96%B4-6b7280?style=flat-square" alt="한국어"></a>
</p>

> **注記**：本アプリは現在中国語のみ対応しています。他の言語の対応をご希望の方は、[Issue](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/issues) にてお知らせください。

**主な特徴**

- **多彩なインポート方法**：ローカルログ、クラウド版鳴潮、喚取記録リンク、旧データの移行など、さまざまなシーンに対応し、かんたんかつスピーディーに取り込めます。
- **ローカルで安全に処理**：データはすべてこの PC 内で処理され、ユーザー情報は一切収集せず、ゲームファイルも変更しません。
- **クリーンで上品な UI**：Kuro のスタイルにできる限り合わせた、モダンで上品、見やすいデザインです。

## スクリーンショット

<p align="center">
  <img src="docs/images/preview-data.webp" width="32%" alt="ガチャデータページ">
  <img src="docs/images/preview-codex.webp" width="32%" alt="ゲーム図鑑ページ">
  <img src="docs/images/preview-sync.webp" width="32%" alt="抽卡記録の取得ウィンドウ">
</p>

<p align="center">左から：ガチャデータ、ゲーム図鑑、抽卡記録の取得</p>

## クイックスタート

[Releases](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/releases) から最新版のインストーラーまたはポータブル版をダウンロードし、アプリを開いて右上の「抽卡記録の取得」をクリックし、ウィンドウの手順に従って同期してください。上書きインストールや新版への置き換えで既存の記録が消えることはありません。インストーラー版とポータブル版は同じローカルデータを共有します。

スクリーンショットはデモデータを使用しています。実際の内容は現在のバージョンによります。

## よくある質問

### 1. なぜ直近数ヶ月の記録しか表示されないのですか？

公式 API は直近の一定期間の記録のみ保持します。それ以前の記録は、設定のデータ管理から旧版アシスタントのデータまたは完全バックアップで補完できます。

### 2. 国際サーバーに対応していますか？

対応しています。カードプールのスケジュールは中国サーバーと国際サーバーの両方を収録しています。初回同期またはアカウント新規作成時にサーバーを選択してください。タイムゾーンは後から設定で変更できます。既存アカウントのサーバーが後続のリンク確認で上書きされることはありません。

### 3. アカウントのパスワードを読み取ったり、ゲームを変更したりしますか？

いいえ。アプリはアカウントのパスワードを収集せず、パケットキャプチャや証明書のインストール、ゲームメモリの読み取り、ゲームファイルの変更も行いません。喚取記録リンクは失効するまで Windows 資格情報マネージャーに自動保存されます。

### 4. データを別のディレクトリに保存できますか？

はい。設定の「データ」エリアで「ディレクトリを変更」をクリックし、空のフォルダを選択してから、既存データを移行するか新規に始めるかを選択します。確認後アプリは自動的に再起動し、旧ディレクトリのデータは保持されます。既定のディレクトリは %APPDATA%\com.wuwa.gacha-assistant です。

### 5. 実行時にネット接続は必要ですか？

不要です。カードプールデータと画像はすべてアプリに内蔵されており、外部ソースのリンクを自らクリックした場合のみブラウザが開きます。

### 6. 新しいバージョンへの更新方法は？

新しいバージョンをダウンロードして上書きインストール、またはプログラムを置き換えるだけです。プレイヤーデータは消去されず、起動時に自動で再計算されます。現在オンライン自動更新は提供していません。

### 7. 旧版アシスタントのデータは残っていますか？

新版アプリは初回起動時に、存在する旧版の gacha.db と data ディレクトリのファイルを %LOCALAPPDATA%\WuwaGachaAssistantBackup\legacy に自動バックアップします。旧版アシスタントのデータで移行を完了するまで、旧版をアンインストールしたり、アプリデータ削除にチェックを入れないでください。

## データと免責事項

現在ゲーム 4.0 まで収録、カードプールのスケジュールは中国サーバーと国際サーバーをカバーしています。メインビジュアルは鳴潮公式のお知らせ、Bilibili の投稿、プロモーション画像に由来し、キャラクター・武器のアイコンと立ち絵は公開ゲームデータインデックス Nanoka に由来します。一部の過去メインビジュアルは BWiki や GameKee を使用しています。出典と権利声明の詳細は [NOTICE.md](NOTICE.md) をご覧いただくか、アプリの設定ページで直接確認できます。

ソースコード、スクリプト、ドキュメントは [MIT License](LICENSE) の下で公開されています。本プロジェクトは非公式・非営利のファンメイドツールであり、Kuro Games との提携、承認、協力、関連性はありません。鳴潮のゲーム名、キャラクター、武器、アート、テキストデータは Kuro Games に帰属し、内蔵のゲーム素材および第三者の素材は MIT ライセンスの対象外であり、非営利のファン展示目的でのみ使用されています。

<details>
<summary>ソースから実行</summary>

Windows 10 または 11、Node.js 20 以上、Rust stable + MSVC Build Tools、WebView2 Runtime が必要です。

    npm install
    npm run tauri dev
    npm run dev
    npm run data:update -- --online

その他のドキュメント（中国語）：[構成とディレクトリ](docs/ARCHITECTURE.md)、[バージョン更新とデータ管理](docs/VERSION_UPDATE.md)、[アプリのリリースと Release Notes](docs/RELEASE.md)

</details>
