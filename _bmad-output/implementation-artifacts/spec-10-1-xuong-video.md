---
title: 'Story 10.1 — Xưởng video (Muse): đăng nhập OTP, AI viết prompt, tạo video, thư viện'
type: 'feature'
created: '2026-12-20'
status: 'done'
route: 'dispatch'
review_loop_iteration: 1
baseline_commit: '773c1b7dc586b3423777aeb28ec75a72b35424d6'
context:
  - '{project-root}/_bmad-output/planning-artifacts/architecture/architecture-OnTheTopMoney-2026-10-20/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="Yêu cầu bổ sung của chủ dự án (ngoài PRD): tận dụng client Muse không chính thức github.com/minhquan130599/MuseAI-API làm 'xưởng video' riêng, tách khỏi luồng đăng bài. Quyết định của chủ dự án: service Python riêng; đăng nhập Muse (OTP) trong web app; MVP = video từ mô tả + ảnh, AI viết prompt, thư viện video. Chủ dự án cho phép tự duyệt spec">

## Intent

**Problem:** Chủ shop cần video ngắn (Reels / TikTok) cho sản phẩm nhưng app chỉ tạo chữ và ảnh. Muse (Meta AI) tạo video tốt nhưng không có API chính thức; có client Python không chính thức (`muse_ai`, giao thức dò ngược, không license).

**Approach:** Sidecar Python `video-studio/` (FastAPI) cài `muse_ai` làm phụ thuộc git ghim commit (không chép mã), chạy trong compose (profile `studio`), chỉ server gọi qua HTTP nội bộ có token. Server có module mới `studio` (bảng `video_jobs`, route `/api/v1/studio/*`, job `studio.generate`) lưu video lên Cloudinary; web có màn riêng "Xưởng video": thẻ Tài khoản Muse (email → Gửi mã → OTP → Xác nhận), form tạo video (ý tưởng → "AI viết prompt" → prompt tiếng Anh sửa được, khung hình, thời lượng, ≤ 3 ảnh tham khảo), thư viện video.

## Boundaries & Constraints

**Always:**
- **Tách biệt:** không đụng bài đăng / chiến dịch / Lịch; `studio` không được module nào gọi (chỉ entrypoint); không FK tới `posts` / `pages`.
- **Sidecar** (`video-studio/`, Python 3.12, FastAPI + uvicorn): mọi route trừ `GET /health` đòi `X-Studio-Token` = `VIDEO_STUDIO_TOKEN` (so hằng thời gian, sai → 403 `STUDIO_TOKEN_INVALID`). State `/data` (`VIDEO_STUDIO_STATE_DIR`). Cookie Muse mã hoá Fernet (`VIDEO_STUDIO_STATE_KEY`), file 0600 ghi nguyên tử (`EncryptedMuseAuth` kế thừa `MuseAuth`, ghi đè `save_cookies` / `load_cookies`). Không log OTP, email, cookie, token, prompt, thông báo lỗi gốc của Muse (chỉ tên lớp lỗi). Không publish cổng; docs / openapi tắt.
  - `GET /auth/status` → `{loggedIn, pendingLogin: {contactHint (email che), expiresAt} | null}` (kết quả kiểm phiên nhớ 60 giây).
  - `POST /auth/start {contactPoint, region='VN'}` → `restart_login` + `send_otp`; giữ MỘT lượt chờ mã trong bộ nhớ, hết hạn 10 phút.
  - `POST /auth/confirm {otp}` → `confirm_otp`, `save_account`, `auth_check`, `save_cookies`; sai → 400 `MUSE_LOGIN_FAILED` (giữ lượt, sai 5 lần → huỷ lượt); chưa gửi / hết hạn → 409 `MUSE_LOGIN_EXPIRED`.
  - `POST /auth/logout` → xoá phiên.
  - `POST /generate {jobRef, prompt ≤ 4000, images ≤ 4 (base64, jpeg/png/webp ≤ 10MB), minVideos 1–4, timeoutSec 60–900}` → `MuseClient.generate_video` vào `/data/outputs/<jobRef>/`, đổi tên `video-<n>.<ext>`, trả `{sessionId, files:[{name, bytes}], downloadErrors (số), reused}`; một lượt một lúc (`asyncio.Lock`); `jobRef` đã có file → trả file cũ (`reused`, không tạo lần nữa).
  - `GET /files/<jobRef>/<video-N.ext>`, `DELETE /files/<jobRef>`: tên kiểm regex + `resolve()` nằm trong `outputs/` (chống path traversal → 404).
  - Lỗi: chưa đăng nhập / `MuseAuthError` → 401 `MUSE_NOT_LOGGED_IN`; `TimeoutError` → 504 `MUSE_TIMEOUT`; khác → 502 `MUSE_ERROR` (câu ngắn); body sai → 422 `VALIDATION_FAILED` (không chép lại input). Thư mục output > 3 ngày tự dọn.
