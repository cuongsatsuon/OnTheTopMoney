"""Muse giả cho test sidecar: không gọi mạng, không cần tài khoản Muse."""

from __future__ import annotations

import base64
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from video_studio.app import MuseBackend, create_app
from video_studio.settings import Settings

TOKEN = "t" * 40
#: Đầu file MP4 (hộp `ftyp`) — đủ để nhìn ra là video.
MP4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + b"\x00" * 32
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16).decode()


class FakeAuthError(Exception):
    pass


class FakeRpcError(Exception):
    """Giống `muse_ai.errors.MuseRpcError`: thông báo gốc + `status` + `body`."""

    def __init__(self, message: str, *, status: int | None = None, body: bytes | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


@dataclass
class FakeMuse:
    cookie_path: Path
    valid_otp: str = "123456"
    session_ok: bool = True
    #: `ok` | `timeout` | `auth` | `boom` | `rpc` | `reset` | `two` | `hang` (chờ `release` rồi mới tạo như `ok`)
    generate_mode: str = "ok"
    release: Any = None
    send_otp_fails: bool = False
    #: `save_account` làm phiên hợp lệ lại (phiên nạp từ file cần "save-account" mới qua auth/check).
    repairable: bool = False
    #: Thông báo `MuseAuthError` của bước kết nối máy tạo video (bootstrap / wake / token) — phiên vẫn hợp lệ.
    connect_error: str | None = None
    calls: list[Any] = field(default_factory=list)
    prompts: list[str] = field(default_factory=list)
    images: list[list[tuple[str, bytes]]] = field(default_factory=list)
    closed: int = 0


class FakeAuth:
    def __init__(self, muse: FakeMuse) -> None:
        self.muse = muse

    async def restart_login(self) -> dict:
        self.muse.calls.append("restart")
        return {}

    async def send_otp(self, contact_point: str, region: str = "VN") -> dict:
        self.muse.calls.append(("send_otp", contact_point, region))
        if self.muse.send_otp_fails:
            raise FakeAuthError("Muse send OTP failed: HTTP 429: secret-body")
        return {}

    async def confirm_otp(self, otp_code: str) -> dict:
        self.muse.calls.append("confirm")
        if otp_code != self.muse.valid_otp:
            raise FakeAuthError("Muse OTP failed")
        return {}

    async def save_account(self) -> dict:
        self.muse.calls.append("save_account")
        if self.muse.repairable:
            self.muse.session_ok = True
        return {"saved": True}

    async def auth_check(self) -> dict:
        self.muse.calls.append("check")
        return {"ok": self.muse.session_ok}

    async def save_cookies(self) -> None:
        self.muse.cookie_path.parent.mkdir(parents=True, exist_ok=True)
        self.muse.cookie_path.write_bytes(b"encrypted")

    async def load_cookies(self) -> None:
        if not self.muse.cookie_path.exists():
            raise FakeAuthError("no cookies")

    async def close(self) -> None:
        self.muse.closed += 1


class FakeClient:
    def __init__(self, muse: FakeMuse, auth: FakeAuth) -> None:
        self.muse = muse
        self.auth = auth

    async def connect(self) -> None:
        if not self.muse.session_ok:
            raise FakeAuthError("No valid saved Muse session")
        if self.muse.connect_error:
            raise FakeAuthError(self.muse.connect_error)

    async def generate_video(self, *, prompt: str, images: list[Path], output_dir: str, timeout: float, min_videos: int) -> Any:
        self.muse.calls.append(("generate", timeout, min_videos))
        self.muse.prompts.append(prompt)
        self.muse.images.append([(p.name, p.read_bytes()) for p in images])
        mode = self.muse.generate_mode
        if mode == "timeout":
            raise TimeoutError("No new Muse video appeared within 600s")
        if mode == "auth":
            raise FakeAuthError("expired")
        if mode == "boom":
            raise RuntimeError("HTTP 500: secret-detail cookies=['hatch_sess']")
        if mode == "rpc":
            raise FakeRpcError(
                "Hatch subscription HTTP 429: b'{\"error\":{\"code\":\"rate_limited\",\"message\":\"secret prompt\"}}'",
                status=429,
                body=b'{"error":{"code":"rate_limited","message":"secret prompt"}}',
            )
        if mode == "reset":
            raise FakeRpcError("Hatch stream reset code=2: secret reason")
        if mode == "hang":
            await self.muse.release.wait()
        out = Path(output_dir)
        out.mkdir(parents=True, exist_ok=True)
        (out / "Muse clip ü 1.mp4").write_bytes(MP4)
        if mode == "two":
            (out / "video-1.mp4").write_bytes(MP4 + b"2")
        return SimpleNamespace(session_id="sess-1", download_errors=["video[3] https://signed.example/x: HTTP 403"] if mode == "two" else [])

    async def close(self) -> None:
        await self.auth.close()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(token=TOKEN, state_dir=tmp_path / "data", state_key=Fernet.generate_key())


@pytest.fixture
def muse(settings: Settings) -> FakeMuse:
    return FakeMuse(cookie_path=settings.cookie_path)


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def client(settings: Settings, muse: FakeMuse, clock: Clock) -> Iterator[TestClient]:
    backend = MuseBackend(
        new_auth=lambda: FakeAuth(muse),
        new_client=lambda auth: FakeClient(muse, auth),  # type: ignore[arg-type]
        auth_error=FakeAuthError,
    )
    app = create_app(settings, backend, clock=clock)
    with TestClient(app, headers={"X-Studio-Token": TOKEN}) as test_client:
        yield test_client
