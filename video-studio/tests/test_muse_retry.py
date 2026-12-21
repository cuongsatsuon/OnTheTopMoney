"""Thử lại lần hỏi kết quả Muse khi lỗi tạm (`muse_retry.py`)."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest

from video_studio.muse_retry import HISTORY_RETRIES, is_transient, with_retry


class MuseRpcError(Exception):
    def __init__(self, message: str, *, status: int | None = None, body: bytes | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


class MuseProtocolError(Exception):
    pass


class MuseAuthError(Exception):
    pass


def run(coro: Any) -> Any:
    return asyncio.run(coro)


class Script:
    """`call` lần lượt ném các lỗi trong `errors` rồi trả "ok"; đếm số lần nối lại / chờ."""

    def __init__(self, errors: list[BaseException]) -> None:
        self.errors = list(errors)
        self.calls = 0
        self.reconnects = 0
        self.sleeps: list[float] = []

    async def call(self) -> str:
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)
        return "ok"

    async def reconnect(self) -> None:
        self.reconnects += 1

    async def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)

    def go(self, retries: int = HISTORY_RETRIES) -> str:
        return run(with_retry(self.call, reconnect=self.reconnect, retries=retries, sleep=self.sleep))


def test_hatch_502_luc_hoi_ket_qua_thi_hoi_lai_khong_noi_lai() -> None:
    s = Script([MuseRpcError("Hatch RPC returned HTTP 502: secret", status=502), MuseRpcError("Hatch RPC returned HTTP 503", status=503)])
    assert s.go() == "ok"
    assert (s.calls, s.reconnects, s.sleeps) == (3, 0, [3.0, 6.0])


def test_mat_ket_noi_thi_noi_lai_roi_hoi_tiep() -> None:
    s = Script([MuseProtocolError("Noise connection closed"), ConnectionResetError("reset")])
    assert s.go() == "ok"
    assert (s.calls, s.reconnects) == (3, 2)


def test_luong_bi_ngat_va_429_la_loi_tam() -> None:
    assert is_transient(MuseRpcError("Hatch stream reset code=2: x"))
    assert is_transient(MuseRpcError("Hatch RPC returned HTTP 429", status=429))
    assert is_transient(TimeoutError())


@pytest.mark.parametrize("exc", [MuseRpcError("Hatch RPC returned HTTP 400", status=400), MuseAuthError("expired"), ValueError("bad")])
def test_loi_khong_tam_nem_ngay(exc: BaseException) -> None:
    s = Script([exc])
    with pytest.raises(type(exc)):
        s.go()
    assert (s.calls, s.sleeps) == (1, [])


def test_het_luot_thu_lai_thi_nem_loi_cuoi() -> None:
    s = Script([MuseRpcError("Hatch RPC returned HTTP 502", status=502) for _ in range(4)])
    with pytest.raises(MuseRpcError):
        s.go(retries=3)
    assert s.calls == 4
    assert s.sleeps == [3.0, 6.0, 9.0]


def test_gian_cach_toi_da_15_giay() -> None:
    s = Script([MuseRpcError("x", status=502) for _ in range(7)])
    assert s.go() == "ok"
    assert s.sleeps == [3.0, 6.0, 9.0, 12.0, 15.0, 15.0, 15.0]


def test_lop_client_that_boc_history() -> None:
    pytest.importorskip("muse_ai")
    from muse_ai import MuseClient

    from video_studio.muse_retry import resilient_client_class

    cls = resilient_client_class()
    assert issubclass(cls, MuseClient)
    assert cls.history is not MuseClient.history


def test_client_that_hoi_lich_su_gap_502_roi_qua(monkeypatch: pytest.MonkeyPatch) -> None:
    """`history` thật của `MuseClient` (raise_for_status) gặp Hatch 502 một lần → lớp bọc hỏi lại, trả kết quả lần sau."""
    pytest.importorskip("muse_ai")
    from muse_ai.transport import RpcResponse

    from video_studio import muse_retry

    async def no_sleep(_: float) -> None:
        return None

    monkeypatch.setattr(muse_retry.asyncio, "sleep", no_sleep)
    replies = [RpcResponse(status=502, headers=[], body=b"bad gateway"), RpcResponse(status=200, headers=[], body=b'{"messages": []}')]
    seen: list[tuple[str, str]] = []

    class FakeConn:
        async def request(self, method: str, path: str, params: dict) -> RpcResponse:
            seen.append((method, path))
            return replies.pop(0)

    cls = muse_retry.resilient_client_class()
    client = cls.__new__(cls)
    client.conn = FakeConn()
    client.fs = None
    assert run(client.history(session_id="s1", limit=80)) == {"messages": []}
    assert seen == [("GET", "/chat/history"), ("GET", "/chat/history")]
