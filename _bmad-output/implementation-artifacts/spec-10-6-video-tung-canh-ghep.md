---
title: 'Story 10.6 — Video từng cảnh + ghép: mỗi cảnh một clip Muse (prompt + ảnh riêng của cảnh), chọn bản đạt, tạo lại cảnh hỏng, ghép bằng ffmpeg trong sidecar; video tới 60 giây'
type: 'feature'
created: '2026-12-21'
status: 'done'
route: 'dispatch'
baseline_commit: '6445052'
context:
  - '{project-root}/_bmad-output/planning-artifacts/plan-xuong-video-quy-trinh-moi-2026-12-21.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-10-5-storyboard.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-10-4-thu-vien-nhan-vat-san-pham.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-10-3-du-an-video-cot-truyen-kich-ban.md'
  - '{project-root}/_bmad-output/planning-artifacts/architecture/architecture-OnTheTopMoney-2026-10-20/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="Cường duyệt kế hoạch 6 bước (bước 5: video từng cảnh rồi ghép); 10.5 xong và đã push; Cường yêu cầu viết spec 10.6 và hỏi video 5 phút — đã chọn: 10.6 cho tới 60 giây, giới hạn là hằng số, video dài (tới 5 phút) làm story riêng sau khi có kết quả thử T4/T5. Chủ dự án cho phép tự duyệt spec.">

## Intent

**Problem:**
- Muse chỉ tạo được một clip 4–30 giây mỗi lần. Tạo cả video một lần thì khẩu hình hay lệch sau khoảng 8 giây.
- Một chỗ hỏng buộc tạo lại cả video, và video không thể dài hơn 30 giây.
- Bước 4 đã có khung đầu cho từng cảnh nhưng chưa có gì dùng khung đó cho từng clip.

**Approach:**
- **Bước 5 Video có hai cách:**
  - **Từng cảnh rồi ghép** (mặc định, và là cách duy nhất cho video > 30 giây);
  - **Tạo nhanh 1 lần** (như cũ, chỉ cho video ≤ 30 giây).
- **Mỗi cảnh một clip Muse:**
  - Prompt chỉ cho cảnh đó: phần dịch tiếng Anh của cảnh, lời tiếng Việt nguyên văn, đúng một người nói, "khoảng N giây".
  - Ảnh riêng của cảnh: khung storyboard của cảnh, sản phẩm thật, chân dung người nói.
  - Các clip chạy lần lượt qua hàng chờ sẵn có.
  - Người dùng xem từng clip, chọn bản đạt, tick "Đạt", tạo lại riêng cảnh hỏng, hoặc sửa prompt cảnh đó.
- **Ghép video:** sidecar có thêm ffmpeg để nối các clip đã chọn thành một video (cùng khung hình, giữ tiếng của clip). Video ghép lưu lên Cloudinary và hiện trong Thư viện video như video thường.
- **Thời lượng:** thêm 45 và 60 giây; tối đa 12 cảnh.

## Boundaries & Constraints

**Always:**

- **Shared — thời lượng và số cảnh:**
  - **Thời lượng:**
    - `VIDEO_DURATIONS` thêm `45`, `60`.
    - `VIDEO_SCENES_MAX = 12` (`maxScenesFor` giữ công thức).
    - `VIDEO_SCENE_COUNT_HINT` thêm `45 → [6, 8]`, `60 → [8, 10]`.
    - `VIDEO_ONE_SHOT_MAX_SEC = 30`: Tạo nhanh 1 lần chỉ cho `durationSec ≤ 30`.
  - **Chỗ phải nâng theo `VIDEO_SCENES_MAX`:**
    - mọi chỗ dựa vào 8 cảnh: token đầu ra của AI kịch bản / ghép prompt, `GenerateFramesRequest.scenes` (1–`VIDEO_SCENES_MAX`), schema kịch bản;
    - test cũ kiểm "8 cảnh" sửa theo hằng.
    - Dữ liệu cũ vẫn đọc được.
  - **Job:**
    - `VIDEO_SCENE_JOBS_ACTIVE_MAX = 12`: clip cảnh đang chờ / đang tạo trên toàn hệ thống. `VIDEO_ACTIVE_JOBS_MAX = 3` cũ chỉ áp cho job `full` / `montage`.
    - `VIDEO_SCENE_TAKES = 3`: giữ 3 lượt tạo gần nhất mỗi cảnh.
  - **`VideoJobDto`** thêm:
    - `kind: 'full' | 'scene' | 'montage'`; job cũ là `full`;
    - `sceneIndex: number | null`;
    - `durationSec` của video ghép lấy từ ffprobe khi có;
    - mỗi video thêm `durationSec?: number` (từ Cloudinary / ffprobe).
  - **`GET /studio/jobs` (Thư viện video):** không trả job `scene`.
  - **`VideoProjectDto`** thêm `clips: { scenes: VideoSceneClipDto[], montages: VideoJobDto[] (mới nhất trước, ≤ 5) }`.
  - **`VideoSceneClipDto`:**
    - `index`
    - `prompt` (prompt sẽ gửi cho cảnh này; = bản sửa tay nếu có)
    - `promptManual: boolean`
    - `images: VideoMuseImage[]` (ảnh sẽ gửi, kèm nhãn)
    - `takes: VideoJobDto[]` (≤ 3, mới nhất trước)
    - `pick: {jobId, video: int} | null`
    - `checked: boolean`
    - `stale: boolean` (bản đã chọn được tạo bằng prompt / ảnh khác bản hiện tại)
    - `ready: boolean` (có `pick` trỏ tới job `done` còn video đó)
  - **Request:**
    - `CreateSceneClipsRequest {revision, scenes: int[] (1–12)}`
    - `SceneClipPromptRequest {revision, prompt: string (≤ VIDEO_PROMPT_MAX) | null}` (`null` = bỏ sửa tay)
    - `PickSceneClipRequest {revision, jobId, video}`
    - `CheckSceneClipRequest {revision, checked}`
    - `CreateMontageRequest {revision}`
  - **Hàm thuần `pickSceneImages(scene, ctx)`:** trả ≤ 4 ảnh `ready`, bỏ trùng, ảnh thiếu thì lấy ảnh kế, theo thứ tự:
    1. khung storyboard của cảnh (chỉ khi storyboard đã duyệt; nhãn "Khung đầu cảnh «n»", vai trò `frame`)
    2. sản phẩm `front`
    3. chân dung người nói
    4. chân dung vai khác trong `onScreen`
    5. sản phẩm `label`

