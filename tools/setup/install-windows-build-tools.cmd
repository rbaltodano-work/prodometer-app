@echo off
rem Installs the Microsoft C++ Build Tools that Rust and Tauri need on Windows.
rem
rem Double-click this file. Windows will show one prompt asking for an administrator
rem password; after that the install runs by itself and takes 10 to 20 minutes.
rem Nothing else is installed and nothing is changed if the prompt is cancelled.

title Houston setup: Microsoft C++ Build Tools
echo.
echo  Houston setup
echo  -------------
echo  This installs "Visual Studio Build Tools 2022" with the
echo  "Desktop development with C++" workload, from Microsoft, using winget.
echo.
echo  Size: several GB. Time: 10 to 20 minutes.
echo  You will be asked for an administrator password once.
echo.
pause

winget install --id Microsoft.VisualStudio.2022.BuildTools --source winget --exact --override "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"

echo.
if exist "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" (
  echo  Checking the installation...
  "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property displayName
  echo.
  echo  If a product name is printed above, the build tools are installed.
  echo  You can close this window and tell Claude: "build tools are installed".
) else (
  echo  The build tools do not appear to be installed.
  echo  If the password prompt was cancelled, run this file again.
)
echo.
pause
