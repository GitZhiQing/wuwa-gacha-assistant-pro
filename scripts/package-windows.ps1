[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Tag,

    [ValidateSet("release", "debug")]
    [string]$Configuration = "release",

    [string]$OutputDir = "release-artifacts"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Utf8Text {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Text
    )
    [System.IO.File]::WriteAllText($Path, $Text, $utf8NoBom)
}

function Copy-RequiredFile {
    param(
        [Parameter(Mandatory = $true)][string]$Source,
        [Parameter(Mandatory = $true)][string]$Destination
    )
    if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) {
        throw "找不到必需文件：$Source"
    }
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
}

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$normalizedTag = $Tag.Trim()
if ($normalizedTag -notmatch '^v(\d+\.\d+\.\d+)$') {
    throw "标签必须形如 vX.Y.Z，收到：$Tag"
}
$version = $Matches[1]

$package = Get-Content -LiteralPath (Join-Path $root "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
if ($package.version -ne $version) {
    throw "标签 $normalizedTag 与 package.json 版本 $($package.version) 不一致"
}

$targetDir = Join-Path $root "src-tauri/target/$Configuration"
$appExe = Join-Path $targetDir "wuwa-gacha-assistant-pro.exe"
if (-not (Test-Path -LiteralPath $appExe -PathType Leaf)) {
    throw "找不到应用可执行文件：$appExe。请先运行 npm run tauri build -- --bundles nsis"
}

$nsisDir = Join-Path $targetDir "bundle/nsis"
if (-not (Test-Path -LiteralPath $nsisDir -PathType Container)) {
    throw "找不到 NSIS 产物目录：$nsisDir。请先运行 npm run tauri build -- --bundles nsis"
}
$installers = @(Get-ChildItem -LiteralPath $nsisDir -Filter "*-setup.exe" -File)
if ($installers.Count -ne 1) {
    throw "NSIS 目录应恰好有一个 *-setup.exe，实际找到 $($installers.Count) 个：$nsisDir"
}

$outPath = [System.IO.Path]::GetFullPath((Join-Path $root $OutputDir))
$rootWithSeparator = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
if (-not $outPath.StartsWith($rootWithSeparator, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "OutputDir 必须位于仓库目录内：$OutputDir"
}
if ($outPath.TrimEnd([System.IO.Path]::DirectorySeparatorChar) -eq $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar)) {
    throw "OutputDir 不能是仓库根目录"
}
if (Test-Path -LiteralPath $outPath) {
    Remove-Item -LiteralPath $outPath -Recurse -Force
}
New-Item -ItemType Directory -Path $outPath | Out-Null

$artifactBase = "wuwa-gacha-assistant-v$version-windows-x64"
$setupName = "$artifactBase-setup.exe"
$portableName = "$artifactBase-portable.zip"
$portableFolderName = "$artifactBase-portable"

$setupOut = Join-Path $outPath $setupName
Copy-Item -LiteralPath $installers[0].FullName -Destination $setupOut -Force

$licenseOut = Join-Path $outPath "LICENSE"
$noticeOut = Join-Path $outPath "NOTICE.md"
Copy-RequiredFile -Source (Join-Path $root "LICENSE") -Destination $licenseOut
Copy-RequiredFile -Source (Join-Path $root "NOTICE.md") -Destination $noticeOut

$portableRoot = Join-Path $outPath $portableFolderName
New-Item -ItemType Directory -Path $portableRoot | Out-Null
Copy-Item -LiteralPath $appExe -Destination (Join-Path $portableRoot "鸣潮抽卡助手.exe") -Force
Copy-RequiredFile -Source (Join-Path $root "LICENSE") -Destination (Join-Path $portableRoot "LICENSE")
Copy-RequiredFile -Source (Join-Path $root "NOTICE.md") -Destination (Join-Path $portableRoot "NOTICE.md")

$usageText = @"
鸣潮抽卡助手 v$version 免安装版（Windows x64）

使用方法
1. 解压整个文件夹到任意目录。
2. 双击「鸣潮抽卡助手.exe」运行。需要系统已安装 WebView2 Runtime（Windows 11 已自带；Windows 10 可从微软官网安装）。
3. 无需安装；升级时退出应用后用新版 exe 覆盖即可。

数据位置
- 抽卡记录与设置保存在 %APPDATA%\com.wuwa.gacha-assistant\wuwa-gacha-assistant.sqlite3
- 与安装版共用同一份数据；覆盖升级不会清除玩家数据。
- 本版本未进行代码签名，首次运行可能看到 Windows SmartScreen 提示；可先用 SHA256SUMS.txt 核对文件校验值。

许可与声明
- 源代码采用 MIT License，见 LICENSE。
- 游戏与第三方素材不在 MIT 授权范围内，详见 NOTICE.md。
"@
Write-Utf8Text -Path (Join-Path $portableRoot "使用说明.txt") -Text ($usageText.Replace("`r`n", "`n").TrimEnd() + "`n")

$zipOut = Join-Path $outPath $portableName
Compress-Archive -LiteralPath $portableRoot -DestinationPath $zipOut -CompressionLevel Optimal
Remove-Item -LiteralPath $portableRoot -Recurse -Force

$checksumTargets = @($setupName, $portableName, "LICENSE", "NOTICE.md")
$checksumLines = foreach ($name in $checksumTargets) {
    $hash = (Get-FileHash -LiteralPath (Join-Path $outPath $name) -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $name"
}
Write-Utf8Text -Path (Join-Path $outPath "SHA256SUMS.txt") -Text (($checksumLines -join "`n") + "`n")

Write-Host "Release 产物已生成：$outPath"
foreach ($name in @($setupName, $portableName, "SHA256SUMS.txt", "LICENSE", "NOTICE.md")) {
    $item = Get-Item -LiteralPath (Join-Path $outPath $name)
    Write-Host ("  - {0} ({1} bytes)" -f $item.Name, $item.Length)
}
