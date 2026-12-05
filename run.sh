#!/usr/bin/env bash
# Pornește aplicația Talking Avatar 3D pe Linux / macOS.
set -e
cd "$(dirname "$0")/backend"
if [ ! -d .venv ]; then
  echo "Se creează mediul virtual Python..."
  python3 -m venv .venv
fi
source .venv/bin/activate
pip install -q -r ../requirements.txt
( sleep 3; (xdg-open http://localhost:8000 || open http://localhost:8000) >/dev/null 2>&1 ) &
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
