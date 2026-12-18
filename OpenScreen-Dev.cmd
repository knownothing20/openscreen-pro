@echo off
REM OpenScreen - launch the dev build from the files already in dist\ + dist-electron\.
REM
REM Wraps OpenScreen-Dev.ps1 so it can be double-clicked or used as a shortcut target.
REM Launching does NOT compile. Pass an argument to rebuild first:
REM
REM   OpenScreen-Dev.cmd -BuildOnly    rebuild if the source moved, do not launch
REM   OpenScreen-Dev.cmd -Force        always rebuild, then launch
REM   OpenScreen-Dev.cmd -Check        report staleness only

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0OpenScreen-Dev.ps1" %*

REM Keep the window open on failure so the reason is readable when launched by double-click.
if errorlevel 1 (
    echo.
    echo Build or launch failed - see the messages above.
    pause
)
