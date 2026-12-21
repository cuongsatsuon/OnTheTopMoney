"""Ma trận API sidecar (spec 10.1): token, đăng nhập OTP, tạo video, tải / xoá file, chống path traversal."""

from __future__ import annotations

import asyncio
import base64

import httpx
import pytest
from fastapi.testclient import TestClient

from conftest import MP4, PNG, TOKEN, Clock, FakeMuse
from video_studio.app import PENDING_LOGIN_TTL_SECONDS, STATUS_CACHE_SECONDS, mask_contact
from video_studio.settings import Settings, SettingsError

EMAIL = "chu.shop@example.com"


def login(client: TestClient) -> None:
    assert client.post("/auth/start", json={"contactPoint": EMAIL}).status_code == 200
    assert client.post("/auth/confirm", json={"otp": "123456"}).status_code == 200


def gen_body(job: str = "job-1", **extra: object) -> dict:
    return {"jobRef": job, "prompt": "A slow push-in on a serum bottle", **extra}


# ---------- Token ----------


def test_health_khong_can_token(client: TestClient) -> None:
    res = client.get("/health", headers={"X-Studio-Token": ""})
    assert res.status_code == 200
    assert res.json()["ok"] is True


@pytest.mark.parametrize("token", [None, "", "sai", TOKEN + "x", TOKEN[:-1]])
@pytest.mark.parametrize(
    ("method", "path"),
    [("get", "/auth/status"), ("post", "/auth/logout"), ("post", "/generate"), ("get", "/files/job-1/video-1.mp4"), ("delete", "/files/job-1")],
)
def test_token_sai_bi_chan(client: TestClient, muse: FakeMuse, token: str | None, method: str, path: str) -> None:
    headers = {} if token is None else {"X-Studio-Token": token}
    with TestClient(client.app) as bare:
        res = bare.request(method, path, headers=headers, json=gen_body() if path == "/generate" else None)
    assert res.status_code == 403
    assert res.json()["code"] == "STUDIO_TOKEN_INVALID"
    assert muse.calls == []


# ---------- Đăng nhập ----------


def test_luong_dang_nhap_day_du(client: TestClient, muse: FakeMuse, settings: Settings) -> None:
    assert client.get("/auth/status").json() == {"loggedIn": False, "pendingLogin": None}

    res = client.post("/auth/start", json={"contactPoint": EMAIL})
    assert res.status_code == 200
    body = res.json()
    assert body["pendingLogin"]["contactHint"] == "c***@example.com"
    assert body["pendingLogin"]["expiresAt"].endswith("Z")
    assert ("send_otp", EMAIL, "VN") in muse.calls

    res = client.post("/auth/confirm", json={"otp": "000000"})
    assert res.status_code == 400
    assert res.json()["code"] == "MUSE_LOGIN_FAILED"
    # Mã sai: vẫn chờ mã, chưa lưu phiên.
    assert client.get("/auth/status").json()["pendingLogin"] is not None
    assert not settings.cookie_path.exists()

    res = client.post("/auth/confirm", json={"otp": "123456"})
    assert res.status_code == 200
    assert res.json() == {"loggedIn": True, "pendingLogin": None}
    assert settings.cookie_path.exists()
    assert client.get("/auth/status").json() == {"loggedIn": True, "pendingLogin": None}

    res = client.post("/auth/logout")
    assert res.json() == {"loggedIn": False, "pendingLogin": None}
    assert not settings.cookie_path.exists()
    assert client.get("/auth/status").json()["loggedIn"] is False


def test_xac_nhan_khi_chua_gui_ma(client: TestClient) -> None:
    res = client.post("/auth/confirm", json={"otp": "123456"})
    assert res.status_code == 409
    assert res.json()["code"] == "MUSE_LOGIN_EXPIRED"


def test_ma_het_han_sau_10_phut(client: TestClient, clock: Clock, muse: FakeMuse) -> None:
    client.post("/auth/start", json={"contactPoint": EMAIL})
    clock.now += PENDING_LOGIN_TTL_SECONDS + 1
    assert client.get("/auth/status").json()["pendingLogin"] is None
    res = client.post("/auth/confirm", json={"otp": "123456"})
    assert res.status_code == 409
    assert muse.closed >= 1