- **AI — prompt từng cảnh:**
  - `POST …/prompt` (AI ghép) lưu thêm phần model trả (`{look, characters[], scenes[]}`, đã kiểm) vào cột mới `video_projects.prompt_parts jsonb null`. Prompt chung vẫn ghép như cũ.
  - **Hàm thuần mới `assembleScenePrompt(parts, index, ctx)`**, mẫu cố định, tiếng Anh:
    - `look`, rồi dòng ảnh theo `pickSceneImages` (ảnh `frame`: "Image 1 is the first frame of this shot — start exactly from it").
    - Mô tả các vai **có trong cảnh**, rồi câu cảnh tiếng Anh.
    - Lời tiếng Việt **nguyên văn** kèm tên người nói, và "Only «name» speaks", hoặc `VIDEO_NO_SPEECH` / giọng đọc.
    - "One continuous shot, about «endSec − startSec» seconds."
    - Các dòng giọng / nhạc / không chữ như `buildMuseVideoPrompt`.
    - Không bao giờ cắt lời.
  - Prompt chung sửa tay **không** đổi prompt từng cảnh. Sửa từng cảnh qua `SceneClipPromptRequest`.
  - "Ghép lại" bằng AI xoá mọi bản sửa tay từng cảnh. "Giữ nguyên" giữ các bản sửa tay đó.

- **Server — dữ liệu:**
  - `video_projects.clips jsonb not null default '{"scenes":[]}'`. Mỗi `scenes[i]` là `{prompt: string|null, jobIds: uuid[] (≤3, mới nhất trước), pick: {jobId, video}|null, checked: boolean}`.
  - Đồng bộ số phần tử với `script.scenes` ở **mọi** lượt ghi kịch bản, như `frames` của 10.5.
  - `video_jobs` thêm:
    - `kind text not null default 'full'` (check `full|scene|montage`)
    - `scene_index integer null`
    - `clips jsonb null`: với `montage`, danh sách `{jobId, video}` theo thứ tự.
  - **Check `duration_sec`:**
    - job `scene`: `1–VIDEO_SCENE_MAX_SEC`;
    - job khác: thuộc `VIDEO_DURATIONS`;
    - giữ ràng buộc lỗi ⇔ `failed`.
  - **`stale` của cảnh:** `stepFingerprint({prompt: job.prompt, images: job.referenceAssetIds})` của job đã chọn khác dấu prompt + ảnh hiện tại của cảnh. Không lưu thêm cột.
  - Đổi `pick` thì `checked = false`.

- **Server — tạo clip cảnh** (`POST /studio/projects/:id/clips`):
  - **Cần:**
    - `prompt_parts` có;
    - prompt không stale;
    - nhân vật đã duyệt;
    - có kịch bản.
  - Thiếu → 400 path `clips` "Ghép prompt (bước Video) trước khi tạo từng cảnh".
  - Kiểm sidecar như `createVideoJob`: cấu hình, đăng nhập Muse, `VIDEO_SCENE_JOBS_ACTIVE_MAX`.
  - Mỗi cảnh ghi một job `scene`:
    - `prompt` = `assembleScenePrompt` hoặc bản sửa tay;
    - `referenceAssetIds` = `pickSceneImages`;
    - `durationSec` = độ dài cảnh làm tròn lên, trong 1–8;
    - `project_id`, `scene_index`.
  - Đưa id job vào đầu `jobIds` (cắt còn 3), enqueue `studio.generate`; ghi `revision` trong cùng transaction.
  - Cảnh đang có job `queued` / `running` → bỏ qua cảnh đó, không lỗi.
  - Lệch `revision` → 409.
  - `buildMuseVideoPrompt` của job `scene` **không** thêm dòng thời lượng cả video, mà dùng dòng "about N seconds" của cảnh.
  - Job `scene` xong mà cảnh chưa có `pick` → tự chọn video 0 của job đó.
