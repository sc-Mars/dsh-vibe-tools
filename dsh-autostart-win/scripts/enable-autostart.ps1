# 开机自启（登录后自动打开 DeepSeek Harness）
#
# 用法：
#   1. 直接双击本目录的「开启开机自启.cmd」（自动探测安装路径）；
#   2. 或在 PowerShell 中执行：
#      powershell -NoProfile -ExecutionPolicy Bypass -File .\enable-autostart.ps1
#      powershell -NoProfile -ExecutionPolicy Bypass -File .\enable-autostart.ps1 -ExePath "C:\路径\DeepSeek Harness.exe"
#
# 做的事只有一件：写入当前用户的登录启动项
#   HKCU\Software\Microsoft\Windows\CurrentVersion\Run
#     DeepSeek Harness = "<DeepSeek Harness.exe 实际路径>"
# 不需要管理员权限，不碰全局设置。

param(
    [Parameter(Mandatory = $false)]
    [string]$ExePath
)

$ErrorActionPreference = 'Stop'

$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$name = 'DeepSeek Harness'

function Resolve-DesktopExe {
    param([string]$ExplicitPath)

    if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
        $resolved = $ExplicitPath.Trim().Trim('"')
        if (Test-Path -LiteralPath $resolved -PathType Leaf) {
            return (Resolve-Path -LiteralPath $resolved).Path
        }
        Write-Host "指定的主程序不存在：$resolved" -ForegroundColor Red
        return $null
    }

    # 参考插件 index.js 的定位顺序：默认按当前用户安装目录优先，再补充系统级安装目录
    $candidates = @()
    if ($env:LOCALAPPDATA) {
        $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe')
    }
    if ($env:ProgramFiles) {
        $candidates += (Join-Path $env:ProgramFiles 'DeepSeek Harness\DeepSeek Harness.exe')
    }
    ${programFilesX86} = ${env:ProgramFiles(x86)}
    if ($programFilesX86) {
        $candidates += (Join-Path $programFilesX86 'DeepSeek Harness\DeepSeek Harness.exe')
    }

    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return $candidate
        }
    }
    return $null
}

$exe = Resolve-DesktopExe -ExplicitPath $ExePath
if ([string]::IsNullOrWhiteSpace($exe)) {
    Write-Host '找不到 DeepSeek Harness 主程序（DeepSeek Harness.exe）。' -ForegroundColor Red
    Write-Host '已自动查找当前用户与系统常见安装目录，均未找到。' -ForegroundColor Yellow
    Write-Host '请改用 -ExePath 参数手动指定主程序路径，例如：' -ForegroundColor Yellow
    Write-Host '  .\enable-autostart.ps1 -ExePath "C:\你的安装目录\DeepSeek Harness.exe"' -ForegroundColor Cyan
    exit 1
}

# 全新或精简的 Windows 用户配置里可能还没有 Run 键，先确保键存在再写值。
if (-not (Test-Path -LiteralPath $key)) {
    New-Item -Path $key -Force | Out-Null
}

Set-ItemProperty -Path $key -Name $name -Value ('"' + $exe + '"') -Type String

$written = (Get-ItemProperty -Path $key -Name $name).$name
Write-Host ''
Write-Host '已写入登录启动项：' -ForegroundColor Green
Write-Host "    $name = $written"
Write-Host ''
Write-Host '下次登录 Windows 时会自动打开 DeepSeek Harness。'
Write-Host '要撤销：双击「关闭开机自启.cmd」，或在「任务管理器 → 启动」里禁用。'