def test_qua_5_lan_ma_sai_thi_huy_luot(client: TestClient) -> None:
    client.post("/auth/start", json={"contactPoint": EMAIL})
    for _ in range(5):
        assert client.post("/auth/confirm", json={"otp": "999999"}).status_code == 400
    assert client.post("/auth/confirm", json={"otp": "123456"}).status_code == 409


def test_gui_ma_loi_khong_lo_phan_hoi_muse(client: TestClient, muse: FakeMuse) -> None:
    muse.send_otp_fails = True
    res = client.post("/auth/start", json={"contactPoint": EMAIL})
    assert res.status_code == 400
    assert res.json()["code"] == "MUSE_LOGIN_FAILED"
    assert "secret-body" not in res.text
    assert client.get("/auth/status").json()["pendingLogin"] is None


def test_loi_kiem_tra_du_lieu_khong_chep_lai_input(client: TestClient) -> None:
    res = client.post("/auth/confirm", json={"otp": "12 34!!"})
    assert res.status_code == 422
    assert res.json()["code"] == "VALIDATION_FAILED"
    assert "12 34" not in res.text
    res = client.post("/auth/start", json={"contactPoint": "khong-phai-email"})
    assert res.status_code == 422
    assert "khong-phai-email" not in res.text


def test_phien_het_han_thi_status_false_va_co_cache(client: TestClient, muse: FakeMuse, clock: Clock) -> None:
    login(client)
    muse.session_ok = False
    # Vừa đăng nhập: dùng kết quả đã biết trong STATUS_CACHE_SECONDS.
    assert client.get("/auth/status").json()["loggedIn"] is True
    clock.now += STATUS_CACHE_SECONDS + 1
    assert client.get("/auth/status").json()["loggedIn"] is False


def test_phien_nap_lai_can_save_account_thi_van_dang_nhap(client: TestClient, muse: FakeMuse, clock: Clock) -> None:
    login(client)
    muse.session_ok = False
    muse.repairable = True
    clock.now += STATUS_CACHE_SECONDS + 1
    muse.calls.clear()
    assert client.get("/auth/status").json()["loggedIn"] is True
    assert muse.calls == ["check", "save_account", "check"]


def test_mask_contact() -> None:
    assert mask_contact("a@b.vn") == "a***@b.vn"
    assert mask_contact("khong") == "***"


# ---------- Tạo video ----------


def test_tao_video_thanh_cong_tai_va_xoa(client: TestClient, muse: FakeMuse, settings: Settings) -> None:
    login(client)
    res = client.post("/generate", json=gen_body(images=[{"dataBase64": PNG, "mime": "image/png"}], timeoutSec=300))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body == {"sessionId": "sess-1", "files": [{"name": "video-1.mp4", "bytes": len(MP4)}], "downloadErrors": 0, "reused": False}
    assert muse.prompts == ["A slow push-in on a serum bottle"]
    assert muse.images == [[("reference-1.png", base64.b64decode(PNG))]]
    assert ("generate", 300.0, 1) in muse.calls
    # Ảnh tạm đã bị xoá.
    assert list(settings.tmp_dir.iterdir()) == []

    file = client.get("/files/job-1/video-1.mp4")
    assert file.status_code == 200
    assert file.headers["content-type"] == "video/mp4"
    assert file.content == MP4

    # Gọi lại cùng job: trả file cũ, không gọi Muse lần nữa.
    again = client.post("/generate", json=gen_body())
    assert again.json()["reused"] is True
    assert len(muse.prompts) == 1

    assert client.delete("/files/job-1").status_code == 204
    assert client.get("/files/job-1/video-1.mp4").status_code == 404
    assert client.delete("/files/job-1").status_code == 204