- **Server — chọn / sửa / tick:**
  - `pick`: `jobId` phải thuộc `jobIds` của cảnh, ở trạng thái `done`, và `video` phải tồn tại.
  - `prompt` đặt hoặc bỏ bản sửa tay; không tạo job.
  - `check` chỉ được khi cảnh `ready`.
  - Sai → 400 path tương ứng.

- **Ghép** (`POST /studio/projects/:id/montage`):
  - **Cần:** mọi cảnh `ready`. Thiếu → 400 path `clips.scenes.<i>` "Cảnh «n» chưa có clip đã chọn".
  - Cảnh chưa tick hoặc stale chỉ là cảnh báo ở web, **không chặn**.
  - **Job `montage`:**
    - `durationSec` = `brief.durationSec`, `aspect` = `brief.aspect`;
    - `clips` = các `pick` theo thứ tự cảnh;
    - `prompt` = câu mô tả ngắn tiếng Việt "Ghép «n» cảnh — «tiêu đề»";
    - enqueue hàng mới `studio.concat {videoJobId}`.
  - **Hàng `studio.concat`:**
    - `retryLimit 1` (không tốn lượt Muse);
    - concurrency 1, hạn 900 giây;
    - chống trùng `UPDATE … WHERE status='queued'` như `studio.generate`.
  - **Handler:**
    1. lấy URL Cloudinary của từng clip đã chọn;
    2. gọi sidecar `concat`;
    3. tải file về, upload Cloudinary (`resource_type: video`) như job `full`;
    4. ghi `done` + `durationSec`;
    5. xoá file ở sidecar.
  - Clip nguồn không còn → `failed` mã mới `CLIP_MISSING`. Sidecar ghép lỗi → `failed CONCAT_FAILED`. Cả hai có câu tiếng Việt.
  - `studio.sweep` chốt cả job `montage` kẹt.
  - **Hạn job `queued`:** `VIDEO_QUEUED_STALE_MS` nâng lên 4 giờ, vì 12 clip chạy lần lượt có thể chờ gần 2 giờ.

- **Sidecar** (`video-studio/`):
  - `Dockerfile.video-studio` cài `ffmpeg` ở tầng chạy. Vẫn không chạy bằng root; root FS chỉ đọc; file tạm nằm trong `/data`.
  - **Route mới `POST /concat`** (cần token như `/generate`):
    - **Request:** `{job_ref, clips: [{url}] (2–12), width, height}`.
    - **Tải clip:**
      - chỉ URL `https` có host thuộc `VIDEO_STUDIO_FETCH_HOSTS` (mặc định `res.cloudinary.com`);
      - không theo redirect;
      - mỗi clip ≤ 200 MB, hạn 60 giây;
      - sai → 400 `INVALID_REQUEST`.
    - **Chuẩn hoá từng clip:**
      - scale + pad về `width × height`, 30 fps, H.264 `yuv420p`, AAC 44.1 kHz stereo;
      - clip không có tiếng → chèn tiếng im lặng;
      - rồi nối bằng ffmpeg `concat` filter.
    - **Kết quả:** ghi `outputs/<job_ref>/video-1.mp4` và trả `{files, durationSec}` (ffprobe). Đã có file → trả lại luôn, như `/generate`.
    - **Khoá riêng** `concat_lock`, không dùng `generate_lock`, nên ghép được trong lúc Muse đang tạo. Bận → 503 `STUDIO_BUSY`.
    - **Lỗi:** ffmpeg lỗi / quá 600 giây → 502 `CONCAT_FAILED`. Không log URL.
  - Kích thước theo `aspect`: `9:16` → 720×1280, `1:1` → 720×720, `16:9` → 1280×720.
  - Test Python giả lập ffmpeg / tải file. Có thêm một test chạy ffmpeg thật, tự bỏ qua khi máy không có ffmpeg.
  - **Server adapter** `VideoStudioClient.concat(request)`; env mới `VIDEO_STUDIO_FETCH_HOSTS` ghi vào `deploy/env.production.example` và `docker-compose.yml`.

