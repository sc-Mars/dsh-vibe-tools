# 撤销登录自启项。由你自己运行。
$ErrorActionPreference = 'Stop'

$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$name = 'DeepSeek Harness'

$existing = Get-ItemProperty -Path $key -Name $name -ErrorAction SilentlyContinue
if ($null -eq $existing) {
    Write-Host "当前没有这项开机自启，无需操作。" -ForegroundColor Yellow
    exit 0
}

Remove-ItemProperty -Path $key -Name $name
Write-Host "已删除登录启动项：$name" -ForegroundColor Green