- **Phụ thuộc Muse:** `muse-ai-private-client @ git+https://github.com/minhquan130599/MuseAI-API@<full SHA>` trong `pyproject.toml` + `requirements.lock` (uv compile). Không chép mã của repo (không license).
- **Server — adapter** `adapters/video-studio` (fetch, `{ok:false, kind}` đã phân loại, không log): chỉ `modules/studio`, `app/`, `worker/` import (luật depcruise `ad25-video-studio-adapter-callers`). Config `VIDEO_STUDIO_URL` (http/https) + `VIDEO_STUDIO_TOKEN` (≥ 32) đi cặp; trống → "chưa cấu hình".
- **Server — module `studio`** (mũi tên `studio → content, profiles, ai`, sửa ARCHITECTURE-SPINE trước — AD-25):
  - Bảng `video_jobs`: `id` uuidv7, `idea?`, `prompt`, `aspect` (9:16|1:1|16:9), `duration_sec` (5|10|15), `reference_asset_ids` jsonb, `status` (queued|running|done|failed), `error_code` (có ⇔ failed), `videos` jsonb `{publicId, url, bytes, format}[]`, `created_at`, `started_at`, `finished_at`. Migration `drizzle-kit generate` (kèm `ai_usage_feature_check` thêm `studio_prompt`).
  - Route (owner-auth): `GET /studio/status` (không ném: `configured`, `reachable`, `loggedIn`, `pendingLogin`), `POST /studio/muse/login {email}`, `/muse/confirm {otp}`, `/muse/logout`, `POST /studio/prompt` (AI, cần `events`), `GET /studio/jobs` (50 mới nhất), `POST /studio/jobs` → 202, `DELETE /studio/jobs/:id` → 204.
  - Tạo video: chặn trước khi ghi — sidecar chưa cấu hình (503 `STUDIO_NOT_CONFIGURED`), Cloudinary chưa cấu hình, ảnh tham khảo không còn (400 path `referenceAssetIds`), sidecar không trả lời (503 `STUDIO_UNAVAILABLE`), chưa đăng nhập Muse (409 `MUSE_NOT_LOGGED_IN`), ≥ 3 video đang chờ / đang tạo (409 `STUDIO_BUSY`, khoá advisory). Ghi dòng + enqueue `studio.generate` cùng transaction.
  - Job `studio.generate` (standard, retry 0, concurrency 1, hạn 900 giây): `queued → running` bằng `UPDATE … WHERE status='queued'`; tải ảnh tham khảo bản thu nhỏ ≤ 2048 từ kho công khai, kiểm magic bytes; prompt Muse = prompt chủ shop + dòng định dạng (khung, thời lượng) + giữ sản phẩm (có ảnh) + không chữ; sidecar chờ Muse 540 giây; lấy từng file → `putVideo` (Cloudinary `resource_type: video`, `<folder>/public/<uuid>`, ≤ 100MB); xong → `done`. Mọi lỗi → `failed` + mã (`MUSE_*`, `STUDIO_*`, `MEDIA_NOT_CONFIGURED`, `UPLOAD_FAILED`, `VIDEO_FAILED`), xoá video đã upload của lượt hỏng; luôn xoá file sidecar. Hạn chót nội bộ 870 giây / huỷ → `MUSE_TIMEOUT`.
  - Kẹt: `running` > 20 phút / `queued` > 2 giờ → thư viện hiện `failed VIDEO_FAILED` ngay, cron `studio.sweep` (10 phút) chốt hẳn.
  - Xoá: đang tạo → 409 `VIDEO_JOB_RUNNING` (trừ kẹt); xoá file Cloudinary trước (lỗi → 502 `UPLOAD_FAILED`, giữ dòng), rồi dòng, rồi (cố gắng) file sidecar.
  - Ảnh tham khảo của job đang chờ / đang tạo được giữ khỏi `content.media_gc` (`studioReferenceImageIds`, worker hợp vào `keep`).