- **Web — bước 5 "Video":**
  - **Chọn cách tạo:** **Từng cảnh rồi ghép** / **Tạo nhanh 1 lần**. Video > 30 giây: Tạo nhanh mờ, kèm câu "Video dài hơn 30 giây chỉ tạo được theo từng cảnh".
  - **Đầu phần từng cảnh:**
    - nút **Tạo clip cho N cảnh còn thiếu**, kèm câu "≈ N lượt Muse, mỗi lượt vài phút, chạy lần lượt";
    - băng "Prompt đã cũ" như bước khác.
  - **Mỗi cảnh một thẻ:**
    - số cảnh, mốc giây, lời + người nói, dải ảnh (nhãn);
    - nút **Xem / sửa prompt cảnh** (ô sửa + Lưu + "Dùng lại bản ghép");
    - các lượt tạo, mỗi lượt có trình phát `<video>` từng bản và nút chọn;
    - trạng thái job: "Đang chờ" / "Đang tạo" / lỗi kèm câu;
    - nút **Tạo clip** / **Tạo lại**;
    - ô tick **Đạt** kèm gợi ý "dấu tiếng Việt, khẩu hình, nhãn sản phẩm, tay / mặt";
    - nhãn "Clip theo prompt cũ" khi stale.
  - **Cuối bước:**
    - nút **Ghép video**, mờ khi còn cảnh chưa có clip;
    - cảnh báo khi có cảnh chưa tick hoặc stale;
    - danh sách video ghép, có trình phát + Tải về.
  - Hỏi lại mỗi 5 giây khi còn job `queued` / `running` / `montage` chưa xong. Bỏ dữ liệu có `revision` cũ hơn bản đang giữ. Mọi thao tác cập nhật cache dự án.
  - **Bước 1:** chọn được 45 / 60 giây. Chọn > 30 giây thì hiện câu nhắc về cách tạo từng cảnh.
  - Không tràn ở 1024px. Mọi mã lỗi mới có câu tiếng Việt. Web không import `zod`.

**Ask First:**
- Video dài hơn 60 giây.
- Phụ đề, nhạc, chữ giá / logo, nhãn AI (10.7).
- Lip-sync / TTS (10.8).
- Tự nghe lại bằng chuyển giọng thành chữ.
- Cắt bớt clip theo độ dài cảnh.
- Hiệu ứng chuyển cảnh.
- Gửi quá 4 ảnh cho Muse.
- Tải clip từ host ngoài Cloudinary.

**Never:**
- Gọi Muse / OpenAI / Cloudinary thật trong test.
- Retry job `scene` (Muse có thể đã trừ lượt).
- Sidecar tải URL người dùng gõ.
- Log prompt, URL, lời thoại.
- Đổi luồng Tạo nhanh 1 lần ngoài phần chặn > 30 giây.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Tạo clip mọi cảnh | 6 cảnh, prompt ghép mới, storyboard đã duyệt | 6 job `scene` `queued`, chạy lần lượt; ảnh 1 mỗi job = khung cảnh đó | chưa ghép prompt → 400 path `clips`; chưa đăng nhập Muse → 409 như cũ |
| Bấm lại khi đang chạy | 2 cảnh còn `queued` | chỉ tạo cho cảnh chưa có job đang chạy | |
| Clip xong | job `scene` cảnh 2 `done`, chưa `pick` | `pick = {job, 0}`, `ready=true` | |
| Tạo lại lần 4 | cảnh đã có 3 lượt | còn 3 lượt mới nhất; `pick` trỏ lượt bị bỏ → `pick=null` | |
| Sửa prompt cảnh | `prompt` tay | `promptManual=true`; bản đã chọn thành `stale` | > `VIDEO_PROMPT_MAX` → 400 |
| Ghép lại prompt bằng AI | | xoá bản sửa tay mọi cảnh; clip cũ `stale` nếu prompt khác | |
| Ghép | mọi cảnh `ready`, 1 cảnh chưa tick | job `montage` `queued` → `done` kèm `durationSec`; hiện ở Thư viện video | cảnh 4 chưa có clip → 400 path `clips.scenes.3` |
| Clip nguồn bị xoá | video Cloudinary đã xoá | `montage` `failed CLIP_MISSING` | |
| ffmpeg lỗi | file hỏng | `failed CONCAT_FAILED`, retry 1 lần | |
| URL lạ | `/concat` với host khác | 400 `INVALID_REQUEST`, không tải | |
| Video 45 giây | brief 45 | Tạo nhanh mờ; `POST /studio/jobs {projectId}` → 400 path `projectId` "Video dài hơn 30 giây chỉ tạo được theo từng cảnh" | |
| 12 cảnh | kịch bản 60 giây, AI viết 12 cảnh | đọc / lưu / tạo khung / tạo clip đủ 12 | 13 cảnh → 400 |
| Thư viện video | có job `scene` + `montage` | chỉ hiện `full` + `montage` | |
| Dữ liệu hỏng | `clips` jsonb sai shape | đọc như rỗng | không 500 |

</frozen-after-approval>

## Code Map

- **Shared** (`packages/shared/src/studio.ts`): thời lượng, `VIDEO_SCENES_MAX`, hằng job, DTO / request clip, `pickSceneImages`, `VideoJobDto.kind`, mã lỗi mới.
- **AI** (`server/src/modules/ai/prompts/video.ts`):
  - `assembleScenePrompt`;
  - `buildMuseVideoPrompt` cho job `scene`;
  - token đầu ra theo `VIDEO_SCENES_MAX`; `video-script.ts` / `video-story.ts` nếu có số 8 cứng.