def test_ten_file_muse_duoc_doi_khong_de_nhau(client: TestClient, muse: FakeMuse) -> None:
    login(client)
    muse.generate_mode = "two"
    body = client.post("/generate", json=gen_body()).json()
    assert [f["name"] for f in body["files"]] == ["video-1.mp4", "video-2.mp4"]
    assert sorted(f["bytes"] for f in body["files"]) == [len(MP4), len(MP4) + 1]
    # Chỉ đếm, không trả lại URL có chữ ký trong thông báo lỗi tải.
    assert body["downloadErrors"] == 1
    assert "signed.example" not in str(body)


def test_tao_video_khi_chua_dang_nhap(client: TestClient, muse: FakeMuse) -> None:
    res = client.post("/generate", json=gen_body())
    assert res.status_code == 401
    assert res.json()["code"] == "MUSE_NOT_LOGGED_IN"
    assert muse.prompts == []


def test_tao_video_phien_het_han(client: TestClient, muse: FakeMuse) -> None:
    login(client)
    muse.session_ok = False
    res = client.post("/generate", json=gen_body())
    assert res.status_code == 401
    assert res.json()["code"] == "MUSE_NOT_LOGGED_IN"
    assert client.get("/auth/status").json()["loggedIn"] is False


@pytest.mark.parametrize(
    ("message", "step", "detail"),
    [
        ("Muse VM wake failed: HTTP 403: secret-body (cookies=['hatch_sess'])", "đánh thức máy Muse", "HTTP 403"),
        ("bootstrap field 'gatewayUrl' not found", "đọc cấu hình máy Muse", "thiếu gatewayUrl"),
        ("Muse Hatch token request failed: HTTP 429: secret-body", "lấy token kết nối", "HTTP 429"),
    ],
)
def test_loi_ket_noi_may_muse_khong_bao_chua_dang_nhap(
    client: TestClient, muse: FakeMuse, caplog: pytest.LogCaptureFixture, message: str, step: str, detail: str
) -> None:
    login(client)
    muse.connect_error = message
    with caplog.at_level("WARNING"):
        res = client.post("/generate", json=gen_body())
    assert res.status_code == 502
    assert res.json()["code"] == "MUSE_ERROR"
    assert step in res.json()["message"]
    assert "secret" not in res.text and "secret" not in caplog.text and "hatch_sess" not in caplog.text
    assert f"{step} ({detail})" in caplog.text
    # Phiên vẫn hợp lệ: không xoá trạng thái đăng nhập.
    assert client.get("/auth/status").json()["loggedIn"] is True


