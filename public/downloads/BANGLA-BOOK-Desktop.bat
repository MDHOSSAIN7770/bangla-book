@echo off
title BANGLA BOOK Desktop App
set APP_URL=https://bangla-book.onrender.com

where msedge >nul 2>nul
if %errorlevel%==0 (
  start "" msedge --app=%APP_URL%
  exit /b 0
)

where chrome >nul 2>nul
if %errorlevel%==0 (
  start "" chrome --app=%APP_URL%
  exit /b 0
)

if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
  start "" "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --app=%APP_URL%
  exit /b 0
)

if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
  start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --app=%APP_URL%
  exit /b 0
)

start "" %APP_URL%
exit /b 0
