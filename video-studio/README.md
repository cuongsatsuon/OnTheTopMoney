# video-studio — sidecar Xưởng video (Story 10.1)

Dịch vụ Python nhỏ (FastAPI) bọc client Muse **không chính thức** `muse_ai`
([minhquan130599/MuseAI-API](https://github.com/minhquan130599/MuseAI-API)). Server OnTheTopMoney gọi nó qua HTTP nội bộ
để đăng nhập Muse (OTP) và tạo video; web không gọi trực tiếp.

- Repo client **không có license**: chỉ cài làm phụ thuộc git ghim commit (`pyproject.toml`, `requirements.lock`),
  không chép mã vào đây. Commit đang ghim là `1dff220` (nhánh `web-ui`) — commit `bf964f7` của `main` có số dòng dính
  vào mọi file nguồn nên không cài được; phần thư viện `muse_ai/` của hai commit giống hệt nhau.
- Rủi ro (giao thức dò ngược, tài khoản có thể bị khoá, Muse đổi là hỏng, bỏ qua attestation): `deploy/runbook.md` mục 11.

## API (chỉ dùng nội bộ)

Mọi route trừ `GET /health` đòi header `X-Studio-Token` = `VIDEO_STUDIO_TOKEN`. Lỗi trả `{code, message}`.

| Route | Việc |
|---|---|
| `GET /health` | sống / phiên bản |
| `GET /auth/status` | `{loggedIn, pendingLogin}` |
| `POST /auth/start {contactPoint, region}` | gửi OTP (một lượt chờ mã, hết hạn 10 phút) |
| `POST /auth/confirm {otp}` | xác nhận, lưu phiên (mã hoá Fernet, file 0600) |
| `POST /auth/logout` | xoá phiên |
| `POST /generate {jobRef, prompt, images, minVideos, timeoutSec}` | tạo video (một lượt một lúc) vào `outputs/<jobRef>/` |
| `POST /concat {jobRef, clips: [{url}], width, height}` | Story 10.6: tải 2–12 clip (https, host trong `VIDEO_STUDIO_FETCH_HOSTS`), chuẩn hoá + nối bằng ffmpeg → `outputs/<jobRef>/video-1.mp4`, trả `{files, durationSec}` |
| `GET /files/<jobRef>/<video-N.ext>` | tải video |
| `DELETE /files/<jobRef>` | xoá thư mục video của job |

Biến môi trường: `VIDEO_STUDIO_TOKEN` (≥ 32 ký tự), `VIDEO_STUDIO_STATE_KEY` (khoá Fernet), `VIDEO_STUDIO_STATE_DIR`
(mặc định `/data`), `VIDEO_STUDIO_FETCH_HOSTS` (Story 10.6, mặc định `res.cloudinary.com`). Ghép video cần `ffmpeg` +
`ffprobe` trong PATH (image đã cài; máy dev: `brew install ffmpeg` — test ffmpeg thật tự bỏ qua khi thiếu). Không log OTP,
email, cookie, token, prompt, URL clip.

## Chạy ở máy dev

Cần Python 3.12 (dùng [uv](https://docs.astral.sh/uv/) cho nhanh) và `git`.

```bash
cd video-studio
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r requirements.lock -e '.[dev]'
.venv/bin/python -m pytest -q          # test (Muse giả, không gọi mạng)
```

Sau đó `npm run dev` ở gốc repo tự chạy sidecar ở `127.0.0.1:8765` (token + khoá dev sinh một lần vào
`.data/dev-video-studio.json`, phiên Muse dev ở `.data/video-studio/`) và đặt `VIDEO_STUDIO_URL` / `VIDEO_STUDIO_TOKEN`
cho api + worker. Muốn tự chạy riêng thì đặt hai biến đó trong `server/.env` (gitignored) — khi đó `npm run dev` không
chạy sidecar nữa:

```bash
export VIDEO_STUDIO_TOKEN=$(openssl rand -hex 32)
export VIDEO_STUDIO_STATE_KEY=$(python3 -c "import base64,os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())")
VIDEO_STUDIO_STATE_DIR=../.data/video-studio .venv/bin/uvicorn video_studio.main:app --host 127.0.0.1 --port 8765
# server/.env:  VIDEO_STUDIO_URL=http://127.0.0.1:8765   VIDEO_STUDIO_TOKEN=<cùng token>
```

Rồi mở web → **Xưởng video** → đăng nhập Muse bằng email + mã OTP.

## Cập nhật client Muse

1. Đổi commit trong `pyproject.toml` (full SHA).
2. `uv pip compile pyproject.toml -o requirements.lock --python-version 3.12 --no-header` (giữ dòng chú thích đầu file).
3. `uv pip install --python .venv/bin/python -r requirements.lock -e '.[dev]' && .venv/bin/python -m pytest -q`.
4. Production: `docker compose up -d --build video-studio` (trong `deploy/`).
