<p align="center">
  <img src="docs/images/app-icon.png" width="96" height="96" alt="Wuthering Waves Gacha Assistant Pro icon">
</p>

<h1 align="center">Wuthering Waves Gacha Assistant Pro</h1>

<p align="center">Record every Convene, see every bit of luck</p>
<p align="center">
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-1f2937?style=flat-square" alt="Windows 10 or 11">
  <img src="https://img.shields.io/badge/Card%20Pool-1.0%20to%204.0-0d9488?style=flat-square" alt="Card pool 1.0 to 4.0">
  <img src="https://img.shields.io/badge/License-MIT-2563eb?style=flat-square" alt="MIT license">
</p>
<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-6b7280?style=flat-square" alt="简体中文"></a>
  <img src="https://img.shields.io/badge/English-0d9488?style=flat-square" alt="English">
  <a href="README.ja.md"><img src="https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-6b7280?style=flat-square" alt="日本語"></a>
  <a href="README.ko.md"><img src="https://img.shields.io/badge/%ED%95%9C%EA%B5%AD%EC%96%B4-6b7280?style=flat-square" alt="한국어"></a>
</p>

> **Note**: The app currently only supports Chinese. If you'd like to see more languages supported, please [open an issue](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/issues).

**Highlights**

- **Multiple import methods**: Local logs, Cloud Wuthering Waves, Convene record links, and legacy data migration cover many scenarios with ease.
- **Local and secure**: All data stays on your device; no personal information is collected and no game files are modified.
- **Clean and elegant UI**: The visual design closely follows the "Kuro" style — modern, elegant, and clearly structured.

## Screenshots

<p align="center">
  <img src="docs/images/preview-data.webp" width="32%" alt="Gacha Data page">
  <img src="docs/images/preview-codex.webp" width="32%" alt="Game Codex page">
  <img src="docs/images/preview-sync.webp" width="32%" alt="Fetch Gacha Records window">
</p>

<p align="center">From left to right: Gacha Data, Game Codex, Fetch Gacha Records</p>

## Quick Start

Go to [Releases](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/releases) to download the latest installer or portable version. Open the app, click "Fetch Gacha Records" in the top-right corner, and follow the steps in the window to sync. Reinstalling or replacing the app with a new version will not clear existing records; the installer and portable versions share the same local data.

Screenshots use demo data; actual content is subject to the current version.

## FAQ

### 1. Why do I only see records from the last few months?

The official API only keeps records from a recent period. Older records can be restored through data management in Settings, from legacy assistant data or a full backup.

### 2. Does it support the international server?

Yes. Card pool schedules cover both the Chinese and international servers. Choose your server when syncing for the first time or creating an account; you can adjust the time zone later in Settings. An existing account's server will not be overwritten by later link confirmations.

### 3. Does it read account passwords or modify the game?

No. The app does not collect account passwords, capture network traffic, install certificates, read game memory, or modify game files. Convene record links are automatically stored in Windows Credential Manager until they expire.

### 4. Can I store data in another directory?

Yes. In Settings → Data, click "Change Directory", select an empty folder, then choose whether to migrate existing data or start fresh. The app restarts automatically after confirmation, and data in the old directory is preserved. The default directory is %APPDATA%\com.wuwa.gacha-assistant.

### 5. Does it need an internet connection?

No. All card pool data and images are bundled with the app. The browser only opens when you actively click an external source link.

### 6. How do I update to a new version?

Download the new version and install it over the old one or replace the program. Player data is not cleared and is recalculated automatically on launch. Online auto-update is not currently provided.

### 7. Is my data from the legacy assistant still there?

On first launch, the new app automatically backs up any existing legacy gacha.db and data directory files to %LOCALAPPDATA%\WuwaGachaAssistantBackup\legacy. Before completing migration with legacy assistant data, do not uninstall the old app or check the option to delete app data.

## Data & Disclaimer

Currently up to game version 4.0, with card pool schedules covering both the Chinese and international servers. Key visuals come from official Wuthering Waves announcements, Bilibili posts, and promotional images; character and weapon icons and illustrations come from the public game data index Nanoka, with a few historical key visuals falling back to BWiki or GameKee. See [NOTICE.md](NOTICE.md) for full sources and rights notices, or view them directly on the Settings page in the app.

Source code, scripts, and documentation are licensed under the [MIT License](LICENSE). This project is an unofficial, non-commercial fan tool and is not affiliated with, authorized by, partnered with, or endorsed by Kuro Games. The Wuthering Waves name, characters, weapons, art, and text data belong to Kuro Games; bundled game assets and third-party assets are not covered by the MIT license and are used solely for non-commercial fan display.

<details>
<summary>Run from source</summary>

Requires Windows 10 or 11, Node.js 20+, Rust stable + MSVC Build Tools, and WebView2 Runtime.

    npm install
    npm run tauri dev
    npm run dev
    npm run data:update -- --online

More docs (in Chinese): [Architecture & Structure](docs/ARCHITECTURE.md), [Version Updates & Data Maintenance](docs/VERSION_UPDATE.md), [Release Process & Release Notes](docs/RELEASE.md)

</details>