- **Server — studio:**
  - `server/src/modules/studio/schema.ts`: cột mới.
  - `clips.ts` (MỚI): tạo clip, chọn, sửa, tick, ghép.
  - `projects.ts`: `prompt_parts`, đồng bộ `clips` khi ghi kịch bản, DTO.
  - `jobs.ts`: handler `studio.concat`, tự chọn bản đầu, sweep.
  - `service.ts`: giới hạn job, lọc thư viện, chặn > 30 giây.
  - `index.ts`.
- **Server — khác:**
  - `server/src/adapters/video-studio/index.ts`: `concat`.
  - `server/src/platform/jobs/queues.ts`: `studio.concat`.
  - `server/src/worker/main.ts`.
  - `server/src/app/studio.ts`: route.
  - Env / config cho `VIDEO_STUDIO_FETCH_HOSTS` nếu server cần biết, còn không thì chỉ sidecar.
- **Migration:** `server/drizzle/0053_*.sql` (MỚI).
- **Sidecar:**
  - `video-studio/video_studio/app.py` (`/concat`), `settings.py` (`fetch_hosts`).
  - `video-studio/tests/test_app.py`.
  - `deploy/Dockerfile.video-studio` (ffmpeg), `deploy/docker-compose.yml`, `deploy/env.production.example`, `deploy/runbook.md` (một đoạn ngắn).
- **Web:**
  - `web/src/screens/VideoProject.tsx`: bước 5.
  - `web/src/components/SceneClipsStep.tsx` (MỚI).
  - `web/src/lib/studio-project.ts`, `web/src/lib/studio.ts` (+ test).
  - Màn Xưởng video: lọc / nhãn video ghép.
- **Test:**
  - `server/test/studio-units.test.ts`: `pickSceneImages`, `assembleScenePrompt`, 12 cảnh.
  - `server/test/studio-clips.test.ts` (MỚI): tạo / bỏ qua cảnh đang chạy / ≤ 3 lượt / tự chọn / chọn / sửa prompt / tick / stale / ghép / `CLIP_MISSING` / thư viện lọc `scene` / chặn > 30 giây.
  - Test adapter `concat`; sidecar pytest.

## Tasks & Acceptance

**Execution:**
- [x] Shared: thời lượng 45 / 60, 12 cảnh, hợp đồng clip / montage, `pickSceneImages`.
- [x] AI: `prompt_parts`, `assembleScenePrompt`, token theo số cảnh + test.
- [x] Sidecar: ffmpeg, `/concat`, danh sách host, test.
- [x] Server: migration, clip cảnh, ghép, hàng `studio.concat`, giới hạn, lọc thư viện, sweep + test.
- [x] Web: bước 5 hai cách, thẻ cảnh, ghép, thời lượng mới + test helper.
- [x] `deferred-work.md`: đóng mục 10.6, ghi video dài (tới 5 phút) là story riêng chờ T4 / T5, cùng việc còn lại.
- [x] `sprint-status.yaml`: `10-6-video-từng-cảnh-ghép` → done.

**Acceptance Criteria:**
- Given dự án 30 giây đã ghép prompt, when bấm "Tạo clip cho 5 cảnh còn thiếu", then 5 clip chạy lần lượt, mỗi clip có đúng lời của cảnh đó và ảnh của cảnh đó, và hiện trong thẻ cảnh để xem.
- Given clip cảnh 3 hỏng, when bấm Tạo lại (có thể sửa prompt cảnh trước), then chỉ cảnh 3 tạo lại, và chọn được bản đạt trong 3 lượt gần nhất.
- Given mọi cảnh có clip đã chọn, when bấm Ghép video, then có một video liền mạch đúng thứ tự cảnh, đúng khung hình, còn tiếng, hiện ở bước 5 và Thư viện video.
- Given brief 60 giây, then AI viết được tới 12 cảnh, Tạo nhanh bị khoá, và Từng cảnh rồi ghép chạy đủ.
- Given `npm run check` và pytest của sidecar, then đều đạt.

## Implementation Notes

**Migration:** `npm run db:generate -w server` sinh đúng một file `server/drizzle/0053_bouncy_toxin.sql`:
- `video_projects.prompt_parts jsonb` (null được), `video_projects.clips jsonb not null default '{"scenes":[]}'`;
- `video_jobs.kind text not null default 'full'`, `video_jobs.scene_index integer`, `video_jobs.clips jsonb`;
- bỏ check thời lượng cũ, thêm `video_jobs_kind_check`, `video_jobs_duration_check` mới (`scene` → 1–8 giây, còn lại ∈ 5 / 10 / 15 / 20 / 30 / 45 / 60) và `video_jobs_scene_index_check` (`(kind = 'scene') = (scene_index is not null)`). Đã đọc lại SQL: đúng thứ tự drop → add.

