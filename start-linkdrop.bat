@echo off
setlocal
title LinkDrop launcher

cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo Node.js was not found on PATH.
  echo Install Node.js 18 or newer, then run this file again.
  pause
  exit /b 1
)

rem Reuse the existing local server if it is already running.
netstat -ano -p tcp | findstr ":8787" | findstr "LISTENING" >nul
if not errorlevel 1 goto open_linkdrop

echo Starting LinkDrop...
start "LinkDrop server" /min "%ComSpec%" /c "node server.js"

rem Wait until the local server is listening, up to 20 seconds.
for /l %%I in (1,1,20) do (
  netstat -ano -p tcp | findstr ":8787" | findstr "LISTENING" >nul
  if not errorlevel 1 goto open_linkdrop
  timeout /t 1 /nobreak >nul
)

echo.
echo LinkDrop did not start on port 8787.
echo Check the minimized LinkDrop server window for the error.
pause
exit /b 1

:open_linkdrop
start "" "http://127.0.0.1:8787/"
exit /b 0
