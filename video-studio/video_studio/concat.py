"""Ghép video từ các clip cảnh (Story 10.6) — ffmpeg trong sidecar.

Server gửi URL Cloudinary (https) của các clip đã chọn theo thứ tự cảnh. Sidecar:
1. Kiểm URL: chỉ `https`, host thuộc `VIDEO_STUDIO_FETCH_HOSTS` (mặc định `res.cloudinary.com`), không user / cổng lạ.
   Sai → 400 `INVALID_REQUEST`, không tải gì.
2. Tải từng clip (không theo redirect, mỗi clip ≤ `CLIP_MAX_BYTES`, hạn `FETCH_TIMEOUT_SECONDS`) vào thư mục tạm trong
   `/data/tmp`. URL không còn (403 / 404 / 410) hoặc redirect / quá cỡ → 400 `CLIP_UNAVAILABLE`; lỗi mạng / 5xx → 502
   `CONCAT_FAILED` (server thử lại một lần).
3. `ffprobe` từng clip (có tiếng không, độ dài), rồi `ffmpeg`: scale + pad về `width × height`, 30 fps, H.264 `yuv420p`,
   AAC 44,1 kHz stereo (clip không tiếng → chèn tiếng im lặng đúng độ dài), nối bằng filter `concat`.
4. Ghi `outputs/<jobRef>/video-1.mp4` (ghi file tạm rồi đổi tên — không bao giờ để file dở), trả độ dài thật (ffprobe).
ffmpeg lỗi / quá `FFMPEG_TIMEOUT_SECONDS`, hoặc cả lượt quá `CONCAT_TOTAL_SECONDS` (dưới hạn HTTP 780 giây của server, để
lượt thử lại của server không gặp lượt cũ còn chạy) → 502 `CONCAT_FAILED`. ffmpeg / ffprobe chỉ đọc file cục bộ
(`-protocol_whitelist file`). Không log URL (chỉ số clip, mã lỗi, thời gian).
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

log = logging.getLogger("video_studio.concat")

#: Mỗi clip tải về tối đa (byte).
CLIP_MAX_BYTES = 200 * 1024 * 1024
#: Hạn tải một clip (giây).
FETCH_TIMEOUT_SECONDS = 60.0
#: Hạn cả lượt ffmpeg (giây).
FFMPEG_TIMEOUT_SECONDS = 600.0
#: Hạn một lượt ffprobe (giây).
PROBE_TIMEOUT_SECONDS = 30.0
#: Hạn cả lượt ghép: tải mọi clip + ffprobe + ffmpeg (giây) — dưới hạn HTTP 780 giây của server.
CONCAT_TOTAL_SECONDS = 720.0
#: Đầu vào ffmpeg / ffprobe chỉ được là file cục bộ (clip tải về là dữ liệu ngoài — không cho mở giao thức khác).
INPUT_GUARD = ["-protocol_whitelist", "file"]
CLIPS_MIN = 2
CLIPS_MAX = 12
OUTPUT_NAME = "video-1.mp4"
FPS = 30
AUDIO_RATE = 44_100


class ConcatError(Exception):
    """Lỗi ghép đã phân loại (`status`, `code`) — thông báo an toàn, không chép URL."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


#: `fetch(url, dest, max_bytes, timeout)` — tải một clip về `dest`.
Fetch = Callable[[str, Path, int, float], Awaitable[None]]
#: `run(cmd, timeout)` → `(exit_code, stdout)`; quá giờ → ném `TimeoutError` (đã huỷ tiến trình).
Run = Callable[[Sequence[str], float], Awaitable[tuple[int, bytes]]]


@dataclass(frozen=True)
class ConcatTools:
    """Phần gọi ra ngoài (tải clip, chạy ffmpeg / ffprobe) — test thay bằng bản giả."""

    fetch: Fetch
    run: Run


def check_clip_url(url: str, allowed_hosts: Sequence[str]) -> None:
    """URL clip phải là `https://<host được phép>/…` (không user:pass, cổng 443 hoặc không ghi). Sai → 400."""
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        raise ConcatError(400, "INVALID_REQUEST", "URL clip không hợp lệ") from None
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or not host or parts.username or parts.password or port not in (None, 443):
        raise ConcatError(400, "INVALID_REQUEST", "URL clip phải là https")
    if host not in {h.lower() for h in allowed_hosts}:
        raise ConcatError(400, "INVALID_REQUEST", "host của clip không được phép")


def make_http_fetch(transport: object | None = None) -> Fetch:
    """`fetch` bằng httpx: không theo redirect, dừng khi vượt `max_bytes` (`transport` chỉ để test)."""
    import httpx

    async def fetch(url: str, dest: Path, max_bytes: int, timeout: float) -> None:
        try:
            async with asyncio.timeout(timeout):
                async with httpx.AsyncClient(follow_redirects=False, timeout=timeout, transport=transport) as client:  # type: ignore[arg-type]
                    async with client.stream("GET", url) as res:
                        if res.status_code in (403, 404, 410) or 300 <= res.status_code < 400:
                            raise ConcatError(400, "CLIP_UNAVAILABLE", f"không tải được clip (HTTP {res.status_code})")
                        if res.status_code != 200:
                            raise ConcatError(502, "CONCAT_FAILED", f"kho clip lỗi (HTTP {res.status_code})")
                        declared = res.headers.get("content-length")
                        if declared and declared.isdigit() and int(declared) > max_bytes:
                            raise ConcatError(400, "CLIP_UNAVAILABLE", "clip quá lớn")
                        size = 0
                        with dest.open("wb") as out:
                            async for chunk in res.aiter_bytes():
                                size += len(chunk)
                                if size > max_bytes:
                                    raise ConcatError(400, "CLIP_UNAVAILABLE", "clip quá lớn")
                                out.write(chunk)
        except ConcatError:
            raise
        except (TimeoutError, httpx.HTTPError):
            raise ConcatError(502, "CONCAT_FAILED", "tải clip lỗi mạng / quá giờ") from None

    return fetch


