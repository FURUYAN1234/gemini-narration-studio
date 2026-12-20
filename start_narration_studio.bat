@echo off
setlocal
pushd "%~dp0" || exit /b 1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\bootstrap.ps1" %*
set "studio_exit=%errorlevel%"
popd
if not "%studio_exit%"=="0" pause
exit /b %studio_exit%
