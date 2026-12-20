"""Phiên Muse mã hoá khi lưu (cần gói `muse_ai` — bỏ qua nếu chưa cài). Không gọi mạng: chỉ dựng phiên và đọc / ghi file."""

from __future__ import annotations

import asyncio
import stat
from pathlib import Path

import pytest
from cryptography.fernet import Fernet

muse_ai = pytest.importorskip("muse_ai")

from video_studio.secure_auth import EncryptedMuseAuth  # noqa: E402

SECRET = "gia-tri-cookie-bi-mat-123"


def run(coro):  # noqa: ANN001, ANN201
    return asyncio.run(coro)


def test_luu_ma_hoa_quyen_0600_va_doc_lai(tmp_path: Path) -> None:
    fernet = Fernet(Fernet.generate_key())

    async def scenario() -> list[tuple[str, str]]:
        auth = EncryptedMuseAuth(state_dir=tmp_path, fernet=fernet)
        try:
            auth.browser.cookies.set("hatch_sess", SECRET, domain=".muse.ai", path="/")
            auth.http.cookies.set("datr", "abc", domain=".muse.ai", path="/")
            await auth.save_cookies()
        finally:
            await auth.close()
        again = EncryptedMuseAuth(state_dir=tmp_path, fernet=fernet)
        try:
            await again.load_cookies()
            return sorted((c.name, c.value) for c in again.http.cookies.jar)
        finally:
            await again.close()

    cookies = run(scenario())
    assert ("hatch_sess", SECRET) in cookies
    assert ("datr", "abc") in cookies
    path = tmp_path / "cookies.enc"
    assert SECRET.encode() not in path.read_bytes()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert not (tmp_path / "cookies.json").exists()


def test_khoa_sai_thi_bat_dang_nhap_lai(tmp_path: Path) -> None:
    async def scenario() -> None:
        auth = EncryptedMuseAuth(state_dir=tmp_path, fernet=Fernet(Fernet.generate_key()))
        try:
            auth.browser.cookies.set("hatch_sess", SECRET, domain=".muse.ai", path="/")
            await auth.save_cookies()
        finally:
            await auth.close()
        other = EncryptedMuseAuth(state_dir=tmp_path, fernet=Fernet(Fernet.generate_key()))
        try:
            await other.load_cookies()
        finally:
            await other.close()

    with pytest.raises(muse_ai.MuseAuthError) as err:
        run(scenario())
    assert SECRET not in str(err.value)
