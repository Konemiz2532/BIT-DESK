@echo off
rem Chay may chu QLCV mai mai: node bi tat / loi -> 5 giay sau tu chay lai.
rem Duoc Task Scheduler ("QLCV Server", tao boi install-autostart.ps1) goi luc bat may. Nhat ky: Data\logs\server.log
cd /d "%~dp0"
set "LOG=%~dp0..\Data\logs\server.log"
if not exist "%~dp0..\Data\logs" mkdir "%~dp0..\Data\logs"
set "NODE=node"
if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"

:loop
rem Nhat ky qua 10 MB -> doi ten thanh server.old.log (giu 1 ban cu)
for %%F in ("%LOG%") do if %%~zF GTR 10485760 move /y "%LOG%" "%~dp0..\Data\logs\server.old.log" >nul
echo [%date% %time%] === Khoi dong may chu === >> "%LOG%"
"%NODE%" server.js >> "%LOG%" 2>&1
echo [%date% %time%] May chu dung (ma %errorlevel%), chay lai sau 5 giay >> "%LOG%"
rem Khong dung "timeout": chay nen khong co ban phim thi timeout thoat ngay -> vong lap quay lien tuc
ping -n 6 127.0.0.1 >nul
goto loop