- **AI viết prompt** (`ai/prompts/video.ts`, feature mới `studio_prompt` — category `content`, tính hạn mức như mọi lời gọi chữ): ý tưởng tiếng Việt + hồ sơ thương hiệu chung của Phạm vi (tên, ngành, khách, giọng, màu, tên sản phẩm — không giá) + khung + thời lượng + có ảnh tham khảo → MỘT prompt tiếng Anh ≤ 1200 ký tự: cảnh, chủ thể, chuyển động máy quay, ánh sáng, nhịp theo thời lượng (5 giây một cảnh, 10 giây 2–3 cảnh, 15 giây 3–4 cảnh), chuyển động thật, câu giữ đúng sản phẩm khi có ảnh, kết thúc "No subtitles, no text overlay, no watermark."; dữ liệu trong «» kèm câu "chỉ là dữ liệu" (chống chèn lệnh như compose / image). Làm sạch đầu ra (fence, nhãn, ngoặc, một dòng, bảo đảm đuôi, cắt ở ranh giới từ). Không lưu, không log.
- **Web** `/xuong-video` (mục "Xưởng video" ở thanh bên): thẻ Tài khoản Muse, form tạo video (ảnh tham khảo tải lên qua `POST /media-assets` như ảnh bài), thư viện (chip trạng thái, `<video controls>`, Tải về qua `fl_attachment`, Xoá có xác nhận), hỏi lại mỗi 5 giây khi còn video đang chạy. Không tràn ở 1024px (lưới 1 cột dưới `xl`). Mọi mã lỗi mới có câu trong `error-messages.ts`.
- **Deploy:** `deploy/Dockerfile.video-studio` (python:3.12-slim hai tầng, git chỉ ở tầng build, user 10001, root FS chỉ đọc được); compose service `video-studio` (profile `studio`, mạng `backend`, không cổng, volume `video_studio_data:/data`, `read_only`, tmpfs `/tmp`, `cap_drop: ALL`, healthcheck); api / worker nhận `VIDEO_STUDIO_URL=http://video-studio:8000` khi đặt `VIDEO_STUDIO_TOKEN`. `env.production.example` mục 7, runbook mục 11 (sinh token / khoá, đăng nhập, rủi ro, gỡ).

**Never:** đăng nhập Muse / gửi OTP / gọi Muse thật trong test hay khi làm; chép mã của MuseAI-API; publish cổng sidecar; log OTP / email / cookie / token / prompt; retry tự động job tạo video; nối video vào bài đăng / chiến dịch (v1); module khác gọi `studio`; sửa thư mục clone `/Volumes/RCAdvisor/MuseAI-API`.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Chưa cấu hình | thiếu `VIDEO_STUDIO_URL/TOKEN` | `status` → `configured=false`; thẻ Muse hướng dẫn đặt biến | login / tạo video → 503 `STUDIO_NOT_CONFIGURED` |
| Sidecar mất / sai token | mạng lỗi / 403 | `status` → `reachable=false` (200), log `kind` | login → 503 `STUDIO_UNAVAILABLE` |
| Đăng nhập | email → Gửi mã → OTP | `pendingLogin.contactHint` che email; Xác nhận → `loggedIn=true`, cookie mã hoá 0600 | mã sai 400 `MUSE_LOGIN_FAILED` (5 lần → huỷ lượt); chưa gửi / hết 10 phút → 409 `MUSE_LOGIN_EXPIRED`; 422 không chép OTP |
| AI viết prompt | ý tưởng + khung + thời lượng (+ ảnh, + Phạm vi) | prompt tiếng Anh sạch, đuôi không chữ; 1 `ai_usage` `studio_prompt` | rỗng → 502 `AI_PROVIDER_ERROR`; khoá / hạn mức như gateway; Dừng → huỷ request |
| Tạo video | prompt ≥ 10 ký tự, ≤ 3 ảnh | 202 `queued`, job pg-boss retry 0 cùng transaction | chưa đăng nhập 409; ảnh không còn 400 `referenceAssetIds`; trùng / > 3 ảnh 400; ≥ 3 đang chạy 409 `STUDIO_BUSY` |
| Job thành công | sidecar trả N file | N video Cloudinary `video/upload/…/public/…`, `done`, file sidecar xoá | giao trùng → `skipped` |
| Job lỗi | Muse quá giờ / lỗi / hết phiên / không file / sidecar mất | `failed` `MUSE_TIMEOUT` / `MUSE_ERROR` / `MUSE_NOT_LOGGED_IN` / `VIDEO_FAILED` / `STUDIO_UNAVAILABLE` | không retry; không video mồ côi |
| Upload lỗi giữa chừng | video thứ 2 lỗi | `failed UPLOAD_FAILED`, video 1 đã upload bị xoá | |
| Ảnh tham khảo bị xoá sau khi tạo | job chạy | `failed VIDEO_FAILED`, không gọi sidecar tạo | |
| Kẹt | `running` > 20 phút / `queued` > 2 giờ | thư viện hiện `failed VIDEO_FAILED`; cron chốt; xoá được | |
| Xoá | `done` | 204, xoá file Cloudinary + dòng | đang tạo 409 `VIDEO_JOB_RUNNING`; Cloudinary lỗi 502 `UPLOAD_FAILED` giữ dòng; không có 404 |
| Path traversal | `/files/..%2F…`, tên lạ | 404, không đọc / xoá ngoài `outputs/` | |
| media_gc | ảnh tham khảo > 7 ngày, job đang chờ | ảnh giữ lại; job xong → không giữ | |

