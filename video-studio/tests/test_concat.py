"""Ma trận `/concat` (Story 10.6): token, URL chỉ https + host được phép, dữ liệu sai, ghép thành công (ffmpeg / tải giả),
clip không tiếng → chèn im lặng, gọi lại → file cũ, lỗi ffmpeg / quá giờ / clip không còn, bận, tải bằng httpx (redirect,
404, 5xx, quá cỡ), env `VIDEO_STUDIO_FETCH_HOSTS`, và một lượt ffmpeg thật (bỏ qua khi máy không có ffmpeg)."""

from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from conftest import MP4, TOKEN, FakeAuth, FakeAuthError, FakeClient, FakeMuse
from video_studio.app import MuseBackend, create_app
from video_studio.concat import ConcatError, ConcatTools, check_clip_url, make_http_fetch, subprocess_run
from video_studio.settings import Settings, SettingsError

CDN = "https://res.cloudinary.com/demo/video/upload/v1/ottm/public"


def clip_urls(n: int) -> list[dict]:
    return [{"url": f"{CDN}/clip-{i}.mp4"} for i in range(1, n + 1)]


def body(job: str = "montage-1", n: int = 3, **extra: object) -> dict:
    return {"jobRef": job, "clips": clip_urls(n), "width": 720, "height": 1280, **extra}


@dataclass
class FakeTools:
    """Tải / ffmpeg / ffprobe giả: ghi lại lệnh, không chạy gì."""

    #: Clip (1-based) không có tiếng.
    silent: set[int] = field(default_factory=set)
    ffmpeg_code: int = 0
    ffmpeg_timeout: bool = False
    fetch_error: ConcatError | None = None
    hold: asyncio.Event | None = None
    fetched: list[str] = field(default_factory=list)
    commands: list[list[str]] = field(default_factory=list)

    async def fetch(self, url: str, dest: Path, max_bytes: int, timeout: float) -> None:
        self.fetched.append(url)
        if self.hold is not None:
            await self.hold.wait()
        if self.fetch_error is not None:
            raise self.fetch_error
        dest.write_bytes(MP4)

    async def run(self, cmd: Sequence[str], timeout: float) -> tuple[int, bytes]:
        self.commands.append(list(cmd))
        if cmd[0] == "ffprobe":
            name = Path(cmd[-1]).name
            index = int(name.removeprefix("clip-").removesuffix(".mp4")) if name.startswith("clip-") else 0
            streams = [{"codec_type": "video"}] + ([] if index in self.silent else [{"codec_type": "audio"}])
            duration = "29.5" if index == 0 else "6.25"
            return 0, json.dumps({"streams": streams, "format": {"duration": duration}}).encode()
        if self.ffmpeg_timeout:
            raise TimeoutError
        if self.ffmpeg_code == 0:
            Path(cmd[-1]).write_bytes(MP4 + b"montage")
        return self.ffmpeg_code, b""

    def tools(self) -> ConcatTools:
        return ConcatTools(fetch=self.fetch, run=self.run)

    def ffmpeg_calls(self) -> list[list[str]]:
        return [c for c in self.commands if c[0] == "ffmpeg"]


@pytest.fixture
def tools() -> FakeTools:
    return FakeTools()


@pytest.fixture
def studio(settings: Settings, muse: FakeMuse, tools: FakeTools) -> Iterator[TestClient]:
    backend = MuseBackend(new_auth=lambda: FakeAuth(muse), new_client=lambda auth: FakeClient(muse, auth), auth_error=FakeAuthError)  # type: ignore[arg-type]
    app = create_app(settings, backend, tools=tools.tools())
    with TestClient(app, headers={"X-Studio-Token": TOKEN}) as client:
        yield client


# ---------- Token + URL + dữ liệu ----------


@pytest.mark.parametrize("token", [None, "", "sai"])
def test_concat_can_token(studio: TestClient, tools: FakeTools, token: str | None) -> None:
    headers = {"X-Studio-Token": token} if token is not None else {"X-Studio-Token": ""}
    res = studio.post("/concat", json=body(), headers=headers)
    assert (res.status_code, res.json()["code"]) == (403, "STUDIO_TOKEN_INVALID")
    assert tools.fetched == []


