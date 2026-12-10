@echo off
setlocal EnableExtensions
rem Sets up this computer from the offline kit, with nothing downloaded from nodejs.org,
rem npm or crates.io. The kit is the repository's "offline-kit" branch: Node.js for
rem Windows, the interface's npm packages and the Rust crates' sources. Git fetches it
rem from GitHub like any other branch.
rem
rem No administrator is needed. Node.js goes into this user's AppData folder and onto
rem this user's PATH. The C++ Build Tools are not in the kit (Microsoft does not allow it);
rem until they are installed, the Rust code cannot be built, and this script says so.
rem
rem   offline-windows.cmd     fetch the kit, install Node.js and packages, run the checks
rem
rem Safe to run again: anything already present is skipped.

title Prodometer offline setup
cd /d "%~dp0..\.."
set "ROOT=%CD%"
for %%I in ("%ROOT%\..") do set "PARENT=%%~fI"
set "KIT=%PARENT%\prodometer-offline-kit"
set "NODE_VERSION=v26.15.0"
set "NODE_NAME=node-%NODE_VERSION%-win-x64"
set "NODE_HOME=%LOCALAPPDATA%\Programs\%NODE_NAME%"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "LOG=%ROOT%\tools\setup\offline-setup.log"
set "R_KIT=not run"
set "R_NODE=not run"
set "R_NPM=not run"
set "R_CARGO=not run"
set "R_CHECKS=not run"

> "%LOG%" echo Prodometer offline setup, %DATE% %TIME%
echo.
echo  Prodometer offline setup
echo  =====================

rem ---- 1. The kit ------------------------------------------------------------
echo.
echo  1. Getting the offline kit from GitHub into %KIT% ...
where git >nul 2>&1
if errorlevel 1 (set "R_KIT=Git not found" & goto :summary)
if exist "%KIT%\README.md" goto :kit_update
git -C "%ROOT%" fetch origin offline-kit >> "%LOG%" 2>&1
if errorlevel 1 (set "R_KIT=fetch failed, see the log" & goto :summary)
git -C "%ROOT%" worktree add --detach "%KIT%" FETCH_HEAD >> "%LOG%" 2>&1
if errorlevel 1 (set "R_KIT=could not check out, see the log" & goto :summary)
set "R_KIT=done"
goto :node
:kit_update
git -C "%ROOT%" fetch origin offline-kit >> "%LOG%" 2>&1
git -C "%KIT%" checkout --detach FETCH_HEAD >> "%LOG%" 2>&1
set "R_KIT=already present, updated"

rem ---- 2. Node.js ------------------------------------------------------------
:node
echo  2. Node.js ...
if exist "%NODE_HOME%\node.exe" (set "R_NODE=already present" & goto :node_path)
set "ZIP=%KIT%\node\%NODE_NAME%.zip"
if not exist "%ZIP%" (set "R_NODE=%NODE_NAME%.zip missing from the kit" & goto :summary)
set "WANT="
for /f "tokens=1" %%H in ('findstr /c:"%NODE_NAME%.zip" "%KIT%\node\SHASUMS256.txt"') do set "WANT=%%H"
set "GOT="
for /f %%H in ('powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 -LiteralPath '%ZIP%').Hash.ToLower()"') do set "GOT=%%H"
>> "%LOG%" echo Node zip SHA-256 expected %WANT% got %GOT%
if not defined WANT (set "R_NODE=checksum file unreadable" & goto :summary)
if /i not "%WANT%"=="%GOT%" (set "R_NODE=checksum does not match; not installed" & goto :summary)
if not exist "%LOCALAPPDATA%\Programs" mkdir "%LOCALAPPDATA%\Programs"
tar -xf "%ZIP%" -C "%LOCALAPPDATA%\Programs" >> "%LOG%" 2>&1
if not exist "%NODE_HOME%\node.exe" (set "R_NODE=could not unpack, see the log" & goto :summary)
set "R_NODE=installed %NODE_VERSION%"
:node_path
rem Add Node to this user's PATH for new windows, and to this window now.
powershell -NoProfile -Command "$p=[Environment]::GetEnvironmentVariable('Path','User'); if(-not $p){$p=''}; $h=$env:NODE_HOME; if(($p -split ';') -notcontains $h){[Environment]::SetEnvironmentVariable('Path', ($h + ';' + $p).TrimEnd(';'), 'User')}" >> "%LOG%" 2>&1
set "PATH=%NODE_HOME%;%PATH%"

