@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
(powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0updater.ps1" -Root "%~dp0." & set "RC=!ERRORLEVEL!" & pause & exit /b !RC!)
