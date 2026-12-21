"""Chống lỗi tạm của Muse trong lúc chờ video.

`MuseClient.generate_video` gửi yêu cầu rồi cứ 3 giây hỏi lại lịch sử chat (`/chat/history`) tới khi có video — một lượt
tạo 5–10 phút là 100–200 lần hỏi. Thư viện gốc bỏ cả lượt khi chỉ MỘT lần hỏi lỗi (vd cổng Hatch trả HTTP 502 tạm thời),
dù Muse vẫn đang tạo và đã trừ lượt. Ở đây lần hỏi lỗi tạm (5xx, 429, luồng bị ngắt, mất kết nối, quá giờ) được thử lại
có giãn cách, mất kết nối thì nối lại máy Muse; lượt tạo vẫn cùng phiên chat nên video tạo xong vẫn được tìm thấy.

Không thử lại bước gửi yêu cầu (`chat_stream`): gửi lại có thể tạo thêm một video (thêm một lượt Muse).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Awaitable, Callable
from typing import Any, TypeVar

log = logging.getLogger("video_studio")

T = TypeVar("T")

#: Số lần hỏi lỗi liên tiếp tối đa trước khi bỏ lượt (giãn cách 3, 6, 9, 12, 15, 15… giây ≈ 2 phút tổng).
HISTORY_RETRIES = 10
RETRY_DELAY_STEP = 3.0
RETRY_DELAY_MAX = 15.0

SAFE_CODE = re.compile(r"^[A-Za-z0-9_.:-]{1,48}$")


def rpc_detail(exc: BaseException) -> str:
    """Chi tiết an toàn của lỗi Muse để log: chặng (gửi yêu cầu / chờ video), mã HTTP, mã ngắt luồng, mã lỗi ngắn trong
    phản hồi JSON. Không bao giờ log thân phản hồi / thông báo gốc (có thể chép lại prompt, cookie)."""
    text = str(exc)
    parts: list[str] = []
    if text.startswith("Hatch subscription"):
        parts.append("lúc chờ video")
    elif text.startswith(("Hatch stream", "Hatch RPC")):
        parts.append("lúc gọi Muse")
    status = getattr(exc, "status", None)
    if not isinstance(status, int):
        found = re.search(r"HTTP (\d{3})", text)
        status = int(found.group(1)) if found else None
    if status is not None:
        parts.append(f"HTTP {status}")
    reset = re.search(r"reset code=(\d{1,6})", text)
    if reset:
        parts.append(f"ngắt luồng mã {reset.group(1)}")
    body = getattr(exc, "body", None)
    if isinstance(body, (bytes, bytearray)) and body:
        try:
            data = json.loads(bytes(body[:65536]).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            data = None
        holders = [data, data.get("error")] if isinstance(data, dict) else []
        for holder in holders:
            if not isinstance(holder, dict):
                continue
            for key in ("code", "error_code", "errorCode", "type", "status"):
                value = holder.get(key)
                if isinstance(value, (str, int)) and not isinstance(value, bool) and SAFE_CODE.match(str(value)):
                    parts.append(f"{key}={value}")
                    break
    return ", ".join(parts) or "-"


def needs_reconnect(exc: BaseException) -> bool:
    """Kết nối Hatch đã hỏng (đóng / mất mạng) → phải nối lại trước lần hỏi sau."""
    return type(exc).__name__ == "MuseProtocolError" or isinstance(exc, (ConnectionError, OSError))


def is_transient(exc: BaseException) -> bool:
    """Lỗi có thể qua nếu hỏi lại: Hatch 5xx / 429 / luồng bị ngắt, mất kết nối, quá giờ một lần hỏi. Lỗi phiên (đăng nhập)
    và 4xx khác không thử lại."""
    if type(exc).__name__ == "MuseAuthError":
        return False
    if type(exc).__name__ == "MuseRpcError":
        status = getattr(exc, "status", None)
        return status is None or status >= 500 or status == 429
    return needs_reconnect(exc) or isinstance(exc, TimeoutError)


async def with_retry(
    call: Callable[[], Awaitable[T]],
    *,
    reconnect: Callable[[], Awaitable[None]],
    retries: int = HISTORY_RETRIES,
    sleep: Callable[[float], Awaitable[Any]] | None = None,
) -> T:
    """Gọi `call`; lỗi tạm → chờ giãn dần rồi gọi lại (nối lại trước nếu kết nối hỏng), tối đa `retries` lần liên tiếp."""
    failures = 0
    while True:
        try:
            return await call()
        except Exception as exc:  # noqa: BLE001 — lọc bằng `is_transient`, còn lại ném lại nguyên vẹn
            if not is_transient(exc) or failures >= retries:
                raise
            failures += 1
            log.warning("hỏi kết quả Muse lỗi tạm: %s (%s) — thử lại %d/%d", type(exc).__name__, rpc_detail(exc), failures, retries)
            await (sleep or asyncio.sleep)(min(RETRY_DELAY_STEP * failures, RETRY_DELAY_MAX))
            if needs_reconnect(exc):
                try:
                    await reconnect()
                except Exception as again:  # noqa: BLE001 — nối lại hỏng: lần hỏi sau sẽ lỗi và tính vào `failures`
                    log.warning("nối lại máy Muse lỗi: %s (%s)", type(again).__name__, rpc_detail(again))


def resilient_client_class() -> type:
    """`MuseClient` với `history` chịu lỗi tạm (import muộn để test không cần gói `muse_ai`)."""
    from muse_ai import MuseClient

    class ResilientMuseClient(MuseClient):  # type: ignore[misc, valid-type]
        async def history(self, **kwargs: Any) -> Any:
            return await with_retry(lambda: MuseClient.history(self, **kwargs), reconnect=self._reconnect)

        async def _reconnect(self) -> None:
            conn = self.conn
            self.conn = None
            self.fs = None
            if conn is not None:
                try:
                    await conn.close()
                except Exception:  # noqa: BLE001 — kết nối cũ đã hỏng
                    pass
            await self.connect()

    return ResilientMuseClient