@pytest.mark.parametrize(
    "url",
    [
        "http://res.cloudinary.com/demo/video/upload/a.mp4",
        "https://evil.example.com/a.mp4",
        "https://res.cloudinary.com.evil.example/a.mp4",
        "https://user:pw@res.cloudinary.com/a.mp4",
        "https://res.cloudinary.com:8443/a.mp4",
        "file:///etc/passwd",
        "https:///a.mp4",
    ],
)
def test_url_la_bi_tu_choi_khong_tai(studio: TestClient, tools: FakeTools, settings: Settings, url: str) -> None:
    res = studio.post("/concat", json={**body(n=2), "clips": [{"url": f"{CDN}/ok.mp4"}, {"url": url}]})
    assert (res.status_code, res.json()["code"]) == (400, "INVALID_REQUEST")
    assert url not in res.text
    assert tools.fetched == []
    assert not (settings.outputs_dir / "montage-1").exists()


def test_check_clip_url_host_khong_phan_biet_hoa_thuong() -> None:
    check_clip_url("https://RES.Cloudinary.com/a.mp4", ("res.cloudinary.com",))
    check_clip_url("https://res.cloudinary.com:443/a.mp4", ("res.cloudinary.com",))
    with pytest.raises(ConcatError):
        check_clip_url("https://cdn.example/a.mp4", ("res.cloudinary.com",))


@pytest.mark.parametrize(
    "payload",
    [
        body(n=1),
        body(n=13),
        body(job="../x"),
        body(width=721),
        body(height=4000),
        {**body(), "extra": True},
    ],
)
def test_du_lieu_sai_422(studio: TestClient, tools: FakeTools, payload: dict) -> None:
    res = studio.post("/concat", json=payload)
    assert (res.status_code, res.json()["code"]) == (422, "VALIDATION_FAILED")
    assert tools.fetched == []


# ---------- Ghép ----------


def test_ghep_thanh_cong_chen_im_lang_cho_clip_khong_tieng_roi_goi_lai_tra_file_cu(studio: TestClient, tools: FakeTools, settings: Settings) -> None:
    tools.silent = {2}
    res = studio.post("/concat", json=body(n=3))
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["files"] == [{"name": "video-1.mp4", "bytes": len(MP4 + b"montage")}]
    assert data["durationSec"] == 29.5
    assert data["reused"] is False
    assert tools.fetched == [c["url"] for c in clip_urls(3)]
    [cmd] = tools.ffmpeg_calls()
    graph = cmd[cmd.index("-filter_complex") + 1]
    # Mỗi đầu vào chỉ được đọc file cục bộ.
    inputs = [i for i, arg in enumerate(cmd) if arg == "-i"]
    assert len(inputs) == 3 and all(cmd[i - 2 : i] == ["-protocol_whitelist", "file"] for i in inputs)
    assert all("-protocol_whitelist" in c for c in tools.commands if c[0] == "ffprobe")
    assert graph.count("scale=720:1280:force_original_aspect_ratio=decrease") == 3
    assert "pad=720:1280:(ow-iw)/2:(oh-ih)/2" in graph
    assert "fps=30" in graph and "format=yuv420p" in graph
    assert "[0:a]aresample=44100" in graph and "[2:a]aresample=44100" in graph
    assert "[1:a]" not in graph
    assert "anullsrc=r=44100:cl=stereo,atrim=duration=6.250" in graph
    assert graph.endswith("[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[v][a]")
    assert ["-c:v", "libx264"] == cmd[cmd.index("-c:v") : cmd.index("-c:v") + 2]
    assert cmd[cmd.index("-ar") + 1] == "44100" and cmd[cmd.index("-ac") + 1] == "2"
    # File ghép tải được như video Muse; thư mục tạm đã dọn.
    got = studio.get("/files/montage-1/video-1.mp4")
    assert got.status_code == 200 and got.content == MP4 + b"montage"
    assert list(settings.tmp_dir.iterdir()) == []

    again = studio.post("/concat", json=body(n=3))
    assert again.json() == {"files": data["files"], "durationSec": 29.5, "reused": True}
    assert len(tools.ffmpeg_calls()) == 1
    assert len(tools.fetched) == 3


