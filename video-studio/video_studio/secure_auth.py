"""Phiên Muse mã hoá khi lưu (Story 10.1).

`MuseAuth` gốc ghi cookie phiên dạng JSON rõ ra `cookies.json`. Lớp con này ghi / đọc cùng dữ liệu nhưng mã hoá bằng
Fernet (khoá `VIDEO_STUDIO_STATE_KEY`), file `cookies.enc` quyền 0600, ghi nguyên tử (file tạm + `os.replace`). Khoá sai /
file hỏng → `MuseAuthError` (coi như chưa đăng nhập, chủ shop đăng nhập lại). Không log giá trị cookie.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from muse_ai import MuseAuth, MuseAuthError

from .settings import COOKIE_FILE


def write_private(target: Path, data: bytes) -> None:
    """Ghi `data` vào `target` quyền 0600, nguyên tử (không có lúc file nửa vời hay quyền rộng)."""
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = target.with_name(f".{target.name}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, data)
        os.fsync(fd)
    finally:
        os.close(fd)
    os.replace(tmp, target)
    os.chmod(target, 0o600)


class EncryptedMuseAuth(MuseAuth):
    """`MuseAuth` với `save_cookies` / `load_cookies` mã hoá Fernet."""

    def __init__(self, *, state_dir: str | Path, fernet: Fernet, timeout: float = 30.0) -> None:
        super().__init__(state_dir=state_dir, timeout=timeout)
        # `ensure_session` của lớp gốc kiểm `cookie_path.exists()` → trỏ về file mã hoá.
        self.cookie_path = Path(state_dir) / COOKIE_FILE
        self._fernet = fernet

    def _cookie_records(self) -> list[dict]:
        """Cookie của cả hai phiên HTTP (curl_cffi + httpx), gộp theo (tên, domain, path)."""
        merged: dict[tuple[str, str, str], dict] = {}
        for jar in (self.browser.cookies.jar, self.http.cookies.jar):
            for cookie in jar:
                path = cookie.path or "/"
                merged[(cookie.name, cookie.domain or "", path)] = {
                    "name": cookie.name,
                    "value": cookie.value,
                    "domain": cookie.domain,
                    "path": path,
                }
        return list(merged.values())

    async def save_cookies(self, path: str | Path | None = None) -> None:
        target = Path(path) if path is not None else self.cookie_path
        payload = json.dumps(self._cookie_records()).encode("utf-8")
        write_private(target, self._fernet.encrypt(payload))

    async def load_cookies(self, path: str | Path | None = None) -> None:
        target = Path(path) if path is not None else self.cookie_path
        try:
            records = json.loads(self._fernet.decrypt(target.read_bytes()))
        except (InvalidToken, ValueError):
            # Khoá đổi / file hỏng: không đoán, bắt đăng nhập lại.
            raise MuseAuthError("phiên Muse đã lưu không giải mã được — đăng nhập lại") from None
        if not isinstance(records, list):
            raise MuseAuthError("phiên Muse đã lưu sai định dạng — đăng nhập lại")
        for record in records:
            if not isinstance(record, dict) or not isinstance(record.get("name"), str):
                continue
            domain = record.get("domain")
            cookie_path = record.get("path") or "/"
            value = str(record.get("value", ""))
            self.http.cookies.set(record["name"], value, domain=domain, path=cookie_path)
            self.browser.cookies.set(record["name"], value, domain=domain, path=cookie_path)
