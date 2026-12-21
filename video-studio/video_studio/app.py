"""HTTP API nội bộ của Xưởng video (Story 10.1).

Chỉ server OnTheTopMoney gọi (mạng `backend` của compose, không publish cổng). Mọi route trừ `/health` đòi header
`X-Studio-Token` khớp `VIDEO_STUDIO_TOKEN` (so hằng thời gian). Lỗi trả `{code, message}`:
- `STUDIO_TOKEN_INVALID` 403 · `VALIDATION_FAILED` 422 (không chép lại input — OTP, email) · `NOT_FOUND` 404
- `MUSE_NOT_LOGGED_IN` 401 · `MUSE_LOGIN_FAILED` 400 · `MUSE_LOGIN_EXPIRED` 409 · `MUSE_TIMEOUT` 504 · `MUSE_ERROR` 502
- `STUDIO_BUSY` 503: đang có một lượt tạo khác (vd lượt mồ côi sau khi worker khởi động lại) — từ chối ngay thay vì xếp
  hàng: chờ khoá sẽ ăn vào hạn HTTP của server → server bỏ cuộc trong khi Muse vẫn tạo (tốn lượt, video mồ côi).

Đăng nhập: `/auth/start` (gửi OTP) giữ MỘT lượt đăng nhập chờ trong bộ nhớ (hết hạn 10 phút, tối đa 5 lần nhập mã sai);
`/auth/confirm` xác nhận, lưu phiên mã hoá (`EncryptedMuseAuth`). Tạo video: một lượt một lúc (`asyncio.Lock`), video
tải về `outputs/<jobRef>/video-<n>.<ext>`; gọi lại cùng `jobRef` khi đã có file → trả file cũ, không tạo lần nữa.
Không log OTP, email, cookie, token, prompt hay thông báo lỗi gốc của Muse (chỉ tên lớp lỗi).

Story 10.6: `/concat` ghép các clip cảnh (URL Cloudinary) thành `outputs/<jobRef>/video-1.mp4` bằng ffmpeg (`concat.py`).
Khoá riêng `concat_lock` (ghép được trong lúc Muse đang tạo); bận → 503 `STUDIO_BUSY`. Lỗi: URL sai host / không https →
400 `INVALID_REQUEST`; clip không còn → 400 `CLIP_UNAVAILABLE`; ffmpeg lỗi / quá giờ → 502 `CONCAT_FAILED`. Không log URL.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hmac
import json
import logging
import re
import shutil
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Any, Literal, Protocol

from fastapi import APIRouter, Depends, FastAPI, Header
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from .concat import CLIPS_MAX, CLIPS_MIN, OUTPUT_NAME, ConcatError, ConcatTools, check_clip_url, concat_clips, default_tools, probe
from .settings import Settings

log = logging.getLogger("video_studio")


def quiet_http_logs() -> None:
    """`httpx` / `httpcore` log mỗi request ở INFO kèm URL đầy đủ (URL clip Cloudinary khi ghép) → chỉ log từ WARNING."""
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)

PENDING_LOGIN_TTL_SECONDS = 10 * 60
CONFIRM_ATTEMPTS_MAX = 5
#: Lượt kiểm phiên gần nhất còn dùng được trong bấy nhiêu giây (màn Xưởng video mở lại không gọi Muse liên tục).
STATUS_CACHE_SECONDS = 60

#: `MuseAuthError` của các bước SAU đăng nhập (`MuseClient.connect` → `bootstrap_hatch`): tiền tố thông báo của muse_ai
#: → tên bước. Phiên vẫn hợp lệ, chỉ không kết nối được máy tạo video → báo MUSE_ERROR, không báo "chưa đăng nhập".
CONNECT_STEPS = (
    ("Muse bootstrap page failed", "tải trang Muse"),
    ("bootstrap field", "đọc cấu hình máy Muse"),
    ("Muse VM wake failed", "đánh thức máy Muse"),
    ("Muse Hatch token request failed", "lấy token kết nối"),
    ("Hatch admission credential is missing", "lấy token kết nối"),
)


def connect_step(exc: BaseException) -> tuple[str, str] | None:
    """Bước kết nối hỏng + chi tiết an toàn để log (mã HTTP / tên trường), hoặc `None` nếu là lỗi phiên thật."""
    text = str(exc)
    for prefix, step in CONNECT_STEPS:
        if text.startswith(prefix):
            status = re.search(r"HTTP (\d{3})", text)
            field = re.match(r"bootstrap field '(\w+)'", text)
            detail = f"HTTP {status.group(1)}" if status else f"thiếu {field.group(1)}" if field else "-"
            return step, detail
    return None
SAFE_CODE = re.compile(r"^[A-Za-z0-9_.:-]{1,48}$")


def rpc_detail(exc: BaseException) -> str:
    """Chi tiết an toàn của lỗi Muse khi tạo video để log: chặng (gửi yêu cầu / chờ video), mã HTTP, mã ngắt luồng, mã lỗi
    ngắn trong phản hồi JSON. Không bao giờ log thân phản hồi / thông báo gốc (có thể chép lại prompt, cookie)."""
    text = str(exc)
    parts: list[str] = []
    if text.startswith("Hatch subscription"):
        parts.append("lúc chờ video")
    elif text.startswith(("Hatch stream", "Hatch RPC")):
        parts.append("lúc gửi yêu cầu")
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


#: Thư mục video chưa được server lấy đi (job lỗi giữa chừng) bị dọn sau 3 ngày.
OUTPUT_RETENTION_SECONDS = 3 * 24 * 3600
IMAGE_MAX_BYTES = 10 * 1024 * 1024
IMAGES_MAX = 4
#: Ngoài thời gian chờ Muse: kết nối Hatch + tải video về.
GENERATE_GRACE_SECONDS = 90

JOB_REF = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
VIDEO_NAME = re.compile(r"^video-[0-9]{1,2}\.(mp4|webm|mov|m4v)$")
VIDEO_SUFFIXES = {".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4"}
IMAGE_EXT = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}


class AuthLike(Protocol):
    """Phần `MuseAuth` mà sidecar dùng (test thay bằng bản giả)."""

    async def restart_login(self) -> Any: ...
    async def send_otp(self, contact_point: str, region: str = "VN") -> Any: ...
    async def confirm_otp(self, otp_code: str) -> Any: ...
    async def save_account(self) -> Any: ...
    async def auth_check(self) -> dict: ...
    async def save_cookies(self) -> None: ...
    async def load_cookies(self) -> None: ...
    async def close(self) -> None: ...


class ClientLike(Protocol):
    """Phần `MuseClient` mà sidecar dùng."""

    async def connect(self) -> None: ...
    async def generate_video(self, **kwargs: Any) -> Any: ...
    async def close(self) -> None: ...


@dataclass(frozen=True)
class MuseBackend:
    new_auth: Callable[[], AuthLike]
    new_client: Callable[[AuthLike], ClientLike]
    #: Lớp lỗi "phiên / đăng nhập" của client (`muse_ai.MuseAuthError`).
    auth_error: type[BaseException]


def default_backend(settings: Settings) -> MuseBackend:
    """`muse_ai` thật — import muộn để test không cần gói."""
    from muse_ai import MuseAuthError, MuseClient

    from .secure_auth import EncryptedMuseAuth

    fernet = settings.fernet()
    return MuseBackend(
        new_auth=lambda: EncryptedMuseAuth(state_dir=settings.muse_state_dir, fernet=fernet),
        new_client=lambda auth: MuseClient(auth, state_dir=settings.muse_state_dir),  # type: ignore[arg-type]
        auth_error=MuseAuthError,
    )


class StudioError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class _Body(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class AuthStartBody(_Body):
    contact_point: str = Field(min_length=3, max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    region: str = Field(default="VN", pattern=r"^[A-Z]{2}$")


class AuthConfirmBody(_Body):
    otp: str = Field(pattern=r"^[A-Za-z0-9]{4,12}$")


class GenerateImage(_Body):
    # ~10 MB sau giải mã.
    data_base64: str = Field(min_length=4, max_length=14_000_000)
    mime: Literal["image/jpeg", "image/png", "image/webp"]


class GenerateBody(_Body):
    job_ref: str = Field(pattern=JOB_REF.pattern)
    prompt: str = Field(min_length=1, max_length=4000)
    images: list[GenerateImage] = Field(default_factory=list, max_length=IMAGES_MAX)
    min_videos: int = Field(default=1, ge=1, le=4)
    timeout_sec: int = Field(default=600, ge=60, le=900)


class ConcatClip(_Body):
    url: str = Field(min_length=8, max_length=2048)


class ConcatBody(_Body):
    job_ref: str = Field(pattern=JOB_REF.pattern)
    clips: list[ConcatClip] = Field(min_length=CLIPS_MIN, max_length=CLIPS_MAX)
    width: int = Field(ge=64, le=1920, multiple_of=2)
    height: int = Field(ge=64, le=1920, multiple_of=2)


@dataclass
class PendingLogin:
    auth: AuthLike
    contact_hint: str
    expires_at: float
    expires_iso: str
    attempts: int = 0


def mask_contact(contact: str) -> str:
    """`chu.shop@gmail.com` → `c***@gmail.com` (UI nhắc mã đã gửi tới đâu, không lộ đủ email)."""
    local, _, domain = contact.partition("@")
    return f"{local[:1]}***@{domain}" if domain else "***"


def _video_files(directory: Path) -> list[dict]:
    if not directory.is_dir():
        return []
    return [
        {"name": p.name, "bytes": p.stat().st_size}
        for p in sorted(directory.iterdir())
        if p.is_file() and VIDEO_NAME.match(p.name)
    ]


def _normalize_outputs(directory: Path) -> None:
    """Tên file do Muse đặt (có thể có dấu cách, ký tự lạ) → `video-<n>.<ext>` để route tải file kiểm chặt được."""
    if not directory.is_dir():
        return
    originals = sorted(p for p in directory.iterdir() if p.is_file() and p.suffix.lower() in VIDEO_SUFFIXES)
    # Hai bước (tên tạm rồi tên cuối): tên gốc có thể trùng tên đích của file khác.
    staged = [path.rename(directory / f".staged-{index}{path.suffix.lower()}") for index, path in enumerate(originals, start=1)]
    for index, path in enumerate(staged, start=1):
        path.rename(directory / f"video-{index}{path.suffix}")


def _decode_image(image: GenerateImage) -> bytes:
    try:
        data = base64.b64decode(image.data_base64, validate=True)
    except (binascii.Error, ValueError):
        raise StudioError(422, "VALIDATION_FAILED", "ảnh tham khảo không phải base64 hợp lệ") from None
    if not data or len(data) > IMAGE_MAX_BYTES:
        raise StudioError(422, "VALIDATION_FAILED", "ảnh tham khảo rỗng hoặc quá 10MB")
    return data


def create_app(
    settings: Settings,
    backend: MuseBackend | None = None,
    *,
    clock: Callable[[], float] = time.monotonic,
    tools: ConcatTools | None = None,
) -> FastAPI:
    muse = backend or default_backend(settings)
    concat_tools = tools or default_tools()
    for directory in (settings.muse_state_dir, settings.outputs_dir, settings.tmp_dir):
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)

    pending: PendingLogin | None = None
    status_cache: tuple[bool, float] | None = None
    auth_lock = asyncio.Lock()
    generate_lock = asyncio.Lock()
    concat_lock = asyncio.Lock()

    def muse_error(exc: BaseException, what: str) -> StudioError:
        # Thông báo gốc của Muse có thể chép lại phản hồi / tên cookie → chỉ log tên lớp.
        log.warning("%s lỗi: %s", what, type(exc).__name__)
        return StudioError(502, "MUSE_ERROR", f"Muse lỗi khi {what}")

    async def drop_pending() -> None:
        nonlocal pending
        current, pending = pending, None
        if current is not None:
            try:
                await current.auth.close()
            except Exception:  # noqa: BLE001 — đóng phiên HTTP, lỗi không quan trọng
                pass

    async def current_pending() -> PendingLogin | None:
        if pending is not None and clock() >= pending.expires_at:
            await drop_pending()
        return pending

    def pending_view(p: PendingLogin | None) -> dict | None:
        return {"contactHint": p.contact_hint, "expiresAt": p.expires_iso} if p else None

    async def check_logged_in() -> bool:
        nonlocal status_cache
        if not settings.cookie_path.exists():
            status_cache = None
            return False
        if status_cache is not None and clock() - status_cache[1] < STATUS_CACHE_SECONDS:
            return status_cache[0]
        auth = muse.new_auth()
        try:
            await auth.load_cookies()
            check = await auth.auth_check()
            ok = check.get("ok") is True
            if not ok:
                # Như `MuseAuth.ensure_session`: phiên nạp lại từ file có lúc cần "save-account" mới qua auth/check.
                # Chỉ log mã HTTP, không log nội dung phản hồi.
                log.warning("kiểm phiên Muse không qua (HTTP %s) — thử save-account", check.get("status"))
                await auth.save_account()
                check = await auth.auth_check()
                ok = check.get("ok") is True
                if not ok:
                    log.warning("kiểm phiên Muse vẫn không qua sau save-account (HTTP %s)", check.get("status"))
            if ok:
                # Muse có thể xoay cookie: lưu lại bản mới nhất để phiên không hết hạn sớm.
                await auth.save_cookies()
        except muse.auth_error:
            ok = False
        except Exception as exc:  # noqa: BLE001
            raise muse_error(exc, "kiểm phiên") from None
        finally:
            await auth.close()
        status_cache = (ok, clock())
        return ok

    def prune_outputs() -> None:
        cutoff = time.time() - OUTPUT_RETENTION_SECONDS
        for child in settings.outputs_dir.iterdir():
            if child.is_dir() and child.stat().st_mtime < cutoff:
                shutil.rmtree(child, ignore_errors=True)

    async def require_token(x_studio_token: Annotated[str | None, Header()] = None) -> None:
        given = (x_studio_token or "").encode()
        if not hmac.compare_digest(given, settings.token.encode()):
            raise StudioError(403, "STUDIO_TOKEN_INVALID", "X-Studio-Token không hợp lệ")

    app = FastAPI(title="ottm-video-studio", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(StudioError)
    async def _studio_error(_request: Any, exc: StudioError) -> JSONResponse:
        return JSONResponse({"code": exc.code, "message": exc.message}, status_code=exc.status)

    @app.exception_handler(ConcatError)
    async def _concat_error(_request: Any, exc: ConcatError) -> JSONResponse:
        return JSONResponse({"code": exc.code, "message": exc.message}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_request: Any, exc: RequestValidationError) -> JSONResponse:
        # Không trả lại `input` mặc định của FastAPI (OTP, email, base64 ảnh) — chỉ vị trí trường lỗi.
        fields = [".".join(str(part) for part in err.get("loc", ())) for err in exc.errors()]
        return JSONResponse({"code": "VALIDATION_FAILED", "message": "dữ liệu không hợp lệ", "fields": fields}, status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_request: Any, exc: StarletteHTTPException) -> JSONResponse:
        code = "NOT_FOUND" if exc.status_code == 404 else "VALIDATION_FAILED" if exc.status_code < 500 else "MUSE_ERROR"
        return JSONResponse({"code": code, "message": "không tồn tại" if exc.status_code == 404 else "yêu cầu không hợp lệ"}, status_code=exc.status_code)

    @app.get("/health")
    async def health() -> dict:
        return {"ok": True, "version": __version__}

    router = APIRouter(dependencies=[Depends(require_token)])

    @router.get("/auth/status")
    async def auth_status() -> dict:
        logged_in = await check_logged_in()
        return {"loggedIn": logged_in, "pendingLogin": pending_view(await current_pending())}

    @router.post("/auth/start")
    async def auth_start(body: AuthStartBody) -> dict:
        nonlocal pending
        async with auth_lock:
            await drop_pending()
            auth = muse.new_auth()
            try:
                await auth.restart_login()
                await auth.send_otp(body.contact_point, body.region)
            except muse.auth_error as exc:
                await auth.close()
                log.warning("gửi OTP Muse lỗi: %s", type(exc).__name__)
                raise StudioError(400, "MUSE_LOGIN_FAILED", "Muse không gửi được mã") from None
            except Exception as exc:  # noqa: BLE001
                await auth.close()
                raise muse_error(exc, "gửi mã") from None
            expires = datetime.now(UTC) + timedelta(seconds=PENDING_LOGIN_TTL_SECONDS)
            pending = PendingLogin(
                auth=auth,
                contact_hint=mask_contact(body.contact_point),
                expires_at=clock() + PENDING_LOGIN_TTL_SECONDS,
                expires_iso=expires.isoformat().replace("+00:00", "Z"),
            )
            log.info("đã gửi OTP Muse")
            return {"loggedIn": False, "pendingLogin": pending_view(pending)}

    @router.post("/auth/confirm")
    async def auth_confirm(body: AuthConfirmBody) -> dict:
        nonlocal pending, status_cache
        async with auth_lock:
            current = await current_pending()
            if current is None:
                raise StudioError(409, "MUSE_LOGIN_EXPIRED", "chưa gửi mã hoặc mã đã hết hạn")
            auth = current.auth
            try:
                await auth.confirm_otp(body.otp)
                await auth.save_account()
                if (await auth.auth_check()).get("ok") is not True:
                    raise muse.auth_error("phiên không hợp lệ sau khi xác nhận")
                await auth.save_cookies()
            except muse.auth_error as exc:
                current.attempts += 1
                log.warning("xác nhận OTP Muse lỗi: %s (lần %d)", type(exc).__name__, current.attempts)
                if current.attempts >= CONFIRM_ATTEMPTS_MAX:
                    await drop_pending()
                raise StudioError(400, "MUSE_LOGIN_FAILED", "mã không đúng hoặc đã hết hạn") from None
            except Exception as exc:  # noqa: BLE001
                raise muse_error(exc, "xác nhận mã") from None
            await drop_pending()
            status_cache = (True, clock())
            log.info("đã đăng nhập Muse")
            return {"loggedIn": True, "pendingLogin": None}

    @router.post("/auth/logout")
    async def auth_logout() -> dict:
        nonlocal status_cache
        async with auth_lock:
            await drop_pending()
            settings.cookie_path.unlink(missing_ok=True)
            status_cache = None
            log.info("đã đăng xuất Muse")
            return {"loggedIn": False, "pendingLogin": None}

    @router.post("/generate")
    async def generate(body: GenerateBody) -> dict:
        nonlocal status_cache
        out_dir = settings.outputs_dir / body.job_ref
        existing = _video_files(out_dir)
        if existing:
            # Server gọi lại cùng job (vd mất kết nối lúc chờ) → không tạo (tốn lượt Muse) lần nữa.
            return {"sessionId": None, "files": existing, "downloadErrors": 0, "reused": True}
        images = [(_decode_image(image), image.mime) for image in body.images]
        if not settings.cookie_path.exists():
            raise StudioError(401, "MUSE_NOT_LOGGED_IN", "chưa đăng nhập Muse")
        if generate_lock.locked():
            raise StudioError(503, "STUDIO_BUSY", "đang tạo một video khác")
        async with generate_lock:
            prune_outputs()
            started = time.monotonic()
            with tempfile.TemporaryDirectory(dir=settings.tmp_dir) as tmp:
                paths: list[Path] = []
                for index, (data, mime) in enumerate(images, start=1):
                    path = Path(tmp) / f"reference-{index}{IMAGE_EXT[mime]}"
                    path.write_bytes(data)
                    paths.append(path)
                client = muse.new_client(muse.new_auth())
                try:
                    async with asyncio.timeout(body.timeout_sec + GENERATE_GRACE_SECONDS):
                        await client.connect()
                        result = await client.generate_video(
                            prompt=body.prompt,
                            images=paths,
                            output_dir=str(out_dir),
                            timeout=float(body.timeout_sec),
                            min_videos=body.min_videos,
                        )
                except muse.auth_error as exc:
                    shutil.rmtree(out_dir, ignore_errors=True)
                    failed = connect_step(exc)
                    if failed is not None:
                        log.warning("kết nối máy tạo video Muse lỗi ở bước %s (%s)", *failed)
                        raise StudioError(502, "MUSE_ERROR", f"Muse lỗi khi {failed[0]}") from None
                    log.warning("phiên Muse không hợp lệ khi tạo video")
                    status_cache = (False, clock())
                    raise StudioError(401, "MUSE_NOT_LOGGED_IN", "phiên Muse đã hết — đăng nhập lại") from None
                except TimeoutError:
                    shutil.rmtree(out_dir, ignore_errors=True)
                    log.warning("tạo video quá giờ sau %ds", int(time.monotonic() - started))
                    raise StudioError(504, "MUSE_TIMEOUT", "Muse chưa trả video kịp giờ") from None
                except Exception as exc:  # noqa: BLE001
                    shutil.rmtree(out_dir, ignore_errors=True)
                    log.warning(
                        "tạo video lỗi: %s (%s) sau %ds, %d ảnh, prompt %d ký tự",
                        type(exc).__name__,
                        rpc_detail(exc),
                        int(time.monotonic() - started),
                        len(paths),
                        len(body.prompt),
                    )
                    raise StudioError(502, "MUSE_ERROR", "Muse lỗi khi tạo video") from None
                finally:
                    try:
                        await client.close()
                    except Exception:  # noqa: BLE001
                        pass
            _normalize_outputs(out_dir)
            files = _video_files(out_dir)
            download_errors = len(getattr(result, "download_errors", []) or [])
            log.info(
                "tạo video xong: %d file, %d lỗi tải, %ds",
                len(files),
                download_errors,
                int(time.monotonic() - started),
            )
            session_id = getattr(result, "session_id", None)
            return {
                "sessionId": session_id if isinstance(session_id, str) else None,
                "files": files,
                "downloadErrors": download_errors,
                "reused": False,
            }

    @router.post("/concat")
    async def concat(body: ConcatBody) -> dict:
        out_dir = settings.outputs_dir / body.job_ref
        existing = _video_files(out_dir)
        if existing:
            # Gọi lại cùng job (server thử lại / mất kết nối lúc chờ) → trả file đã ghép.
            duration = (await probe(concat_tools.run, out_dir / existing[0]["name"])).duration
            return {"files": existing, "durationSec": round(duration, 2), "reused": True}
        for clip in body.clips:
            check_clip_url(clip.url, settings.fetch_hosts)
        if concat_lock.locked():
            raise StudioError(503, "STUDIO_BUSY", "đang ghép một video khác")
        async with concat_lock:
            prune_outputs()
            started = time.monotonic()
            with tempfile.TemporaryDirectory(dir=settings.tmp_dir) as tmp:
                try:
                    duration = await concat_clips(
                        concat_tools,
                        [clip.url for clip in body.clips],
                        width=body.width,
                        height=body.height,
                        work_dir=Path(tmp),
                        out_dir=out_dir,
                    )
                except ConcatError as exc:
                    shutil.rmtree(out_dir, ignore_errors=True)
                    log.warning("ghép video lỗi: %s (%d clip, %ds)", exc.code, len(body.clips), int(time.monotonic() - started))
                    raise
                except Exception as exc:  # noqa: BLE001
                    shutil.rmtree(out_dir, ignore_errors=True)
                    log.warning("ghép video lỗi không lường trước: %s", type(exc).__name__)
                    raise StudioError(502, "CONCAT_FAILED", "ghép video lỗi") from None
            log.info("ghép video xong: %d clip, %ds", len(body.clips), int(time.monotonic() - started))
            files = [f for f in _video_files(out_dir) if f["name"] == OUTPUT_NAME]
            return {"files": files, "durationSec": duration, "reused": False}

    @router.get("/files/{job_ref}/{name}")
    async def get_file(job_ref: str, name: str) -> FileResponse:
        if not JOB_REF.match(job_ref) or not VIDEO_NAME.match(name):
            raise StudioError(404, "NOT_FOUND", "không tồn tại")
        root = settings.outputs_dir.resolve()
        path = (settings.outputs_dir / job_ref / name).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise StudioError(404, "NOT_FOUND", "không tồn tại")
        return FileResponse(path, media_type=VIDEO_SUFFIXES[path.suffix.lower()])

    @router.delete("/files/{job_ref}")
    async def delete_files(job_ref: str) -> Response:
        if not JOB_REF.match(job_ref):
            raise StudioError(404, "NOT_FOUND", "không tồn tại")
        target = (settings.outputs_dir / job_ref).resolve()
        if target.parent == settings.outputs_dir.resolve():
            shutil.rmtree(target, ignore_errors=True)
        return Response(status_code=204)

    app.include_router(router)
    return app
