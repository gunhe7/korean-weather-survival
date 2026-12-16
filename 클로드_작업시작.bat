@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "WINGET_PKGS=%LOCALAPPDATA%\Microsoft\WinGet\Packages"

if exist "C:\Program Files\nodejs\node.exe" (
  set "PATH=C:\Program Files\nodejs;%PATH%"
)
if exist "%APPDATA%\npm" (
  set "PATH=%APPDATA%\npm;%PATH%"
)
if exist "%USERPROFILE%\.local\bin" (
  set "PATH=%USERPROFILE%\.local\bin;%PATH%"
)
if exist "%WINGET_PKGS%\Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe\cmd\git.exe" (
  set "PATH=%WINGET_PKGS%\Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe\cmd;%PATH%"
) else if exist "C:\Program Files\Git\cmd\git.exe" (
  set "PATH=C:\Program Files\Git\cmd;%PATH%"
)
if exist "%WINGET_PKGS%\GitHub.cli_Microsoft.Winget.Source_8wekyb3d8bbwe\bin\gh.exe" (
  set "PATH=%WINGET_PKGS%\GitHub.cli_Microsoft.Winget.Source_8wekyb3d8bbwe\bin;%PATH%"
)

echo ============================================================
echo   한국 날씨에서 살아남기 - Claude Code x Antigravity 협업 실행기
echo ============================================================
echo.

where git >nul 2>&1
if not errorlevel 1 (
  for /f "delims=" %%s in ('git status --porcelain') do set "DIRTY=1"
  if defined DIRTY (
    echo [안내] 아직 커밋되지 않은 로컬 변경 파일이 있어 git pull을 건너뜁니다.
  ) else (
    echo [동기화] git pull --rebase origin main 실행 중...
    git pull --rebase origin main
  )
  echo.
)

where claude >nul 2>&1
if errorlevel 1 (
  echo [안내] Claude Code CLI가 아직 설치되어 있지 않습니다.
  echo 지금 설치하려면 Y를 누르세요 (npm install -g @anthropic-ai/claude-code).
  set /p "DO_INST=설치하시겠습니까? (Y/N): "
  if /i "%DO_INST%"=="Y" (
    call npm install -g @anthropic-ai/claude-code
    if errorlevel 1 (
      echo [오류] 설치에 실패했습니다. PowerShell에서 직접 설치해 주세요.
      pause
      exit /b 1
    )
  ) else (
    echo 설치를 취소했습니다.
    pause
    exit /b 0
  )
)

echo [팁] Claude Code 안에서 아래 슬래시 명령어를 사용할 수 있습니다:
echo   /sync  - Antigravity 최신 작업 동기화 및 HANDOFF.md 요약
echo   /ship  - npm run verify 검증 + HANDOFF.md 갱신 + 커밋 및 GitHub 푸시
echo.
claude
