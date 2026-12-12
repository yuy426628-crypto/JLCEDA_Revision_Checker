@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
for %%N in (node.exe) do set "JLC_NODE=%%~$PATH:N"
if defined JLC_NODE goto run
rem On machines with Codex, the installed runtime may be outside the usual PATH.
for /f "delims=" %%N in ('%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -Command "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object -Property Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1"') do set "JLC_NODE=%%N"
if defined JLC_NODE goto run
echo 未找到 Node.js。请双击同目录的 offline.html，或安装 Node.js 24 后重试。
pause
exit /b 2
:run
"%JLC_NODE%" "%~dp0scripts\local-check.mjs"
set "JLC_CODE=%errorlevel%"
pause
exit /b %JLC_CODE%
