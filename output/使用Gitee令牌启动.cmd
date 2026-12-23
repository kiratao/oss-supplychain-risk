@echo off
cd /d "%~dp0.."
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0启动Gitee演示.ps1"
if errorlevel 1 pause
