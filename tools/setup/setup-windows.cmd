@echo off
setlocal EnableExtensions
rem Sets up this computer to build and run Prodometer.
rem
rem Double-click this file. It checks what is already installed and installs only what is
rem missing. Everything that needs an administrator happens first, so the administrator
rem only has to be there at the start: Windows asks for the password, and the rest runs by
rem itself. It is safe to run again; anything already present is skipped.
rem
rem Programs come from their publishers through winget, the Windows package manager. The
rem project's own packages come from npm and crates.io into this folder. Nothing else is
rem downloaded and nothing is sent anywhere.
rem
rem   setup-windows.cmd          check, then install what is missing
rem   setup-windows.cmd /check   only report what is present; install nothing
rem   setup-windows.cmd /dry-run go through every step, printing each command instead of
rem                              running it

title Prodometer setup
cd /d "%~dp0..\.."
set "ROOT=%CD%"
set "LOG=%ROOT%\tools\setup\setup.log"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "CARGO=%USERPROFILE%\.cargo\bin\cargo.exe"
set "WEBVIEW_KEY=Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
set "NPM_RESULT=not run"
set "RUST_RESULT=not run"
set "RUN="
set "PAUSE=pause"
if /i "%~1"=="/dry-run" set "RUN=echo   [dry run]"
if /i "%~1"=="/dry-run" set "PAUSE=rem"

> "%LOG%" echo Prodometer setup, %DATE% %TIME%

echo.
echo  Prodometer setup
echo  =============
echo.

call :survey
echo  Found on this computer:
call :report

if /i "%~1"=="/check" goto :end_quiet

where winget >nul 2>&1
if errorlevel 1 goto :no_winget

if "%ADMIN_NEEDED%"=="0" goto :user_phase

rem ---- Part 1: needs an administrator --------------------------------------
echo.
echo  These need an administrator:
if "%HAVE_BT%"=="missing" echo    - Microsoft C++ Build Tools. About 7 GB; 10 to 30 minutes.
if "%HAVE_WV%"=="missing" echo    - Microsoft Edge WebView2 Runtime.
if "%HAVE_NODE%"=="missing" echo    - Node.js, long-term support version.
if "%HAVE_GIT%"=="missing" echo    - Git.
echo.
if "%ADMIN_NEEDED%"=="1" echo  Windows will ask for an administrator password once.
if not "%ADMIN_NEEDED%"=="1" echo  Windows will ask for an administrator password %ADMIN_NEEDED% times, once for each item.
echo  After the password is typed, the administrator can leave; the rest runs by itself.
echo  If winget asks whether you agree to the terms, type Y and press Enter.
echo.
%PAUSE%

if "%HAVE_BT%"=="missing" call :install "Microsoft C++ Build Tools" Microsoft.VisualStudio.2022.BuildTools "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
if "%HAVE_WV%"=="missing" call :install "WebView2 Runtime" Microsoft.EdgeWebView2Runtime
if "%HAVE_NODE%"=="missing" call :install "Node.js" OpenJS.NodeJS.LTS
if "%HAVE_GIT%"=="missing" call :install "Git" Git.Git

call :survey

rem ---- Part 2: no administrator needed -------------------------------------
:user_phase
echo.
echo  The rest does not need an administrator.

if exist "%CARGO%" goto :rust_present
echo.
echo  Installing Rust for this Windows user...
%RUN% winget install --id Rustlang.Rustup --exact --source winget
>> "%LOG%" echo winget Rustlang.Rustup exit %ERRORLEVEL%
:rust_present

if not "%HAVE_NODE%"=="installed" goto :skip_npm
echo.
echo  Downloading the interface's packages into this folder. This can take a few minutes...
%RUN% call npm install --no-fund >> "%LOG%" 2>&1
if errorlevel 1 (set "NPM_RESULT=failed") else (set "NPM_RESULT=done")
:skip_npm

if not exist "%CARGO%" goto :summary
if not "%HAVE_BT%"=="installed" goto :summary
echo.
echo  Building the Rust core and running its tests...
%RUN% "%CARGO%" test --workspace >> "%LOG%" 2>&1
if errorlevel 1 (set "RUST_RESULT=failed") else (set "RUST_RESULT=passed")