</frozen-after-approval>

## Code Map

- `video-studio/` (MỚI) -- `pyproject.toml` (ghim commit), `requirements.lock`, `video_studio/{settings,secure_auth,app,main}.py`, `tests/{conftest,test_app,test_secure_auth}.py`, `README.md`, `.gitignore`, `.dockerignore`.
- `deploy/Dockerfile.video-studio` (MỚI), `deploy/docker-compose.yml`, `deploy/env.production.example`, `deploy/runbook.md` (mục 11).
- `packages/shared/src/studio.ts` (MỚI) + `index.ts`; `errors.ts` (10 mã); `enums.ts` + `ai.ts` (`studio_prompt`).
- `server/src/platform/config/index.ts` -- `VIDEO_STUDIO_URL`, `VIDEO_STUDIO_TOKEN`.
- `server/src/adapters/video-studio/{index,fake}.ts` (MỚI); `adapters/media/{index,fake}.ts` -- `putVideo` / `deleteVideo`, fake nhận `video`.
- `server/src/modules/studio/{schema,service,jobs,index}.ts` (MỚI); `server/drizzle/0047_complex_cassandra_nova.sql`.
- `server/src/modules/ai/prompts/video.ts` (MỚI) + export.
- `server/src/app/{studio,app,deps,main}.ts`; `server/src/worker/main.ts`; `server/src/platform/jobs/queues.ts`.
- `server/dependency-rules.cjs`, `server/.dependency-cruiser.cjs`, ARCHITECTURE-SPINE (mũi tên + AD-25 + bảng queue).
- `server/scripts/dev.ts` -- chạy sidecar khi có `video-studio/.venv`.
- `web/src/lib/studio.ts` (MỚI) + test, `web/src/screens/VideoStudio.tsx` (MỚI), `App.tsx`, `components/AppShell.tsx`, `lib/error-messages.ts`.
- Test server: `test/studio.test.ts`, `test/studio-units.test.ts` (MỚI), `test/config.test.ts`, `test/depcruise.test.ts` (+ fixture AD-25), `test/notifications.test.ts` (handler rỗng cho 2 queue mới).

## Tasks & Acceptance

**Execution:**
- [x] Sidecar + test pytest (Muse giả).
- [x] Hợp đồng shared, mã lỗi, feature AI.
- [x] Config, adapter sidecar (+ fake), media video.
- [x] Module `studio`, migration, route, job + cron, media_gc keep, depcruise / spine.
- [x] Prompt video + test.
- [x] Web màn Xưởng video + test helper.
- [x] Deploy (Dockerfile, compose, env, runbook) + dev.ts.
- [x] `deferred-work.md` -- thử thật với Muse; các mục để sau.

**Acceptance Criteria:**
- Given sidecar đã bật và chủ shop đăng nhập Muse bằng OTP trên web, when tạo video từ prompt (AI viết hoặc tự viết) + ảnh sản phẩm, then video hiện ở Thư viện, phát / tải về được, xoá được.
- Given `npm run check` ở gốc repo và `pytest` trong `video-studio/`, then đều xanh.

