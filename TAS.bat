@echo off
cd /d "%~dp0"

if not exist "Level Devil.exe" (
  echo Put this .bat inside the Level Devil game folder.
  pause & exit /b 1
)
if not exist "frida-inject.exe" (
  echo frida-inject.exe is missing in the game folder.
  pause & exit /b 1
)
if not exist "enable_debug.js" (
  echo enable_debug.js is missing in the game folder.
  pause & exit /b 1
)

if not exist "steam_appid.txt" >steam_appid.txt echo 3242750

powershell -NoProfile -ExecutionPolicy Bypass -File combine_scripts.ps1
frida-inject.exe -f "Level Devil.exe" -s LevelDevilTAS.js
pause