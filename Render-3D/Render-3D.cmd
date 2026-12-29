@echo off
setlocal
chcp 65001 >nul
node "%~dp0render.mjs" %*
set "RC=%errorlevel%"
if "%~1"=="" pause
exit /b %RC%