**Kết quả:**
- `npm run check`: thoát 0 — typecheck sạch; lint chỉ còn cảnh báo cũ (`ui.tsx`, `BrandProfileForm.tsx`, `PageDetail.tsx`); depcruise không vi phạm; server 89 file / 1827 test, web 27 file / 397 test.
- Sidecar `.venv/bin/python -m pytest -q`: 99 passed, 1 warning (trước 67) — có test ffmpeg thật (máy dev có ffmpeg ở `/opt/homebrew/bin`).
- Sau sửa review: `npm run check` thoát 0 — server 89 file / 1828 test, web 27 file / 397 test, depcruise không vi phạm, lint chỉ cảnh báo cũ; sidecar pytest 102 passed, 1 warning.

**Quyết định không có sẵn trong spec:**
- `VideoJobDto.durationSec` thành số dương bất kỳ (job `scene` 1–8 giây, video ghép báo độ dài thật). Hàng `montage` lưu `brief.durationSec` (để qua check), DTO lấy độ dài ffprobe ở `videos[0].durationSec` khi đã xong. Video Cloudinary lưu thêm `durationSec` (trường `duration` của Cloudinary) — thẻ cảnh hiện độ dài thật của từng clip (T3).
- Tự viết prompt + "Tạo lại" ở Thư viện chỉ tới 30 giây (`CreateVideoJobPromptRequest` refine, web dùng `ONE_SHOT_DURATION_OPTIONS`). Nút "Tạo lại" ẩn với video ghép, clip cảnh và video > 30 giây (`canRecreateJob`).
- Giây của job `scene` = `ceil(endSec − startSec)` kẹp 1–8 (`sceneJobSeconds`). Prompt job `scene` gửi Muse: dòng "Format: vertical 9:16 video." không kèm thời lượng cả video — câu "One continuous shot, about N seconds." nằm trong prompt cảnh.
- `assembleScenePrompt` khi quá dài bớt lần lượt: look → mô tả vai → câu cảnh (giữ ≥ 60 ký tự); lời không bao giờ bị cắt. Chỉ mô tả vai có mặt / người nói của cảnh. `VIDEO_PROMPT_MAX_OUTPUT_TOKENS` = 1.000 + 12 × 250, `VIDEO_SCRIPT_MAX_OUTPUT_TOKENS` = 1.250 + (12 + 3) × 250.
- `pickSceneImages`: khung đầu của cảnh (chỉ khi storyboard đã duyệt và khung `ready`, nhãn "Khung đầu cảnh n") → SP mặt trước (không bộ SP thì ảnh `product` đầu tiên của brief) → chân dung người nói → vai khác trong cảnh → cận nhãn; tối đa `VIDEO_REFERENCE_MAX`, bỏ trùng.
- Tự chọn bản đầu (sửa sau review): worker KHÔNG ghi dự án — ghi `revision` từ worker làm lượt AI dài của người dùng (ghép lại prompt, viết kịch bản, khung storyboard) 409 và mất kết quả đã trả tiền. Bản chọn hiệu lực suy ra khi đọc (`clipStatesOf`): bản người dùng chọn nếu lượt còn, không thì video 0 của lượt `done` CŨ NHẤT còn video (ổn định khi lượt mới xong sau). DTO `pick` là bản hiệu lực; `ready` / `stale` / tick / ghép đều dùng nó. Tick "Đạt" lưu luôn bản tự chọn thành bản chọn; bản tự chọn luôn `checked: false`. Cảnh có bản người dùng chọn mà bản đó mất video → không tự đổi (người dùng chọn lượt mới). Web hỏi lại mỗi 5 giây khi còn clip / video ghép đang chạy; cùng `revision` vẫn nhận (chỉ bỏ bản cũ hơn).
- `handleGenerateJob` / `handleConcatJob`: đã ghi `done` thì không gì sau đó rơi vào nhánh xoá video đã upload / chốt `failed` (cờ `committed`).
- "Tạo clip" bị chặn → câu lỗi theo thứ tự bước (`sceneClipsBlocker` ở shared, dùng chung server 400 path `clips` và nút web): chưa duyệt kịch bản / kịch bản cũ / chưa duyệt nhân vật / chưa ghép prompt / prompt cũ.
- Lượt thứ 4 đẩy lượt cũ nhất ra; nếu đó là lượt đang chọn → bỏ chọn và bỏ tick. Đổi sang bản khác → bỏ tick "Đạt"; chọn lại đúng bản đang chọn giữ tick.
- "Tạo clip": cảnh đang chạy bị bỏ qua lặng lẽ (không ghi gì thì không tăng `revision`); trần 12 clip `scene` đang chờ / đang tạo tính chung mọi dự án, riêng với trần 3 video thường. Một transaction cho mọi cảnh (khoá bảng job, kiểm trần, chèn job, ghi `clips` có kiểm `revision`, gửi `studio.generate`).
- "Ghép video" không tăng `revision` (chỉ kiểm, `for update`), cần ≥ 2 cảnh (sidecar nhận 2–12), không cần đăng nhập Muse (`studioPreflight(…, needsMuse=false)`), tính vào trần 3 video thường. Cảnh chưa tick "Đạt" không chặn — web chỉ nhắc.
- `studio.concat` thử lại: `CONCAT_FAILED` / sidecar không với tới / server hết giờ chờ, còn lượt → trả job về `queued`, KHÔNG xoá file ở sidecar, ném `ConcatRetry`; pg-boss chạy lại sau `retryDelay` 60 giây và sidecar trả lại file đã ghép nếu lượt trước xong muộn. Lượt cuối → `failed` + xoá file. Chỉ mã sidecar `CLIP_UNAVAILABLE` (kind adapter mới) → `CLIP_MISSING`; sidecar từ chối dữ liệu khác (host không cho phép, 422) → `CONCAT_FAILED` không thử lại. Cron `studio.sweep` chốt job ghép kẹt như mọi job (`VIDEO_FAILED`).
- Thời gian: sidecar tự chốt CẢ lượt ghép (tải clip + ffprobe + ffmpeg) ở 720 giây (`CONCAT_TOTAL_SECONDS`, ngoài hạn ffmpeg 600 giây của spec) → 502 `CONCAT_FAILED`; tiến trình ffmpeg bị huỷ từ ngoài cũng bị giết. Server: HTTP 780 giây, hạn handler 870 giây, hạn job 900 giây — lượt thử lại không gặp lượt cũ còn giữ `concat_lock`.
- Sidecar: clip không còn (403 / 404 / 410), redirect, quá 200 MB → 400 `CLIP_UNAVAILABLE`; lỗi mạng / 5xx khi tải → 502 `CONCAT_FAILED`. Tải bằng `httpx` (thêm vào phụ thuộc chính của `pyproject.toml`, đã có sẵn trong `requirements.lock`). Một lượt ghép một lúc (`concat_lock`, bận → 503). ffmpeg chuẩn hoá từng clip (scale + pad, `setsar=1`, 30 fps, yuv420p, `aresample`; clip không tiếng → `anullsrc` cắt đúng độ dài) rồi `concat` filter; ghi file tạm rồi đổi tên `video-1.mp4`; gọi lại cùng `jobRef` → dùng lại file cũ. `VIDEO_STUDIO_FETCH_HOSTS` sai định dạng → sidecar không khởi động (`SettingsError`). ffmpeg / ffprobe chỉ mở file cục bộ (`-protocol_whitelist file` trước mỗi `-i`). Logger `httpx` / `httpcore` hạ về WARNING (`quiet_http_logs`, gọi ở `main.py`) — ở INFO chúng log URL đầy đủ của từng clip.
- Web bước 5: công tắc "Từng cảnh rồi ghép" / "Tạo nhanh 1 lần" tự làm (radio dạng nút; `Segmented` chưa có trạng thái khoá), "Tạo nhanh" khoá kèm câu lý do khi > 30 giây. Danh sách "Video của dự án" ở chế độ Tạo nhanh chỉ còn video `full`; video ghép hiện ở cuối thẻ từng cảnh và ở Thư viện (chip "Video ghép"). Gợi ý thời lượng ở Brief thêm " · video dài hơn 30 giây tạo theo từng cảnh rồi ghép".
- `writeProjectPrompt` (Ghép lại bằng AI) xoá mọi prompt cảnh sửa tay — đúng spec — nên clip đã có thành "theo prompt cũ" nếu prompt khác.
- Deploy: `Dockerfile.video-studio` cài `ffmpeg` ở tầng chạy (trước `USER`), compose + `env.production.example` có `VIDEO_STUDIO_FETCH_HOSTS` (trống = `res.cloudinary.com`), runbook 11.3 thêm một đoạn, README sidecar thêm `POST /concat`. Server không cần biết danh sách host.
- Test cũ đổi: `studio.test.ts` (job kẹt quá hạn nay là 5 giờ vì hạn `queued` 4 giờ), `notifications.test.ts` (thêm handler `studio.concat`), `web/src/lib/studio.test.ts` (ô giây kẹp 60).