async def subprocess_run(cmd: Sequence[str], timeout: float) -> tuple[int, bytes]:
    """Chạy lệnh (không qua shell), bỏ stderr (có thể chép đường dẫn tạm). Quá giờ → huỷ tiến trình + `TimeoutError`; bị huỷ
    từ ngoài (hạn cả lượt) → cũng huỷ tiến trình rồi ném tiếp."""
    proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    try:
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout)
    except BaseException:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
        raise
    return proc.returncode or 0, stdout


def default_tools() -> ConcatTools:
    return ConcatTools(fetch=make_http_fetch(), run=subprocess_run)


@dataclass(frozen=True)
class ClipInfo:
    has_audio: bool
    duration: float


async def probe(run: Run, path: Path) -> ClipInfo:
    """ffprobe một file: có luồng tiếng không + độ dài (giây). Hỏng → 502 `CONCAT_FAILED`."""
    cmd = ["ffprobe", "-v", "error", *INPUT_GUARD, "-show_entries", "stream=codec_type:format=duration", "-of", "json", str(path)]
    try:
        code, out = await run(cmd, PROBE_TIMEOUT_SECONDS)
    except TimeoutError:
        raise ConcatError(502, "CONCAT_FAILED", "ffprobe quá giờ") from None
    if code != 0:
        raise ConcatError(502, "CONCAT_FAILED", "clip không đọc được")
    try:
        data = json.loads(out or b"{}")
        streams = data.get("streams") or []
        duration = float((data.get("format") or {}).get("duration") or 0)
    except (ValueError, TypeError, AttributeError):
        raise ConcatError(502, "CONCAT_FAILED", "clip không đọc được") from None
    if not any(s.get("codec_type") == "video" for s in streams if isinstance(s, dict)) or duration <= 0:
        raise ConcatError(502, "CONCAT_FAILED", "clip không có hình")
    return ClipInfo(has_audio=any(s.get("codec_type") == "audio" for s in streams if isinstance(s, dict)), duration=duration)


def ffmpeg_args(inputs: Sequence[Path], infos: Sequence[ClipInfo], width: int, height: int, output: Path) -> list[str]:
    """Lệnh ffmpeg: chuẩn hoá từng clip (hình + tiếng, chèn im lặng khi thiếu) rồi `concat` theo thứ tự."""
    args = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
    for path in inputs:
        args += [*INPUT_GUARD, "-i", str(path)]
    chains: list[str] = []
    pairs: list[str] = []
    for i, info in enumerate(infos):
        chains.append(
            f"[{i}:v]scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps={FPS},format=yuv420p[v{i}]"
        )
        if info.has_audio:
            chains.append(f"[{i}:a]aresample={AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}]")
        else:
            chains.append(f"anullsrc=r={AUDIO_RATE}:cl=stereo,atrim=duration={info.duration:.3f},aformat=sample_fmts=fltp[a{i}]")
        pairs.append(f"[v{i}][a{i}]")
    chains.append(f"{''.join(pairs)}concat=n={len(infos)}:v=1:a=1[v][a]")
    args += [
        "-filter_complex",
        ";".join(chains),
        "-map",
        "[v]",
        "-map",
        "[a]",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-r",
        str(FPS),
        "-c:a",
        "aac",
        "-ar",
        str(AUDIO_RATE),
        "-ac",
        "2",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(output),
    ]
    return args


async def concat_clips(
    tools: ConcatTools,
    urls: Sequence[str],
    *,
    width: int,
    height: int,
    work_dir: Path,
    out_dir: Path,
) -> float:
    """Tải + chuẩn hoá + nối các clip → `out_dir/video-1.mp4`; trả độ dài (giây). Lỗi / quá `CONCAT_TOTAL_SECONDS` →
    `ConcatError`."""
    try:
        async with asyncio.timeout(CONCAT_TOTAL_SECONDS):
            return await _concat_clips(tools, urls, width=width, height=height, work_dir=work_dir, out_dir=out_dir)
    except TimeoutError:
        raise ConcatError(502, "CONCAT_FAILED", "ghép video quá giờ") from None


async def _concat_clips(
    tools: ConcatTools,
    urls: Sequence[str],
    *,
    width: int,
    height: int,
    work_dir: Path,
    out_dir: Path,
) -> float:
    inputs: list[Path] = []
    for index, url in enumerate(urls, start=1):
        dest = work_dir / f"clip-{index}.mp4"
        await tools.fetch(url, dest, CLIP_MAX_BYTES, FETCH_TIMEOUT_SECONDS)
        if not dest.is_file() or dest.stat().st_size == 0:
            raise ConcatError(400, "CLIP_UNAVAILABLE", f"clip {index} rỗng")
        inputs.append(dest)
    infos = [await probe(tools.run, path) for path in inputs]
    partial = work_dir / "montage.mp4"
    try:
        code, _ = await tools.run(ffmpeg_args(inputs, infos, width, height, partial), FFMPEG_TIMEOUT_SECONDS)
    except TimeoutError:
        raise ConcatError(502, "CONCAT_FAILED", "ffmpeg quá giờ") from None
    if code != 0 or not partial.is_file() or partial.stat().st_size == 0:
        raise ConcatError(502, "CONCAT_FAILED", f"ffmpeg lỗi (mã {code})")
    duration = (await probe(tools.run, partial)).duration
    out_dir.mkdir(parents=True, exist_ok=True)
    partial.replace(out_dir / OUTPUT_NAME)
    return round(duration, 2)
