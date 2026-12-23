@echo off
setlocal
cd /d "%~dp0"
if not exist "package.json" (
  echo Khong tim thay package.json. Hay giai nen toan bo du an truoc.
  exit /b 1
)
where npm >nul 2>&1
if errorlevel 1 (
  echo Can cai Node.js va npm truoc khi chay script nay.
  exit /b 1
)
echo [1/3] Cai cac goi JavaScript, bao gom Capacitor Android...
call npm ci
if errorlevel 1 exit /b 1
echo [2/3] Tao giao dien web...
call npm run build
if errorlevel 1 exit /b 1
echo [3/3] Dong bo giao dien va thu vien sang Android...
call npx cap sync android
if errorlevel 1 exit /b 1
echo Hoan tat. Mo thu muc android trong Android Studio, Sync Gradle va bam Run.
endlocal