@pytest.mark.parametrize(
    ("setup", "status", "code"),
    [
        (lambda t: setattr(t, "ffmpeg_code", 1), 502, "CONCAT_FAILED"),
        (lambda t: setattr(t, "ffmpeg_timeout", True), 502, "CONCAT_FAILED"),
        (lambda t: setattr(t, "fetch_error", ConcatError(400, "CLIP_UNAVAILABLE", "không tải được clip (HTTP 404)")), 400, "CLIP_UNAVAILABLE"),
        (lambda t: setattr(t, "fetch_error", ConcatError(502, "CONCAT_FAILED", "tải clip lỗi mạng")), 502, "CONCAT_FAILED"),
    ],
)
def test_ghep_loi(studio: TestClient, tools: FakeTools, settings: Settings, setup, status: int, code: str) -> None:  # noqa: ANN001
    setup(tools)
    res = studio.post("/concat", json=body())
    assert (res.status_code, res.json()["code"]) == (status, code)
    assert CDN not in res.text
    assert not (settings.outputs_dir / "montage-1").exists()
    assert list(settings.tmp_dir.iterdir()) == []


def test_dang_ghep_video_khac_thi_tu_choi_ngay(studio: TestClient, tools: FakeTools) -> None:
    async def scenario() -> tuple[int, str, int]:
        tools.hold = asyncio.Event()
        transport = httpx.ASGITransport(app=studio.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://studio", headers={"X-Studio-Token": TOKEN}) as http:
            first = asyncio.create_task(http.post("/concat", json=body("montage-1")))
            while not tools.fetched:
                await asyncio.sleep(0.01)
            busy = await http.post("/concat", json=body("montage-2"))
            tools.hold.set()
            done = await first
        return busy.status_code, busy.json()["code"], done.status_code

    assert asyncio.run(scenario()) == (503, "STUDIO_BUSY", 200)


# ---------- Tải bằng httpx ----------


def run_fetch(handler, tmp_path: Path, max_bytes: int = 1024) -> Path:  # noqa: ANN001
    dest = tmp_path / "clip.mp4"
    fetch = make_http_fetch(httpx.MockTransport(handler))
    asyncio.run(fetch(f"{CDN}/a.mp4", dest, max_bytes, 5.0))
    return dest


def test_tai_clip_ok(tmp_path: Path) -> None:
    dest = run_fetch(lambda request: httpx.Response(200, content=MP4), tmp_path)
    assert dest.read_bytes() == MP4


@pytest.mark.parametrize(
    ("response", "status", "code"),
    [
        (httpx.Response(302, headers={"location": "https://evil.example/x"}), 400, "CLIP_UNAVAILABLE"),
        (httpx.Response(404), 400, "CLIP_UNAVAILABLE"),
        (httpx.Response(410), 400, "CLIP_UNAVAILABLE"),
        (httpx.Response(503), 502, "CONCAT_FAILED"),
        (httpx.Response(200, content=b"x" * 2048), 400, "CLIP_UNAVAILABLE"),
    ],
)
def test_tai_clip_loi(tmp_path: Path, response: httpx.Response, status: int, code: str) -> None:
    with pytest.raises(ConcatError) as err:
        run_fetch(lambda request: response, tmp_path)
    assert (err.value.status, err.value.code) == (status, code)


def test_tai_clip_loi_mang(tmp_path: Path) -> None:
    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    with pytest.raises(ConcatError) as err:
        run_fetch(boom, tmp_path)
    assert (err.value.status, err.value.code) == (502, "CONCAT_FAILED")


# ---------- Env ----------


def test_fetch_hosts_tu_env() -> None:
    base = {"VIDEO_STUDIO_TOKEN": TOKEN, "VIDEO_STUDIO_STATE_KEY": Fernet.generate_key().decode()}
    assert Settings.from_env(base).fetch_hosts == ("res.cloudinary.com",)
    assert Settings.from_env({**base, "VIDEO_STUDIO_FETCH_HOSTS": " Res.Cloudinary.com , cdn.example.vn "}).fetch_hosts == ("res.cloudinary.com", "cdn.example.vn")
    with pytest.raises(SettingsError):
        Settings.from_env({**base, "VIDEO_STUDIO_FETCH_HOSTS": "https://evil.example/x"})


# ---------- ffmpeg thật ----------


@pytest.mark.skipif(shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None, reason="máy không có ffmpeg")
def test_ffmpeg_that_ghep_hai_clip_khac_co_va_mot_clip_khong_tieng(settings: Settings, muse: FakeMuse, tmp_path: Path) -> None:
    sources = tmp_path / "src"
    sources.mkdir()
    one, two = sources / "one.mp4", sources / "two.mp4"
    # Clip 1: 640×360 có tiếng 1 giây; clip 2: 480×854 không tiếng 1,5 giây.
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=1", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-shortest", "-pix_fmt", "yuv420p", str(one)],
        check=True,
    )
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=480x854:rate=24:duration=1.5", "-pix_fmt", "yuv420p", str(two)], check=True)
    files = {f"{CDN}/one.mp4": one, f"{CDN}/two.mp4": two}

    async def local_fetch(url: str, dest: Path, max_bytes: int, timeout: float) -> None:
        shutil.copyfile(files[url], dest)

    backend = MuseBackend(new_auth=lambda: FakeAuth(muse), new_client=lambda auth: FakeClient(muse, auth), auth_error=FakeAuthError)  # type: ignore[arg-type]
    app = create_app(settings, backend, tools=ConcatTools(fetch=local_fetch, run=subprocess_run))
    with TestClient(app, headers={"X-Studio-Token": TOKEN}) as client:
        res = client.post("/concat", json={"jobRef": "real-1", "clips": [{"url": u} for u in files], "width": 720, "height": 1280})
    assert res.status_code == 200, res.text
    assert 2.3 <= res.json()["durationSec"] <= 2.8
    out = settings.outputs_dir / "real-1" / "video-1.mp4"
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,sample_rate,channels", "-of", "json", str(out)],
        check=True,
        capture_output=True,
    )
    streams = {s["codec_type"]: s for s in json.loads(probe.stdout)["streams"]}
    assert (streams["video"]["codec_name"], streams["video"]["width"], streams["video"]["height"]) == ("h264", 720, 1280)
    assert (streams["audio"]["codec_name"], streams["audio"]["sample_rate"], streams["audio"]["channels"]) == ("aac", "44100", 2)


