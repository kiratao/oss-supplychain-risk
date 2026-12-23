@echo off
cd /d "%~dp0..\risk-cli\demo"
node serve.mjs --open
if errorlevel 1 pause
