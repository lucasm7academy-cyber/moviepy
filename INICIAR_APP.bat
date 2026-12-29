@echo off
setlocal
chcp 65001 >nul
title MoviePy Studio - Iniciar App

REM Pasta do projeto (onde este .bat esta), sem depender de caminho fixo
set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"
set "BACKEND_DIR=%APP_DIR%\backend"
set "PYTHON_EXE=%BACKEND_DIR%\venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" set "PYTHON_EXE=python"
set "URL=http://127.0.0.1:8090"

echo ============================================
echo  MoviePy Studio - App Desktop
echo ============================================
echo.

REM Sobe o backend (FastAPI) em janela minimizada, com titulo claro
start "MoviePy Studio - Backend (8090)" /min /d "%BACKEND_DIR%" cmd /c ""%PYTHON_EXE%" main.py"

REM Aguarda o servidor responder (timeout ~20s)
echo Aguardando o servidor em %URL% ...
set /a TENTATIVAS=0
:esperar
set /a TENTATIVAS+=1
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -Uri '%URL%/' -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 goto :servidor_pronto
if %TENTATIVAS% GEQ 20 goto :timeout
timeout /t 1 /nobreak >nul
goto :esperar

:timeout
echo.
echo AVISO: o servidor nao respondeu em ~20s. Abrindo a janela mesmo assim...
echo Se a pagina nao carregar, veja a janela minimizada "MoviePy Studio - Backend (8090)".
echo.
goto :abrir

:servidor_pronto
echo Servidor pronto.
echo.

:abrir
REM Procura Edge (preferido) e Chrome nos caminhos padrao do Windows
set "BROWSER="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%LocalAppData%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%LocalAppData%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "BROWSER=%LocalAppData%\Google\Chrome\Application\chrome.exe"

REM Abre em modo app (sem abas nem barra de endereco)
if defined BROWSER (
  start "" "%BROWSER%" --app=%URL% --window-size=1440,920 --user-data-dir="%LocalAppData%\MoviePyStudio\janela"
) else (
  start "" "%URL%"
)

echo App aberto em %URL%.
echo Para encerrar o servidor, execute PARAR_APP.bat.
endlocal
exit /b 0
