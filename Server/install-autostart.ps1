# Cai tu khoi dong may chu QLCV khi bat may (KHONG can dang nhap Windows). Chay 1 lan:
#   chuot phai file nay -> "Run with PowerShell"  (tu xin quyen quan tri)
# Tao tac vu Task Scheduler "QLCV Server": luc bat may chay run-forever.cmd duoi tai khoan hien tai (S4U - khong luu mat khau).
# Chay lai file nay bao nhieu lan cung duoc (ghi de tac vu cu). Go bo: Unregister-ScheduledTask -TaskName "QLCV Server"
$ErrorActionPreference = 'Stop'
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit
}
try {
  $name = 'QLCV Server'
  $runner = Join-Path $PSScriptRoot 'run-forever.cmd'
  $user = "$env:USERDOMAIN\$env:USERNAME"

  # Tat ban dang chay (tac vu cu, hoac "npm start" mo tay trong cua so) de khong tranh cong 3000
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $name }
  Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -match 'run-forever\.cmd' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'server\.js|npm-cli\.js.* start' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$runner`"" -WorkingDirectory $PSScriptRoot
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -Priority 5
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'May chu QLCV (cong 3000). Tu chay khi bat may, tu chay lai khi bi tat. Nhat ky: Data\logs\server.log' -Force | Out-Null

  # Tailscale ket noi ngay khi bat may, khong doi dang nhap Windows
  & "$env:ProgramFiles\Tailscale\tailscale.exe" set --unattended=true

  Start-ScheduledTask -TaskName $name
  Start-Sleep -Seconds 6
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { Write-Host "XONG: may chu dang chay (cong 3000), tu khoi dong khi bat may." -ForegroundColor Green }
  else { Write-Host "Da tao tac vu nhung chua thay cong 3000 - xem Data\logs\server.log" -ForegroundColor Yellow }
} catch { Write-Host "LOI: $_" -ForegroundColor Red }
Read-Host 'Bam Enter de dong'
