@echo off
setlocal
set "SCION_EXE=%~dp0win-unpacked\SciOn.exe"
if not exist "%SCION_EXE%" (
  echo Keep this launcher beside the win-unpacked folder.
  pause
  exit /b 1
)
set "ELECTRON_RUN_AS_NODE="
start "" "%SCION_EXE%"
exit /b %errorlevel%