rem ---- Summary --------------------------------------------------------------
:summary
call :survey
echo.
echo  Result
echo  ------
call :report
echo    Interface packages ......... %NPM_RESULT%
echo    Rust core tests ............ %RUST_RESULT%
>> "%LOG%" echo Interface packages: %NPM_RESULT%
>> "%LOG%" echo Rust core tests: %RUST_RESULT%
echo.
if "%ADMIN_NEEDED%"=="0" if "%HAVE_RUST%"=="installed" if "%NPM_RESULT%"=="done" if "%RUST_RESULT%"=="passed" goto :all_done
echo  Something is not finished. Details are in tools\setup\setup.log.
echo  If the Build Tools were just installed and the Rust tests failed, restart
echo  Windows and run this file again. Otherwise tell Claude what is listed above.
goto :end

:all_done
echo  Setup is complete. You can close this window and tell Claude: "setup is done".
goto :end

:no_winget
echo.
echo  winget, the Windows package manager, was not found. Install "App Installer"
echo  from the Microsoft Store, then run this file again.
goto :end

:end
echo.
%PAUSE%
:end_quiet
endlocal
exit /b 0

rem ---- Subroutines ------------------------------------------------------------

rem Works out what is present. Sets HAVE_BT, HAVE_WV, HAVE_NODE, HAVE_GIT, HAVE_RUST to
rem "installed", "missing" or, for Node.js, "too old"; ADMIN_NEEDED to how many of the
rem first four are missing.
:survey
set "HAVE_BT=missing"
set "HAVE_WV=missing"
set "HAVE_NODE=missing"
set "HAVE_GIT=missing"
set "HAVE_RUST=missing"
set "ADMIN_NEEDED=0"
if not exist "%VSWHERE%" goto :survey_webview
"%VSWHERE%" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath > "%TEMP%\prodometer-vswhere.txt" 2>nul
findstr /r "." "%TEMP%\prodometer-vswhere.txt" >nul 2>&1 && set "HAVE_BT=installed"
del "%TEMP%\prodometer-vswhere.txt" >nul 2>&1
:survey_webview
reg query "HKLM\SOFTWARE\WOW6432Node\%WEBVIEW_KEY%" /v pv >nul 2>&1 && set "HAVE_WV=installed"
reg query "HKCU\Software\%WEBVIEW_KEY%" /v pv >nul 2>&1 && set "HAVE_WV=installed"
call :find_node
call :find_git
if exist "%CARGO%" set "HAVE_RUST=installed"
if "%HAVE_BT%"=="missing" set /a ADMIN_NEEDED+=1
if "%HAVE_WV%"=="missing" set /a ADMIN_NEEDED+=1
if "%HAVE_NODE%"=="missing" set /a ADMIN_NEEDED+=1
if "%HAVE_GIT%"=="missing" set /a ADMIN_NEEDED+=1
exit /b 0

rem Node.js 24 or newer. A fresh install is not yet on this window's PATH, so look in the
rem default folder too.
:find_node
where node >nul 2>&1 || if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%PATH%;%ProgramFiles%\nodejs"
where node >nul 2>&1 || exit /b 0
set "HAVE_NODE=too old"
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1 && set "HAVE_NODE=installed"
exit /b 0

:find_git
where git >nul 2>&1 || if exist "%ProgramFiles%\Git\cmd\git.exe" set "PATH=%PATH%;%ProgramFiles%\Git\cmd"
where git >nul 2>&1 && set "HAVE_GIT=installed"
exit /b 0

:report
echo    Microsoft C++ Build Tools .. %HAVE_BT%
echo    WebView2 Runtime ........... %HAVE_WV%
echo    Node.js 24 or newer ........ %HAVE_NODE%
echo    Git ........................ %HAVE_GIT%
echo    Rust ....................... %HAVE_RUST%
>> "%LOG%" echo Build Tools: %HAVE_BT%; WebView2: %HAVE_WV%; Node.js: %HAVE_NODE%; Git: %HAVE_GIT%; Rust: %HAVE_RUST%
exit /b 0

rem call :install "Display name" WingetId ["installer override"]
:install
echo.
echo  Installing %~1...
if "%~3"=="" goto :install_plain
%RUN% winget install --id %2 --exact --source winget --override "%~3"
goto :install_done
:install_plain
%RUN% winget install --id %2 --exact --source winget
:install_done
>> "%LOG%" echo winget %2 exit %ERRORLEVEL%
exit /b 0