## Implementation Notes

- **Commit Muse:** chủ dự án nêu `bf964f7` (đầu `main`), nhưng ở commit đó mọi file nguồn và `pyproject.toml` có tiền tố số dòng (` 1 | …`) nên pip không cài được (TOML lỗi). Ghim `1dff220f7b71d83e950cc27dca710ca09ab48462` (nhánh `web-ui`, con trực tiếp của `bf964f7`): đã so từng file `muse_ai/*.py` (bỏ tiền tố số dòng của `bf964f7`) — giống hệt; chỉ `pyproject.toml` khác (thêm fastapi / uvicorn / python-multipart cho web UI của họ). Rủi ro: commit nằm trên nhánh phụ, có thể mất nếu nhánh bị xoá / force-push → build image lỗi (pip không lấy được commit); khi đó trỏ sang commit tương đương hoặc fork riêng.
- **Mã HTTP:** sidecar sai token = 403 (khác 401 "chưa đăng nhập Muse"); phía app, "chưa đăng nhập Muse" = 409 (401 làm web đăng xuất chủ shop).
- **Kiểm phiên** ở `GET /auth/status` gọi `auth_check` thật của Muse → nhớ 60 giây để màn mở lại không gọi Muse liên tục; tạo video kiểm `status` (dùng cache) trước khi ghi.
- **Thời gian:** Muse chờ 540 giây (sidecar `timeoutSec`) + 90 giây grace của sidecar; adapter HTTP chờ `timeoutSec + 150` giây; hạn chót job 870 giây < hạn queue 900 giây < ngưỡng kẹt 20 phút.
- **Video không bị lượt dọn mồ côi (Story 9.3) quét:** Admin API chỉ liệt kê `image` / `raw`. Xoá dữ liệu theo yêu cầu (Story 9.2) không đụng `video_jobs` (nội dung của chủ shop, không phải dữ liệu người dùng Meta).
- **Kiểm:** `npm run check` thoát 0 — depcruise sạch (262 module), server 86 tệp / 1700 test, web 26 tệp / 372 test; sidecar `pytest` 62 passed; image Docker build được, chạy read-only: `/health` 200, thiếu token 403, user 10001 (không gọi Muse).
- **dev.ts:** có `video-studio/.venv/bin/uvicorn` và chưa đặt `VIDEO_STUDIO_URL` → sinh token + khoá Fernet dev một lần vào `.data/dev-video-studio.json` (0600), chạy sidecar `127.0.0.1:8765` (lỗi sidecar không kéo dev xuống).

## Rủi ro

- **Giao thức không chính thức, dò ngược:** Muse đổi API / Hatch / WebSocket là Xưởng video hỏng (job `MUSE_ERROR`) tới khi client được cập nhật. Phần còn lại của app không phụ thuộc.
- **Tài khoản Muse cá nhân:** tự động hoá có thể vi phạm điều khoản của Meta, tài khoản có thể bị giới hạn / khoá. Runbook khuyên dùng tài khoản riêng.
- **Không license:** repo client không có license → chỉ cài lúc build (phụ thuộc git), không chép / sửa mã; có thể biến mất bất cứ lúc nào (ghim SHA, nhánh phụ).
- **Bỏ qua attestation:** client không kiểm chứng thực "confidential VM" của Muse — vẫn TLS nhưng không xác minh máy chủ đầu kia đúng là máy được chứng thực.
- **Phiên Muse trong volume:** ai có volume + `VIDEO_STUDIO_STATE_KEY` dùng được tài khoản Muse; khoá chỉ ở `deploy/.env`.
- **Chi phí / hạn mức Muse không hiển thị:** app không biết hạn mức tài khoản Muse; job không retry để không tốn lượt.

## Spec Change Log

### Lượt 1 (review gọn)