**Chưa làm (để bên gọi):** ô `sprint-status.yaml`; thử trên trình duyệt / VPS (không chạy app dev theo yêu cầu). Clip cảnh bị đẩy khỏi 3 lượt hoặc của dự án đã xoá vẫn nằm trên Cloudinary (ghi ở `deferred-work.md`).

## Design Notes

- **Dùng lại `video_jobs` + hàng `studio.generate`**, không làm bảng clip riêng. Job `scene` có sẵn trạng thái, sweep, upload Cloudinary, xoá file sidecar. Concurrency 1 tự chạy lần lượt. Dự án chỉ giữ id job, lượt chọn và tick.
- **Prompt từng cảnh ghép thuần từ `prompt_parts`.** Lượt AI ghép đã dịch từng cảnh, nên không tốn thêm lượt model chữ cho mỗi cảnh. Lời tiếng Việt luôn nguyên văn.
- **Ghép ở sidecar bằng ffmpeg,** đúng kế hoạch: 10.7 sẽ cần ffmpeg cho phụ đề / nhạc / chữ. Sidecar tải clip từ Cloudinary theo danh sách host cho phép thay vì nhận file qua multipart: không thêm phụ thuộc, và không cho tải URL tuỳ ý.
- **Không cắt clip theo độ dài cảnh:** chưa biết Muse ra clip dài bao nhiêu (T3), và cắt có thể mất lời. Video ghép báo độ dài thật.
- **60 giây là hằng số:**
  - Video tới 5 phút cần kịch bản viết theo phần, hàng chờ nhiều giờ chạy tiếp được sau lỗi, và biết hạn mức Muse (T5) cùng độ giữ giọng (T4). Để story riêng.

