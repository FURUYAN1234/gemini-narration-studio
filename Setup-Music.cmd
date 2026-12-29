@echo off
setlocal
set "MODE="
if /i "%~1"=="--standard" set "MODE=--standard"
if /i "%~1"=="--check" set "MODE=--check"
wsl.exe -d Ubuntu --cd "%~dp0runtime" --exec /usr/bin/python3 -B setup_music.py %MODE%
set "RC=%errorlevel%"
if "%~1"=="" pause
exit /b %RC%
