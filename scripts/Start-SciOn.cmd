@echo off
setlocal
set "SCION_EXE=%~dp0win-unpacked\T3 Code (Beta).exe"
if not exist "%SCION_EXE%" (
  echo Keep this launcher beside the win-unpacked folder.
  pause
  exit /b 1
)
if not defined LOCALAPPDATA exit /b 1
set "T3CODE_HOME=%LOCALAPPDATA%\SciOn-Preview\service"
set "APPDATA=%LOCALAPPDATA%\SciOn-Preview\window"
set "T3CODE_DISABLE_AUTO_UPDATE=true"
set "T3CODE_TELEMETRY_ENABLED=false"
set "T3CODE_DESKTOP_APP_USER_MODEL_ID=SciOn.Workbench.Preview"
set "ELECTRON_RUN_AS_NODE="
if not exist "%APPDATA%\." mkdir "%APPDATA%"
if not exist "%APPDATA%\." exit /b 1
start "" "%SCION_EXE%"
exit /b %errorlevel%
