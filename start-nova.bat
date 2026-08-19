@echo off
REM Double-click this file to start Nova (Windows).
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js isn't installed. Get it from https://nodejs.org ^(pick the LTS button^), then run this again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run - installing Nova's dependencies ^(about 30 seconds^)...
  call npm install
)

if not exist .env (
  echo No settings found yet - let's set Nova up.
  node desk\setup.js
)

start "" http://localhost:4321
call npm start
pause
