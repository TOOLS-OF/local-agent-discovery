@echo off
setlocal
rem Command Prompt would look for node in the current folder first. This looks
rem in PATH alone.
for %%N in (node.exe) do set "NODE_IN_PATH=%%~$PATH:N"
if not defined NODE_IN_PATH (
  echo node.exe is not in PATH 1>&2
  exit /b 1
)
"%NODE_IN_PATH%" "%~dp0sesh-nautilus.js" %*
