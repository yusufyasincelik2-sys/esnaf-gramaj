@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Gramaj Hesap - Esnaf Uygulamasi

where node >nul 2>&1
if errorlevel 1 (
  echo [HATA] Node.js bulunamadi. Lutfen https://nodejs.org adresinden Node.js yukleyin.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Bagimliliklar eksik, yukleniyor...
  call npm install
  if errorlevel 1 (
    echo [HATA] npm install basarisiz oldu.
    pause
    exit /b 1
  )
)

node scripts\needs-build.mjs
if errorlevel 1 (
  echo Uygulama guncelleniyor, lutfen bekleyin...
  call npm run build
  if errorlevel 1 (
    if not exist "dist\index.html" (
      echo [HATA] Derleme basarisiz oldu.
      pause
      exit /b 1
    )
    echo [UYARI] Guncelleme derlenemedi, onceki surum aciliyor.
    pause
  )
)

netstat -ano | findstr /R /C:"127\.0\.0\.1:4173 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo Uygulama zaten calisiyor: http://127.0.0.1:4173
  start "" "http://127.0.0.1:4173"
  exit /b 0
)

echo Uygulama baslatiliyor: http://127.0.0.1:4173
start "" powershell -NoProfile -Command "for($i=0;$i -lt 30;$i++){try{$r=Invoke-WebRequest -Uri 'http://127.0.0.1:4173' -UseBasicParsing -TimeoutSec 1;if($r.StatusCode -eq 200){Start-Process 'http://127.0.0.1:4173';break}}catch{Start-Sleep -Milliseconds 400}}"
call npm run preview -- --port 4173 --host 127.0.0.1 --strictPort
pause