## Verification

**Commands:**
- `npm run db:generate -w server` -- expected: đúng một migration (`video_projects.prompt_parts`, `video_projects.clips`, `video_jobs.kind` / `scene_index` / `clips`, check thời lượng mới).
- `npm run check` -- expected: thoát 0.
- `cd video-studio && python -m pytest` -- expected: đạt.

**Manual checks (Cường tự làm trên VPS):**
- `docker compose build video-studio` (có ffmpeg) → `docker compose up -d`.
- Dự án 30 giây → bước 5 → Ghép prompt → Tạo clip cho mọi cảnh. Xem từng clip: dấu, khẩu hình (T1), độ dài thật (T3), giọng giữa các cảnh (T4), số lượt Muse dùng (T5).
- Tạo lại một cảnh → chọn bản → Ghép video → xem video ghép.
- Dự án 60 giây: kịch bản 8–12 cảnh, tạo và ghép đủ.

## Spec Change Log

### Lượt 1 (review gọn + xem trên bản dev)

| Phát hiện | Mức | Xử lý |
|-----------|-----|-------|
| Worker tự chọn bản đầu (`autoPickClip`) tăng `revision` dự án mỗi khi một clip xong → thao tác AI dài của người dùng (ghép prompt, viết kịch bản, tạo khung) gặp 409, mất kết quả AI đã trả tiền | trung bình | **Sửa** — worker không ghi dự án nữa; bản chọn tự động tính lúc đọc (video 0 của lượt `done` cũ nhất còn giữ), chỉ lượt chọn của người dùng được lưu. Lệch chữ với spec ("tự chọn video 0 của job đó") nhưng đúng ý: cảnh chưa chọn vẫn tự có bản |
| Lỗi DB sau khi job đã `done` rơi vào nhánh xoá video Cloudinary | trung bình | **Sửa** — cờ `committed` trong cả `studio.generate` và `studio.concat` |
| Sidecar log URL clip (httpx log mức INFO) | trung bình | **Sửa** — `quiet_http_logs()` hạ `httpx` / `httpcore` xuống WARNING, có test |
| Retry ghép sau khi server hết giờ gặp khoá ghép cũ; xoá file sidecar trước khi retry | thấp | **Sửa** — `retryDelay 60`, giữ file khi retry, sidecar tự giới hạn cả lượt ghép 720 giây (< 780 giây của server), giết ffmpeg khi bị huỷ |
| Mọi 400 của sidecar thành `CLIP_MISSING` | thấp | **Sửa** — chỉ `CLIP_UNAVAILABLE` → `CLIP_MISSING`; lỗi khác → `CONCAT_FAILED`, không retry |
| Câu 400 "Ghép prompt trước" khi lý do thật là kịch bản / nhân vật chưa duyệt | thấp | **Sửa** — `sceneClipsBlocker` dùng chung server + web, nút hiện đúng lý do |
| ffmpeg tự dò giao thức đầu vào | thấp | **Sửa** — `-protocol_whitelist file` cho ffmpeg và ffprobe |
| Clip cảnh dài > 8 giây ghi `durationSec` 8 trong khi prompt ghi độ dài thật | thấp | Giữ (chỉ là nhãn; ghi chú cho lúc thử T3) |

Xem trên bản dev (1024px, không có OpenAI / Muse): bước 5 hiện hai cách "Từng cảnh rồi ghép" / "Tạo nhanh 1 lần", thẻ cảnh (lời, "Không gửi kèm ảnh", ô Đạt), nút tạo clip / ghép mờ khi chưa ghép prompt; bước 1 có 45 / 60 giây kèm câu "video dài hơn 30 giây tạo theo từng cảnh rồi ghép". Phần tạo clip thật, ghép bằng ffmpeg trên sidecar thật chưa thử được (đã có test sidecar chạy ffmpeg thật).


Kiểm sau sửa: `npm run check` thoát 0 (depcruise sạch 272 module; server 89 tệp / 1828 test; web 27 tệp / 397 test; lint chỉ còn cảnh báo cũ); pytest sidecar 102 đạt.
