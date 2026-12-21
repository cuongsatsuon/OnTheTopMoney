"""Cấu hình sidecar từ env — đọc một lần lúc khởi động; thiếu / sai → không khởi động (thông báo không chép giá trị)."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from cryptography.fernet import Fernet

#: Phiên Muse đã mã hoá (Fernet) trong `<state>/muse/`. Không bao giờ lưu cookie dạng rõ.
COOKIE_FILE = "cookies.enc"
#: Token tối thiểu 32 ký tự (`openssl rand -hex 32` cho 64).
TOKEN_MIN_LENGTH = 32
#: Story 10.6: host được phép tải clip khi ghép video (`VIDEO_STUDIO_FETCH_HOSTS`, cách nhau bằng dấu phẩy).
DEFAULT_FETCH_HOSTS: tuple[str, ...] = ("res.cloudinary.com",)


class SettingsError(RuntimeError):
    """Env thiếu / sai. Thông báo chỉ nêu tên biến, không chép giá trị."""


@dataclass(frozen=True)
class Settings:
    token: str = field(repr=False)
    state_dir: Path
    state_key: bytes = field(repr=False)
    #: Story 10.6: `/concat` chỉ tải clip từ các host này (https).
    fetch_hosts: tuple[str, ...] = DEFAULT_FETCH_HOSTS

    @property
    def muse_state_dir(self) -> Path:
        """Thư mục `state_dir` của `muse_ai` (cookies.enc, device.json)."""
        return self.state_dir / "muse"

    @property
    def cookie_path(self) -> Path:
        return self.muse_state_dir / COOKIE_FILE

    @property
    def outputs_dir(self) -> Path:
        """Video tải về theo job: `outputs/<jobRef>/video-<n>.mp4` — server tải đi rồi xoá."""
        return self.state_dir / "outputs"

    @property
    def tmp_dir(self) -> Path:
        """Ảnh tham khảo ghi tạm cho một lượt tạo (xoá ngay sau lượt)."""
        return self.state_dir / "tmp"

    def fernet(self) -> Fernet:
        return Fernet(self.state_key)

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "Settings":
        env = os.environ if env is None else env
        token = env.get("VIDEO_STUDIO_TOKEN", "").strip()
        if len(token) < TOKEN_MIN_LENGTH:
            raise SettingsError(f"VIDEO_STUDIO_TOKEN thiếu hoặc ngắn hơn {TOKEN_MIN_LENGTH} ký tự")
        key = env.get("VIDEO_STUDIO_STATE_KEY", "").strip().encode()
        try:
            Fernet(key)
        except (ValueError, TypeError):
            raise SettingsError(
                "VIDEO_STUDIO_STATE_KEY thiếu hoặc không phải khoá Fernet (base64 urlsafe của 32 byte)"
            ) from None
        state_dir = Path(env.get("VIDEO_STUDIO_STATE_DIR", "/data").strip() or "/data")
        hosts = tuple(h.strip().lower() for h in env.get("VIDEO_STUDIO_FETCH_HOSTS", "").split(",") if h.strip())
        if any(not re.fullmatch(r"[a-z0-9.-]+", h) for h in hosts):
            raise SettingsError("VIDEO_STUDIO_FETCH_HOSTS phải là danh sách tên host cách nhau bằng dấu phẩy")
        return cls(token=token, state_dir=state_dir, state_key=key, fetch_hosts=hosts or DEFAULT_FETCH_HOSTS)
