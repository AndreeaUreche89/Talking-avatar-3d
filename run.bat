@echo off
REM Pornește aplicația Talking Avatar 3D pe Windows.
cd /d "%~dp0backend"
if not exist .venv (
  echo Se creeaza mediul virtual Python...
  py -3 -m venv .venv || python -m venv .venv
)
call .venv\Scripts\activate.bat
pip install -q -r ..\requirements.txt
start "" cmd /c "timeout /t 3 >nul & start http://localhost:8000"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
