@echo off
rem Khoi dong lai may chu (sau khi sua code trong Server/ hoac Data\config.json). Bam dup la xong, khong can quyen quan tri.
rem Tao file Data\restart.flag -> server.js thay (kiem tra moi 2 giay) thi tu thoat -> run-forever.cmd chay lai sau 5 giay.
rem (Tien trinh chay nen cua tac vu "QLCV Server" khong tat thang duoc neu khong co quyen quan tri.)
echo %date% %time% > "%~dp0..\Data\restart.flag"
echo Da gui yeu cau khoi dong lai, doi khoang 10 giay...
ping -n 11 127.0.0.1 >nul
if exist "%~dp0..\Data\restart.flag" (
  echo May chu chua nhan yeu cau - co the dang chay ban cu chua co chuc nang nay hoac dang tat. Xem Data\logs\server.log
) else (
  powershell -NoProfile -Command "try { Invoke-WebRequest http://127.0.0.1:3000/login.html -UseBasicParsing -TimeoutSec 5 | Out-Null; 'May chu da chay lai (cong 3000).' } catch { 'Chua thay cong 3000 - xem Data\logs\server.log' }"
)
if not "%1"=="nopause" pause
