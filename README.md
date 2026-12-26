<p align="center">
  <img src="docs/images/app-icon.png" width="96" height="96" alt="鸣潮抽卡助手 Pro 图标">
</p>

<h1 align="center">鸣潮抽卡助手 Pro</h1>

<p align="center">记录每一次唤取，看清每一份运气</p>
<p align="center">
  <img src="https://img.shields.io/badge/%E9%80%82%E7%94%A8%E7%B3%BB%E7%BB%9F-Windows%2010%20%2F%2011-1f2937?style=flat-square" alt="适用系统 Windows 10 或 11">
  <img src="https://img.shields.io/badge/%E5%8D%A1%E6%B1%A0%E7%89%88%E6%9C%AC-1.0%20%E8%87%B3%204.0-0d9488?style=flat-square" alt="卡池版本 1.0 至 4.0">
  <img src="https://img.shields.io/badge/%E5%BC%80%E6%BA%90%E8%AE%B8%E5%8F%AF-MIT-2563eb?style=flat-square" alt="开源许可 MIT">
</p>

同步官方唤取记录后，鸣潮抽卡助手 Pro 会自动整理全部历史卡池，算出每个卡池的抽数、出金、歪卡、UP 平均和当前保底，并用时间线回顾每一金。

界面视觉与官方页面基本一致，浅色纸感底色搭配深色顶栏与青蓝点缀，干净优雅，信息清楚。卡池排期、角色武器资料和图片全部内置，断网也能完整查看。

## 多种导入方式，方便快捷且安全

支持本地日志、云鸣潮和粘贴唤取记录链接三种同步方式，覆盖电脑客户端、云游戏和手动获取等不同场景。每一步都有简短清楚的教程，跟着操作即可完成。

同时也支持导入已有数据，包括本应用完整备份、本应用旧数据目录、WuWa Tracker 导出文件，以及旧版抽卡助手的 gacha.db 或 data 快照。无论换电脑、迁移旧数据还是补回历史记录，都能轻松完成。

导入前会先展示账号分组和重复情况。带玩家 ID 的记录只会匹配或新建对应账号，不会混入其他账号；没有身份信息的数据必须手动选择归属。所有记录和文件都只在本机处理，不收集账号密码，不抓包，不安装证书，也不修改游戏文件。数据默认保存在本机，也可以在设置中迁移到其他目录。

## 界面预览

<p align="center">
  <img src="docs/images/preview-data.webp" width="32%" alt="抽卡数据页面">
  <img src="docs/images/preview-codex.webp" width="32%" alt="游戏图鉴页面">
  <img src="docs/images/preview-sync.webp" width="32%" alt="获取抽卡记录窗口">
</p>

<p align="center">从左到右：抽卡数据、游戏图鉴、获取抽卡记录</p>

## 快速开始

前往 [Releases](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/releases) 下载最新版本的安装包或便携版，打开应用后点击右上角“获取抽卡记录”，按窗口中的步骤完成同步即可。覆盖安装或替换新版程序不会清除已有记录，安装版和便携版共用同一份本地数据。

界面截图使用演示数据，实际内容以当前版本为准。

## 常见问题

### 1. 为什么只看到最近几个月的记录？

官方接口只保留最近一段时间的记录。更早的记录可以通过设置里的管理数据，从旧版助手数据或完整备份补回。

### 2. 支持国际服吗？

支持。卡池排期包含国服与国际服。首次同步或新建账号时选择区服，之后可以在设置中调整时区；已有账号的区服不会被后续链接确认覆盖。

### 3. 会读取账号密码或修改游戏吗？

不会。应用不收集账号密码，不抓包，不安装证书，不读取游戏内存，也不修改游戏文件。唤取记录链接会自动存入 Windows 凭据管理器直到失效。

### 4. 可以把数据存到其他目录吗？

可以。在设置的“数据”区域点击“更改目录”，选择一个空文件夹，再决定迁移现有数据或从头开始。确认后应用会自动重启，旧目录中的数据会保留。默认目录为 %APPDATA%\com.wuwa.gacha-assistant。

### 5. 运行时需要联网吗？

不需要。所有卡池数据和图片都随应用内置，只有主动点击外部来源链接时才会打开浏览器。

### 6. 如何更新到新版本？

下载新版并覆盖安装或替换程序即可，玩家数据不会被清除，启动后会自动重新计算；当前不提供在线自动更新。

### 7. 旧版助手的数据还在吗？

新版应用首次启动时，会自动把仍然存在的旧版 gacha.db 与 data 目录文件备份到 %LOCALAPPDATA%\WuwaGachaAssistantBackup\legacy。使用旧版助手的数据完成迁移前，请不要卸载旧版或勾选删除应用数据。

## 数据与声明

当前已收录至游戏 4.0，卡池排期覆盖国服与国际服。主视觉来自鸣潮官方公告、Bilibili 动态与宣传图；角色与武器图标、立绘来自公开游戏数据索引 Nanoka，少量历史主视觉回退使用 BWiki 或 GameKee。完整来源与权利声明见 [NOTICE.md](NOTICE.md)，也可以直接在应用的设置页面查看。

源代码、脚本与文档采用 [MIT License](LICENSE)。本项目是非官方、非商业同人工具，与库洛游戏不存在隶属、授权、合作或认可关系。鸣潮的游戏名称、角色、武器、美术与文本数据归库洛游戏所有，内置游戏素材与第三方素材不在 MIT 授权范围内，仅用于非商业同人展示。

<details>
<summary>从源码运行</summary>

需要 Windows 10 或 11、Node.js 20 以上、Rust stable + MSVC Build Tools 与 WebView2 Runtime。

    npm install
    npm run tauri dev
    npm run dev
    npm run data:update -- --online

更多文档：[架构与目录](docs/ARCHITECTURE.md)、[版本更新与数据维护](docs/VERSION_UPDATE.md)、[应用发版与 Release Notes](docs/RELEASE.md)

</details>
