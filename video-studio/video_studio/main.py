"""Điểm vào uvicorn: `uvicorn video_studio.main:app --host 0.0.0.0 --port 8000`."""

from __future__ import annotations

import logging
import sys

from .app import create_app, quiet_http_logs
from .settings import Settings, SettingsError

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s", stream=sys.stdout)
quiet_http_logs()

try:
    settings = Settings.from_env()
except SettingsError as exc:
    logging.getLogger("video_studio").critical("cấu hình sai: %s", exc)
    raise SystemExit(1) from None

app = create_app(settings)