rem ---- 3. Interface packages -------------------------------------------------
echo  3. Interface packages, from the kit ...
call npm ci --offline --cache "%KIT%\npm-cache" --no-fund --no-audit >> "%LOG%" 2>&1
if errorlevel 1 (set "R_NPM=failed, see the log") else (set "R_NPM=done")

rem ---- 4. Rust crates --------------------------------------------------------
echo  4. Rust crates, from the kit ...
if not exist "%ROOT%\.cargo" mkdir "%ROOT%\.cargo"
> "%ROOT%\.cargo\config.toml" echo # Written by tools\setup\offline-windows.cmd. Not committed. Delete this file
>> "%ROOT%\.cargo\config.toml" echo # to download crates from crates.io again.
>> "%ROOT%\.cargo\config.toml" echo [source.crates-io]
>> "%ROOT%\.cargo\config.toml" echo replace-with = "vendored-sources"
>> "%ROOT%\.cargo\config.toml" echo [source.vendored-sources]
>> "%ROOT%\.cargo\config.toml" echo directory = '%KIT%\cargo-vendor'
set "R_CARGO=crates ready"
set "HAVE_BT=no"
if not exist "%VSWHERE%" goto :bt_known
"%VSWHERE%" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath > "%TEMP%\prodometer-vswhere.txt" 2>nul
findstr /r "." "%TEMP%\prodometer-vswhere.txt" >nul 2>&1 && set "HAVE_BT=yes"
del "%TEMP%\prodometer-vswhere.txt" >nul 2>&1
:bt_known
if exist "%USERPROFILE%\.cargo\bin\cargo.exe" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
where cargo >nul 2>&1
if errorlevel 1 (set "R_CARGO=crates ready; Rust not found on PATH" & goto :checks)
for /f "delims=" %%V in ('rustc -V') do set "RUSTC=%%V"
>> "%LOG%" echo %RUSTC%
if "%HAVE_BT%"=="no" (set "R_CARGO=crates ready; %RUSTC%; build needs the C++ Build Tools" & goto :checks)
cargo test --offline >> "%LOG%" 2>&1
if errorlevel 1 (set "R_CARGO=cargo test failed, see the log") else (set "R_CARGO=cargo test passed")

rem ---- 5. Checks -------------------------------------------------------------
:checks
if not "%R_NPM%"=="done" goto :summary
echo  5. Running the interface checks ...
set "R_CHECKS="
call npm run typecheck >> "%LOG%" 2>&1
if errorlevel 1 set "R_CHECKS=%R_CHECKS% typecheck-failed"
call npm run test:ui >> "%LOG%" 2>&1
if errorlevel 1 set "R_CHECKS=%R_CHECKS% interface-tests-failed"
call npm run test:schema >> "%LOG%" 2>&1
if errorlevel 1 set "R_CHECKS=%R_CHECKS% schema-tests-failed"
if not defined R_CHECKS set "R_CHECKS=all passed"

rem ---- Summary ---------------------------------------------------------------
:summary
echo.
echo  Result
echo  ------
echo    Offline kit ............ %R_KIT%
echo    Node.js ................ %R_NODE%
echo    Interface packages ..... %R_NPM%
echo    Rust ................... %R_CARGO%
echo    Interface checks ....... %R_CHECKS%
>> "%LOG%" echo Kit: %R_KIT% / Node: %R_NODE% / npm: %R_NPM% / Rust: %R_CARGO% / checks: %R_CHECKS%
echo.
echo  Details are in tools\setup\offline-setup.log.
echo  Open a new terminal window so it sees Node.js on the PATH.
echo.
pause
endlocal
exit /b 0