def test_dang_tao_video_khac_thi_tu_choi_ngay(client: TestClient, muse: FakeMuse) -> None:
    """Lượt tạo mồ côi (worker khởi động lại) còn giữ khoá → lượt mới 503 `STUDIO_BUSY` ngay, không xếp hàng chờ khoá."""
    login(client)
    muse.generate_mode = "hang"

    async def scenario() -> tuple[int, str, int]:
        muse.release = asyncio.Event()
        transport = httpx.ASGITransport(app=client.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://studio", headers={"X-Studio-Token": TOKEN}) as http:
            first = asyncio.create_task(http.post("/generate", json=gen_body("job-1")))
            while not muse.prompts:
                await asyncio.sleep(0.01)
            busy = await http.post("/generate", json=gen_body("job-2"))
            muse.release.set()
            done = await first
        return busy.status_code, busy.json()["code"], done.status_code

    assert asyncio.run(scenario()) == (503, "STUDIO_BUSY", 200)
    assert len(muse.prompts) == 1


@pytest.mark.parametrize(("mode", "status", "code"), [("timeout", 504, "MUSE_TIMEOUT"), ("auth", 401, "MUSE_NOT_LOGGED_IN"), ("boom", 502, "MUSE_ERROR")])
def test_tao_video_loi(client: TestClient, muse: FakeMuse, settings: Settings, mode: str, status: int, code: str) -> None:
    login(client)
    muse.generate_mode = mode
    res = client.post("/generate", json=gen_body())
    assert res.status_code == status
    assert res.json()["code"] == code
    assert "secret-detail" not in res.text
    assert "hatch_sess" not in res.text
    assert not (settings.outputs_dir / "job-1").exists()


@pytest.mark.parametrize(
    "body",
    [
        gen_body(job="../x"),
        gen_body(job=""),
        gen_body(images=[{"dataBase64": "@@@không-phải-base64", "mime": "image/png"}]),
        gen_body(images=[{"dataBase64": PNG, "mime": "image/gif"}]),
        gen_body(images=[{"dataBase64": PNG, "mime": "image/png"}] * 5),
        gen_body(timeoutSec=901),
        {"jobRef": "job-1", "prompt": ""},
    ],
)
def test_tao_video_body_sai(client: TestClient, muse: FakeMuse, body: dict) -> None:
    login(client)
    res = client.post("/generate", json=body)
    assert res.status_code == 422
    assert res.json()["code"] == "VALIDATION_FAILED"
    assert muse.prompts == []


# ---------- Path traversal ----------


@pytest.mark.parametrize(
    "path",
    [
        "/files/job-1/..%2F..%2Fmuse%2Fcookies.enc",
        "/files/..%2Fmuse/cookies.enc",
        "/files/job-1/cookies.enc",
        "/files/job-1/.staged-1.mp4",
        "/files/job-1/video-1.mp4%00.txt",
        "/files/..%2F../video-1.mp4",
        "/files/job-1/../../muse/cookies.enc",
    ],
)
def test_khong_doc_duoc_file_ngoai_outputs(client: TestClient, settings: Settings, path: str) -> None:
    login(client)
    client.post("/generate", json=gen_body())
    res = client.get(path)
    assert res.status_code == 404
    assert b"encrypted" not in res.content


@pytest.mark.parametrize("path", ["/files/..", "/files/..%2Fmuse", "/files/.", "/files/job%2F.."])
def test_khong_xoa_duoc_thu_muc_ngoai_outputs(client: TestClient, settings: Settings, path: str) -> None:
    login(client)
    res = client.delete(path)
    assert res.status_code in (404, 405)
    assert settings.cookie_path.exists()
    assert settings.outputs_dir.exists()


# ---------- Cấu hình ----------


def test_settings_tu_env() -> None:
    from cryptography.fernet import Fernet

    key = Fernet.generate_key().decode()
    s = Settings.from_env({"VIDEO_STUDIO_TOKEN": TOKEN, "VIDEO_STUDIO_STATE_KEY": key, "VIDEO_STUDIO_STATE_DIR": "/tmp/x"})
    assert str(s.cookie_path) == "/tmp/x/muse/cookies.enc"
    assert TOKEN not in repr(s)
    with pytest.raises(SettingsError, match="VIDEO_STUDIO_TOKEN"):
        Settings.from_env({"VIDEO_STUDIO_TOKEN": "ngan", "VIDEO_STUDIO_STATE_KEY": key})
    with pytest.raises(SettingsError, match="VIDEO_STUDIO_STATE_KEY") as err:
        Settings.from_env({"VIDEO_STUDIO_TOKEN": TOKEN, "VIDEO_STUDIO_STATE_KEY": "khoa-sai"})
    assert "khoa-sai" not in str(err.value)


@pytest.mark.parametrize(
    ("mode", "detail"),
    [
        ("rpc", "lúc chờ video, HTTP 429, code=rate_limited"),
        ("reset", "lúc gửi yêu cầu, ngắt luồng mã 2"),
    ],
)
def test_loi_rpc_muse_log_chi_tiet_an_toan(
    client: TestClient, muse: FakeMuse, caplog: pytest.LogCaptureFixture, mode: str, detail: str
) -> None:
    """Muse từ chối / ngắt lượt tạo → 502 MUSE_ERROR; log có chặng, mã HTTP, mã lỗi ngắn — không có thân phản hồi."""
    login(client)
    muse.generate_mode = mode
    with caplog.at_level("WARNING"):
        res = client.post("/generate", json=gen_body())
    assert res.status_code == 502
    assert res.json()["code"] == "MUSE_ERROR"
    assert f"FakeRpcError ({detail}) sau " in caplog.text
    assert "ảnh, prompt" in caplog.text
    assert "secret" not in caplog.text and "secret" not in res.text