| Phát hiện | Mức | Xử lý |
|-----------|-----|-------|
| Sidecar xếp hàng `/generate` sau khoá khi còn lượt tạo mồ côi (worker khởi động lại giữa lượt): thời gian chờ khoá ăn vào hạn HTTP của server → server bỏ cuộc (`STUDIO_UNAVAILABLE`) trong khi Muse vẫn tạo, tốn lượt, video mồ côi | trung bình | **Sửa** — `video_studio/app.py`: khoá đang giữ → 503 `STUDIO_BUSY` ngay (server: `UNREACHABLE` → job `failed STUDIO_UNAVAILABLE`, không gọi Muse); test `test_dang_tao_video_khac_thi_tu_choi_ngay` |
| Hạn HTTP xác nhận OTP (90 giây) bằng đúng tổng 3 lời gọi Muse nối tiếp của sidecar (mỗi lời ≤ 30 giây) → server báo lỗi trong khi sidecar đã đăng nhập xong | trung bình | **Sửa** — `adapters/video-studio/index.ts` `LOGIN_TIMEOUT_MS` 120 giây |
| Web: lỗi gửi mã / xác nhận / đăng xuất không làm mới trạng thái — sai mã 5 lần (sidecar huỷ lượt) hoặc server hết giờ khi sidecar đăng nhập xong → thẻ Muse kẹt ở ô nhập mã, nút Tạo video tắt | trung bình | **Sửa** — `web/src/lib/studio.ts` `useStatusMutation` `onError` hỏi lại `/studio/status` |
| Chú thích hạn queue `studio.generate` ghi "chờ Muse 600" (thực tế 540 + 90 của sidecar) | thấp | **Sửa** (chú thích) — `platform/jobs/queues.ts` |
| Video Cloudinary mồ côi khi worker chết sau upload, trước `done` (lượt dọn mồ côi không quét video) | thấp | Để sau (`deferred-work.md`) |
| `putVideo` không nhận `signal` → upload có thể vượt hạn chót 870 giây / hạn queue 900 giây | thấp | Để sau |
| Cookie Muse xoay vòng không được lưu lại sau `auth_check` / tạo video | thấp (cần thử thật) | Để sau |
| `/auth/status` đọc lượt chờ mã không khoá; file sidecar ghi sau `DELETE`; token `strip()` lệch / token ngắn làm api không khởi động | thấp | Để sau (gộp một mục) |
| Token sidecar (so hằng thời gian, mọi route trừ `/health`), cookie Fernet 0600 ghi nguyên tử, không log / trả OTP / email / cookie / lỗi gốc Muse (422 bỏ `input`, 5xx chỉ tên lớp), path traversal (regex + `resolve()`), compose (không cổng, user 10001, `read_only`, `cap_drop`), env trống, route owner-auth + rate-limit ghi 60/phút + body ≤ 1 MB (ảnh đi bằng id, không base64), luồng job (retry 0, claim `queued→running`, sweep, dọn file sidecar ở `finally`, xoá job đang chạy 409), `media_gc` giữ ảnh tham khảo, polling tắt khi hết video đang chạy, câu lỗi mã mới, lưới 1 cột dưới `xl` | — | Đã kiểm, không có lỗi |

Kiểm sau sửa: `npm run check` thoát 0 (depcruise sạch 262 module; server 86 tệp / 1700 test; web 26 tệp / 372 test); sidecar `pytest` 63 passed.

## Design Notes

- **Sidecar thay vì port sang TS:** client là Python (curl_cffi giả lập trình duyệt, Noise / WebSocket riêng) — giữ nguyên, cô lập trong container riêng; đổi client = build lại một image.
- **Job thay vì chờ trong request:** Muse mất vài phút; job pg-boss + polling 5 giây ở thư viện (không cần sự kiện realtime cho v1).
- **Một video một lúc:** sidecar khoá generate, queue concurrency 1, trần 3 video chờ — tránh xếp hàng dài tốn lượt.
- **Prompt lưu nguyên văn chủ shop gửi**; dòng định dạng / giữ sản phẩm / không chữ ghép lúc chạy job (`buildMuseVideoPrompt`) nên sửa mẫu không cần migration.

## Verification

**Commands:**
- `cd video-studio && .venv/bin/python -m pytest -q` -- expected: xanh (Muse giả).
- `npm run db:generate -w server` -- expected: đúng một migration (`video_jobs` + `ai_usage_feature_check`).
- `npm run check` -- expected: thoát 0.

**Manual checks (if no CLI):**
- Với tài khoản Muse thật (chủ shop tự làm): bật sidecar (README / runbook mục 11) → `/xuong-video` → đăng nhập OTP → AI viết prompt → Tạo video có / không ảnh sản phẩm → video ở Thư viện, phát, tải về, xoá.