def test_quiet_http_logs_hides_request_urls() -> None:
    """httpx log mỗi request ở INFO kèm URL — sidecar hạ về WARNING để không log URL clip."""
    import logging

    from video_studio.app import quiet_http_logs

    quiet_http_logs()
    assert not logging.getLogger("httpx").isEnabledFor(logging.INFO)
    assert not logging.getLogger("httpcore").isEnabledFor(logging.INFO)
    assert logging.getLogger("httpx").isEnabledFor(logging.WARNING)


def test_ca_luot_qua_gio_thi_502_va_don_sach(studio: TestClient, tools: FakeTools, settings: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    """Cả lượt (tải + ffprobe + ffmpeg) quá `CONCAT_TOTAL_SECONDS` → 502 `CONCAT_FAILED`, không để file dở."""
    import video_studio.concat as concat_module

    monkeypatch.setattr(concat_module, "CONCAT_TOTAL_SECONDS", 0.05)
    tools.hold = asyncio.Event()  # tải clip treo mãi
    res = studio.post("/concat", json=body())
    assert (res.status_code, res.json()["code"]) == (502, "CONCAT_FAILED")
    assert not (settings.outputs_dir / "montage-1").exists()
    assert list(settings.tmp_dir.iterdir()) == []


@pytest.mark.skipif(shutil.which("sh") is None, reason="cần sh")
def test_subprocess_bi_huy_tu_ngoai_thi_giet_tien_trinh(tmp_path: Path) -> None:
    """Hạn cả lượt huỷ lời gọi đang chạy ffmpeg → tiến trình bị giết (không chạy tiếp sau khi đã báo lỗi)."""
    marker = tmp_path / "done"

    async def scenario() -> None:
        async with asyncio.timeout(0.2):
            await subprocess_run(["sh", "-c", f"sleep 1; touch {marker}"], 30.0)

    with pytest.raises(TimeoutError):
        asyncio.run(scenario())
    import time

    time.sleep(1.3)
    assert not marker.exists()
