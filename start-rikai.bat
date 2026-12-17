@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
if not defined PROMPTORIA_LLAMA_SERVER set "PROMPTORIA_LLAMA_SERVER=llama-server.exe"
"%PROMPTORIA_LLAMA_SERVER%" ^
-hf "rikai-translate/rikai-jp-eng-Bench-265-1.4B:Q4_K_M" ^
-ngl 99 ^
-c 4096 ^
--host 127.0.0.1 ^
--port 8080 ^
--reasoning off
pause
