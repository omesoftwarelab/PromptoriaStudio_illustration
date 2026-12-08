
@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0"
if /i "%~1"=="--guarded" goto guarded
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_guard.ps1"
exit /b %ERRORLEVEL%
:guarded

echo =========================================
echo  PromptoriaStudio_illustration - Setup
echo =========================================
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [1/4] Creating virtual environment...
    py -3 -m venv .venv
    if errorlevel 1 goto error
) else (
    echo [1/4] Virtual environment already exists.
)

echo.
echo [2/4] Updating pip...
".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 goto error

echo.
echo [3/4] Installing requirements...
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto error

echo.
echo [4/4] Checking FFmpeg...
".venv\Scripts\python.exe" setup_ffmpeg.py
if errorlevel 1 goto ffmpeg_error

goto launch

:ffmpeg_error
echo.
echo =====================================
echo WARNING: FFmpeg setup failed.
echo Slideshow generation may be unavailable.
echo Starting application without FFmpeg.
echo =====================================

:launch
echo.
echo =====================================
echo Setup completed.
echo Starting application...
echo =====================================
echo.

".venv\Scripts\python.exe" app.py
set "APP_EXIT_CODE=%ERRORLEVEL%"

if not "%APP_EXIT_CODE%"=="0" goto app_error

goto end

:error
echo.
echo =====================================
echo ERROR: Setup failed.
echo Check Python installation and requirements.txt.
echo =====================================
pause
exit /b 1

:app_error
echo.
echo =====================================
echo ERROR: Application terminated unexpectedly.
echo Exit code: %APP_EXIT_CODE%
echo Check the error messages above.
echo =====================================
pause
exit /b %APP_EXIT_CODE%

:end
echo.
echo Application stopped normally.
pause
exit /b 0
