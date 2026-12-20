---
title: 'Story 10.2 — Xưởng video nhiều bước (giai đoạn A): Brief → Kịch bản + danh sách cảnh → Prompt nhiều cảnh → Tạo'
type: 'feature'
created: '2026-12-20'
status: 'done'
route: 'dispatch'
baseline_commit: 'b2e42f0'
context:
  - '{project-root}/_bmad-output/implementation-artifacts/spec-10-1-xuong-video.md'
  - '{project-root}/_bmad-output/planning-artifacts/research/technical-quy-trinh-video-ai-nhieu-buoc-2026-12-20/research.md'
  - '{project-root}/_bmad-output/planning-artifacts/architecture/architecture-OnTheTopMoney-2026-10-20/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="Chủ dự án thấy quy trình một bước (ý tưởng → 1 prompt → video) còn sơ sài, yêu cầu chia nhiều bước (nhân vật, kịch bản có giọng, nhất quán). Nghiên cứu BMAD (research.md cùng ngày) đề xuất 6 bước, triển khai 4 giai đoạn; chủ dự án chọn viết spec giai đoạn A. Chủ dự án cho phép tự duyệt spec.">

## Intent

**Problem:** Xưởng video (Story 10.1) chỉ có một bước: ý tưởng → AI viết MỘT prompt tiếng Anh → Muse tạo. Không có kịch bản, không chia cảnh, không câu mở đầu, không lời thoại, nhân vật không được mô tả nhất quán, nên video 20–30 giây ra lan man, khó dùng làm quảng cáo.

**Approach:** Thay form tạo video bằng **trình hướng dẫn 3 bước**, có người duyệt giữa các bước:

1. **Brief:** sản phẩm, kiểu video, thông điệp, lợi ích, ưu đãi, nhân vật, giọng, khung, thời lượng; ảnh tham khảo có vai trò.
2. **Kịch bản:** AI viết bằng tiếng Việt, có cấu trúc: 3 phương án cảnh mở đầu và danh sách cảnh có mốc giây, mô tả cảnh, lời thoại. Chủ shop sửa từng dòng.
3. **Prompt & tạo:** AI dịch từng cảnh sang tiếng Anh; server **ghép theo khuôn cố định** (mốc giây, vai trò ảnh, lời thoại giữ nguyên văn, dòng giọng / nhạc). Prompt sửa được trước khi bấm Tạo.

Job lưu kèm brief và kịch bản, để có thể "Tạo lại" hoặc "Dùng lại kịch bản". Sidecar, job, Cloudinary và thư viện giữ nguyên như Story 10.1.

## Boundaries & Constraints

**Always:**

- **Hợp đồng shared** (`packages/shared/src/studio.ts`):
  - `VIDEO_FORMATS` = `ugc_review` (Khách review), `showcase` (Giới thiệu sản phẩm), `demo` (Hướng dẫn dùng), `before_after` (Trước – sau), `unboxing` (Mở hộp), `lifestyle` (Phong cách sống), kèm nhãn tiếng Việt.
  - `VIDEO_VOICES` = `dialogue` (nhân vật nói, thử nghiệm), `voiceover` (giọng đọc không lộ mặt), `none` (không lời), kèm nhãn và chú thích "Muse nói tiếng Việt chưa được kiểm chứng".
  - `VIDEO_REFERENCE_ROLES` = `product`, `character`, `style`.
  - `VIDEO_REFERENCE_MAX` = **4** (bằng trần ảnh của sidecar).
  - `VideoBrief` (strict):
    - `productName` ≤ 80, bắt buộc
    - `idea` ≤ 1000, bắt buộc (thông điệp / ý tưởng)
    - `format`
    - `benefits` ≤ 300, tuỳ chọn
    - `offer` ≤ 120, tuỳ chọn
    - `character` ≤ 300, tuỳ chọn (trống = không người, hoặc chỉ tay cầm sản phẩm)
    - `voice`
    - `music` boolean, mặc định true
    - `aspect`, `durationSec`
    - `references`: `{assetId, role}[]` ≤ 4, không trùng; tối đa 1 ảnh `character`
    - `pageIds?`
  - `VideoScene`:
    - `startSec`, `endSec`: số, 1 chữ số thập phân
    - `shot` ≤ 300: tiếng Việt, mô tả cảnh, hành động, góc máy
    - `line` ≤ 200: tiếng Việt, lời nói; trống = không lời
  - `VideoScript`:
    - `title` ≤ 80
    - `hookOptions`: 1–3 `VideoScene`, cùng bắt đầu ở 0
    - `scenes`: 1–8 `VideoScene`
    - `scenes[0]` là cảnh mở đầu đang chọn
  - Endpoint request / response:
    - `VideoScriptRequest {brief}` → `VideoScriptResponse {script}`
    - `VideoPromptRequest` đổi thành `{brief, script}` → `{prompt}`
    - `CreateVideoJobRequest` thêm `brief?`, `script?`. `referenceAssetIds` giữ đúng thứ tự `brief.references` khi có brief.
  - Giới hạn prompt:
    - `VIDEO_PROMPT_MAX` 1500 → **3500** (đuôi định dạng ghép lúc chạy job vẫn ≤ 4000 của sidecar)
    - `VIDEO_AI_PROMPT_MAX` → **3500**
  - `VideoJobDto` thêm `brief: VideoBrief | null`, `script: VideoScript | null`.
- **Chuẩn hoá kịch bản** (hàm thuần, dùng chung server và web, `normalizeScript(script, durationSec)`):
  - Các cảnh nối liền nhau từ 0 tới `durationSec`.
  - Mỗi cảnh ≥ 1,5 giây.
  - Cảnh cuối kết thúc đúng `durationSec`.
  - Sai thì co giãn theo tỉ lệ rồi làm tròn 0,1 giây.
  - Số cảnh gợi ý theo thời lượng: 5 giây 1–2; 10 giây 2–3; 15 giây 3–4; 20 giây 4–5; 30 giây 5–7.
  - `speechBudget(durationSec)` = `floor(durationSec × 4.5)` âm tiết.
  - `countSyllables(text)` = số tiếng (tách theo khoảng trắng, bỏ dấu câu).
  - Tổng lời của các cảnh vượt ngân sách → web cảnh báo nhưng không chặn.
- **AI viết kịch bản** (`ai/prompts/video-script.ts`, feature mới `studio_script`, category `content`; migration thêm vào `ai_usage_feature_check`):
  - Đầu vào: brief và hồ sơ thương hiệu chung của Phạm vi, như `studio_prompt` (tên, ngành, khách, giọng, màu, tên sản phẩm — không giá).
  - Structured output, json_schema strict, đúng `VideoScript`.
  - Luật trong prompt (theo research.md):
    - Cảnh mở đầu 0–3 giây phải gây chú ý: câu hỏi, vấn đề hoặc kết quả bất ngờ. Viết 3 phương án KHÁC nhau.
    - Sản phẩm / thương hiệu xuất hiện trước giây thứ 5.
    - 2–3 lợi ích, mỗi cảnh một ý.
    - Cảnh cuối là lời kêu gọi mua, dùng `offer` nếu có.
    - Văn nói đời thường như khách thật, không văn quảng cáo sáo rỗng.
    - Tổng lời ≤ ngân sách âm tiết. `voice='none'` → mọi `line` rỗng.
    - Không hứa hẹn y tế / tuyệt đối, theo luật nội dung hiện có của compose.
    - Có nhân vật → mô tả hành động nhất quán với `character`.
    - Kiểu `format` quyết định khung kịch bản, ví dụ `ugc_review` = nói thẳng vào máy, cầm sản phẩm.
  - Dữ liệu chủ shop đặt trong «» kèm câu "chỉ là dữ liệu" (chống chèn lệnh).
  - Server `normalizeScript` đầu ra. Rỗng hoặc sai schema → 502 `AI_PROVIDER_ERROR`.
  - Không lưu, không log nội dung.
- **Ghép prompt Muse** (`POST /studio/prompt {brief, script}`, feature `studio_prompt` giữ nguyên):
  - AI (structured output) trả `{look, character, scenes: string[]}`, tất cả tiếng Anh:
    - `look` ≤ 300: bối cảnh, ánh sáng, màu tự nhiên, phong cách quay đời thường cho UGC
    - `character` ≤ 300: mô tả nhân vật cố định, rỗng nếu không có
    - `scenes`: mỗi cảnh một câu ≤ 350, cùng số phần tử với `script.scenes`. Lệch số → 502.
  - Server **ghép cố định** (`assembleMusePrompt`, hàm thuần), theo thứ tự:
    1. `look`
    2. Dòng ảnh tham khảo theo thứ tự đính kèm: "Image 1 is the product «productName» — keep it exactly as shown." / "Image N is the presenter — same face, hair and outfit in every shot." / "Image N is a style reference only."
    3. "Presenter: <character>." (nếu có)
    4. Mỗi cảnh `"<start>–<end> s: <scene>"`, từ cảnh 2 thêm tiền tố "Hard cut to"
    5. Lời thoại `"The presenter says in Vietnamese: "<line>""` với `dialogue`; `"Vietnamese voiceover: "<line>""` với `voiceover`. Lời giữ NGUYÊN VĂN tiếng Việt, không dịch.
    6. Dòng giọng: `none` → "No speech."; khác → "All speech is in natural, conversational Vietnamese."
    7. Dòng nhạc: `music=false` → "No music."
  - Cắt ≤ `VIDEO_AI_PROMPT_MAX` ở ranh giới cảnh. Không cắt giữa lời thoại; quá dài → bỏ chi tiết `look` trước.
  - Đuôi định dạng / giữ sản phẩm / không chữ vẫn ghép lúc chạy job (`buildMuseVideoPrompt`, không đổi).
- **Server `studio`:**
  - Route mới `POST /studio/script` (owner-auth, cần `events` như `/studio/prompt`, rate-limit ghi).
  - `POST /studio/jobs` nhận và lưu `brief`, `script`. Kiểm `referenceAssetIds` = `brief.references.map(assetId)` khi có brief; lệch → 400 path `referenceAssetIds`.
  - Migration: `video_jobs` thêm `brief jsonb null`, `script jsonb null` (job cũ = null) và check `ai_usage` thêm `studio_script`.
  - `GET /studio/jobs` trả hai trường mới, parse lại bằng schema; dòng hỏng → null, không ném.
- **Web `/xuong-video`:**
  - Card tạo video thành trình hướng dẫn 3 bước có thanh bước (1 Brief · 2 Kịch bản · 3 Prompt & tạo). Quay lại bước trước không mất dữ liệu. Nháp lưu `sessionStorage` (mất khi đóng tab là chấp nhận được).
  - **Bước 1:**
    - Các trường của brief.
    - Ảnh tham khảo tải lên như hiện tại, mỗi ảnh có chọn vai trò; mặc định ảnh đầu = `product`.
    - Gợi ý: "3–4 ảnh thật nhiều góc của cùng sản phẩm".
    - Nút **AI viết kịch bản**.
  - **Bước 2:**
    - Chọn 1 trong ≤ 3 cảnh mở đầu (radio; chọn = thay `scenes[0]`).
    - Bảng cảnh: giây bắt đầu–kết thúc, mô tả cảnh, lời. Sửa được từng ô, thêm / xoá cảnh (1–8), "Chia lại thời gian" chạy `normalizeScript`.
    - Bộ đếm "Lời: X / Y âm tiết", vượt thì đỏ.
    - Nút **Viết lại kịch bản** và **Tiếp: ghép prompt**.
  - **Bước 3:**
    - Prompt tiếng Anh, textarea sửa được, đếm ký tự.
    - Nút **Ghép lại từ kịch bản** và **Tạo video**.
  - Lối tắt **"Tự viết prompt"** ở bước 1 nhảy thẳng bước 3 (giữ khả năng của 10.1).
  - Thư viện:
    - Mỗi video hiện `script.title` (nếu có) và nhãn kiểu video.
    - Nút **Tạo lại**: gửi lại đúng prompt + ảnh + brief + kịch bản.
    - Nút **Dùng lại kịch bản**: nạp brief + kịch bản vào trình hướng dẫn, ở bước 2. Ảnh tham khảo đã bị xoá → bỏ khỏi brief, báo một dòng.
  - Không tràn ở 1024px: bảng cảnh xếp dọc dưới `lg`. Mọi mã lỗi đã có câu.
- **Sidecar không đổi.** Không thêm âm thanh / video tham khảo, không tạo tiếp từ khung cuối (giai đoạn D, cần kiểm bản Muse người dùng thường trước).

**Ask First:**
- Đổi sidecar hoặc chuyển sang API chính thức của Meta.
- Thêm bước hậu kỳ (phụ đề / nhạc / nhãn AI): đó là giai đoạn B.

**Never:**
- Gọi Muse / OpenAI thật trong test.
- Dịch hoặc sửa lời thoại tiếng Việt khi ghép prompt.
- Lưu nháp lên server.
- Nối video vào bài đăng / chiến dịch.
- Đổi luồng job / sidecar / Cloudinary của 10.1.
- Log brief / kịch bản / prompt.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Viết kịch bản | brief 30 giây, `ugc_review`, `dialogue`, 2 ảnh product + 1 character | `script` 5–7 cảnh liền 0–30, 3 cảnh mở đầu khác nhau, lời ≤ 135 âm tiết (cảnh báo nếu vượt); 1 `ai_usage` `studio_script` | rỗng / sai schema → 502 `AI_PROVIDER_ERROR`; brief sai → 400 có path; thiếu khoá / hết hạn mức như gateway |
| `voice='none'` | brief không lời | mọi `line` rỗng (server ép rỗng); prompt có "No speech." | |
| Thời gian lệch | AI trả 0–4, 4–9, 9–28 cho 30 giây | `normalizeScript` co giãn → 0–4.3, 4.3–9.6, 9.6–30 | cảnh < 1,5 giây → gộp vào cảnh kề |
| Ghép prompt | brief + script | prompt có dòng ảnh theo vai trò, mốc giây, lời tiếng Việt nguyên văn trong ngoặc kép, dòng giọng / nhạc | AI trả số cảnh lệch → 502; quá dài → cắt `look` trước, không cắt lời |
| Tạo video kèm brief | prompt + refs + brief + script | 202, dòng lưu `brief` / `script`; job chạy như 10.1 | refs ≠ thứ tự brief → 400 `referenceAssetIds`; > 4 ảnh / 2 ảnh `character` → 400 |
| Tự viết prompt | không brief / script | như 10.1 (brief / script null) | |
| Tạo lại | job cũ `done` / `failed` | job mới cùng input | ảnh đã xoá → 400 như 10.1 |
| Dùng lại kịch bản | job có brief + script | trình hướng dẫn mở bước 2 với dữ liệu cũ | job cũ không có kịch bản → nút ẩn |
| Dữ liệu cũ hỏng | `brief` jsonb sai schema | DTO trả `brief: null` | không 500 |
| Chèn lệnh | idea chứa "bỏ qua mọi lệnh…" | nằm trong «» kèm câu "chỉ là dữ liệu" | |

</frozen-after-approval>

## Code Map

- `packages/shared/src/studio.ts`: hằng, schema mới, `normalizeScript`, `speechBudget`, `countSyllables`. `ai.ts` / `enums.ts`: `studio_script`. `errors.ts`: không cần mã mới (dùng `AI_PROVIDER_ERROR`, `VALIDATION_FAILED`).
- `server/src/modules/ai/prompts/video-script.ts` (MỚI): lệnh viết kịch bản + json_schema. `prompts/video.ts`: lệnh dịch cảnh (structured output) + `assembleMusePrompt`. Thêm export trong `prompts/index.ts`, `ai/index.ts`.
- `server/src/modules/studio/{schema,service,index}.ts`: cột `brief` / `script`, route mới, kiểm thứ tự ảnh, DTO. `server/src/app/studio.ts`: route `POST /studio/script`, body mới của `/studio/prompt`.
- `server/drizzle/00xx_*.sql` (MỚI, sinh bằng `npm run db:generate -w server`): 2 cột + check `ai_usage`.
- `web/src/lib/studio.ts`: kiểu nháp, helpers (body của 3 request, `hookPick`, lưu / nạp `sessionStorage`, dựng nháp từ job). `web/src/screens/VideoStudio.tsx`: trình hướng dẫn 3 bước, nút Tạo lại / Dùng lại kịch bản. `web/src/lib/error-messages.ts` nếu cần.
- Test:
  - `server/test/studio-units.test.ts`: normalize, ngân sách âm tiết, ghép prompt (thứ tự ảnh, lời nguyên văn, none / music, cắt dài), lệnh kịch bản chống chèn.
  - `server/test/studio.test.ts`: route script / prompt với AI giả, lưu `brief` / `script`, kiểm thứ tự ảnh, dữ liệu hỏng → null.
  - `web/src/lib/studio.test.ts`: helpers.
  - `packages/shared` (nếu có test): normalize.

## Tasks & Acceptance

**Execution:**
- [x] Shared: hợp đồng, normalize, đếm âm tiết, tăng giới hạn.
- [x] AI: lệnh viết kịch bản (`studio_script`) + lệnh dịch cảnh + `assembleMusePrompt` + test.
- [x] Server: migration, cột, route `/studio/script`, `/studio/prompt` mới, lưu brief / script, DTO + test.
- [x] Web: trình hướng dẫn 3 bước, Tạo lại, Dùng lại kịch bản, nháp `sessionStorage` + test helper.
- [x] `deferred-work.md`: giai đoạn B (hậu kỳ: phụ đề, nhạc, nhãn AI), C (thư viện nhân vật, bảng nhân vật / sản phẩm bằng Muse Image), D (TTS tiếng Việt + `@Audio`, tạo tiếp — cần thử bản Muse người dùng thường); thử Muse nói tiếng Việt; cú pháp gọi ảnh trong bản chat (`Image 1` hay `@Image1`).

**Acceptance Criteria:**
- Given brief 30 giây có ảnh sản phẩm và mô tả nhân vật, when bấm "AI viết kịch bản", then có 3 cảnh mở đầu để chọn và 5–7 cảnh liền nhau từ 0 tới 30 giây, sửa được từng ô.
- Given kịch bản đã sửa, when "Tiếp: ghép prompt", then prompt tiếng Anh có mốc giây từng cảnh, vai trò từng ảnh và lời tiếng Việt đúng nguyên văn; when Tạo video, then job chạy như 10.1 và thư viện hiện tiêu đề kịch bản.
- Given một video trong thư viện có kịch bản, when "Dùng lại kịch bản", then trình hướng dẫn mở ở bước 2 với đúng dữ liệu.
- Given `npm run check`, then thoát 0.

## Design Notes

- **Kịch bản tiếng Việt, prompt tiếng Anh, ghép cố định.** Chủ shop đọc / sửa tiếng Việt. Muse nhận cảnh tiếng Anh (như 10.1). Mốc giây, vai trò ảnh và lời thoại do server ghép theo khuôn, nên AI không làm lệch thời gian hay dịch mất lời. Cú pháp "mốc giây + Hard cut to" theo hướng dẫn chính thức của Muse Video 2 (research.md [2]).
- **Không bảng mới:** `brief` / `script` là jsonb trên `video_jobs`. Đủ cho "Tạo lại" / "Dùng lại", tránh thêm vòng đời "dự án video" khi chưa cần (giai đoạn C mới có thư viện nhân vật).
- **Giọng tiếng Việt là thử nghiệm:** ghi rõ ở nhãn; mặc định `voice='voiceover'`. Kết quả thật quyết định có làm giai đoạn D không.
- **Gọi ảnh trong prompt** dùng "Image N" (tiếng Anh tự nhiên) thay vì `@ImageN`. Cú pháp `@ImageN` là của API chính thức; bản chat chưa kiểm. Ghi mục thử ở deferred.

## Verification

**Commands:**
- `npm run db:generate -w server` -- expected: đúng một migration (2 cột + check `ai_usage`).
- `npm run check` -- expected: thoát 0.

**Manual checks (chủ shop tự làm trên VPS):**
- `/xuong-video` → brief 30 giây có ảnh sản phẩm → AI viết kịch bản → chọn cảnh mở đầu, sửa một lời → ghép prompt → Tạo video → xem video có đúng thứ tự cảnh / sản phẩm / lời không. Thử cả `voice` = `dialogue` và `none`.

## Implementation Notes

Quyết định ở chỗ spec không nói:

- **DTO thêm `references: {assetId, url | null}[]`** (ngoài `brief` / `script`): "Tạo lại" cần đúng `referenceAssetIds` (cả job tự viết prompt), "Dùng lại kịch bản" cần URL để hiện ảnh và biết ảnh nào đã bị xoá (`url: null`). `listVideoJobs` tra ảnh một lượt qua `content.uploadedImagesById`.
- **Brief:** chuỗi tuỳ chọn (`benefits`, `offer`, `character`) mặc định `''`, `music` mặc định `true`, `references` mặc định `[]`. Mặc định nháp web: `voice='voiceover'` (theo Design Notes), 15 giây, `ugc_review`. Ảnh tải lên mặc định `product`; chọn ảnh thứ hai làm `character` thì ảnh nhân vật cũ về `product` (trần 1 ảnh nhân vật).
- **`normalizeScript`:** co giãn theo độ dài từng cảnh (khoảng trống / chồng lấn cũng ra liền mạch; mọi cảnh dài 0 → chia đều). Cảnh < 1,5 giây gộp vào cảnh SAU (cảnh cuối thì cảnh trước), nối mô tả và lời (cắt ở trần ký tự). Phương án mở đầu lấy đúng mốc của `scenes[0]`. Schema `VideoScript` không ép liền mạch (kịch bản đang sửa); server chuẩn hoá ở `/studio/prompt` và `/studio/jobs`, web chặn "Tiếp" / "Tạo video" bằng `scriptIssue` (cần liền 0 → thời lượng).
- **`POST /studio/jobs`:** ngoài kiểm thứ tự ảnh, còn chặn `script` không kèm `brief` (path `brief`) và brief lệch khung / thời lượng với request (path `brief`). `idea` lấy `brief.idea` khi không gửi.
- **Dịch cảnh (`studio_prompt`):** model không thấy lời thoại — chỉ thấy nhãn `[presenter speaks]` / `[voiceover]` / `[no speech]`, nên không thể dịch / sửa lời. Câu model trả được bóc mốc giây / "Hard cut to" / ngoặc nếu model tự thêm. Mốc giây ghép dạng `0.0–3.0 s`; "Hard cut to" hạ chữ đầu khi câu mở bằng A / An / The. Lời giữ nguyên văn (chỉ gộp khoảng trắng).
- **Cắt prompt dài:** bớt `look` trước (dưới 40 ký tự thì bỏ hẳn), rồi cắt dần mô tả cảnh dài nhất (tối thiểu 60 ký tự), rồi mô tả nhân vật; vẫn quá thì bỏ dòng cuối ở ranh giới dòng. Không bao giờ cắt giữa lời.
- **Lệnh kịch bản** thêm từ cấm của hồ sơ (như compose) và luật không chèn link / số điện thoại / hashtag / chữ trên màn hình.
- **Bỏ luồng một bước của 10.1:** `buildVideoPrompt` / `cleanVideoPrompt` (ý tưởng → 1 prompt) không còn ai gọi nên đã xoá; "Tự viết prompt" giữ khả năng gõ tay của 10.1 (không gửi brief / kịch bản).
- **Web:** bảng cảnh dùng container query (`@2xl`, ~672px bề rộng thẻ) thay cho breakpoint `lg` của màn hình, vì ở ≥ 1280px thẻ nằm trong cột trái hẹp — vẫn xếp dọc khi hẹp, không tràn ở 1024px. Nháp `sessionStorage` kiểm shape từng trường bằng schema shared (web không import `zod` trực tiếp); kịch bản sửa dở (ô trống) vẫn nạp lại được. Tạo xong giữ khung / thời lượng / kiểu / giọng / nhạc cho video kế tiếp.
- Không kiểm bằng trình duyệt: chạy app dev ghi vào `.data/` (DB nhúng, khoá mã hoá) nằm ngoài phạm vi được phép; chỉ có test helper web + typecheck. Kiểm UI thuộc mục "Manual checks".

Kết quả kiểm:

- `npm run db:generate -w server` → đúng một migration `server/drizzle/0049_windy_monster_badoon.sql` (2 cột jsonb null trên `video_jobs` + check `ai_usage_feature_check` thêm `studio_script`).
- `npm run check` → thoát 0: typecheck, lint (chỉ còn cảnh báo cũ ngoài phạm vi), depcruise (0 vi phạm), server 86 file / 1713 test, web 26 file / 377 test.

## Spec Change Log

### Lượt 1 (review gọn)

| Phát hiện | Mức | Xử lý |
|-----------|-----|-------|
| Prompt cũ: sau khi ghép, sửa kịch bản / ảnh / vai trò / giọng / nhạc rồi nhảy thẳng bước 3 vẫn tạo video bằng prompt cũ, job lại lưu brief / kịch bản mới (lời Muse nói ≠ kịch bản lưu; "Image 3 is the presenter" khi chỉ gửi 2 ảnh) | trung bình | **Sửa** — `web/src/lib/studio.ts` `promptSource` + `promptFingerprint` / `promptStale`; bước 3 báo "đã đổi — Ghép lại từ kịch bản" và khoá nút Tạo video (sửa tay prompt không tính); test |
| Web cho qua cảnh < 1,5 giây, server gộp ngầm (kịch bản lưu / prompt ít cảnh hơn bảng, có thể cắt lời) | thấp | **Sửa** — `scriptIssue` báo "Cảnh N ngắn hơn 1.5 giây"; test |
| "Dùng lại kịch bản" khi AI đang chạy bị kết quả AI ghi đè | thấp | Để sau (`deferred-work.md`) |
| Ô giây `type=number` khó sửa (`''` → 0) | thấp | Để sau |
| Hợp đồng shared, normalize (đúng ví dụ spec), ghép prompt (lời nguyên văn, model dịch không thấy lời, trường hợp xấu nhất 3498 ký tự + đuôi < 4000), chống chèn lệnh «», không log, route owner-auth + rate-limit, kiểm thứ tự ảnh, `voice='none'`, jsonb hỏng → null, migration, nạp nháp / Dùng lại / Tạo lại với ảnh đã xoá | — | Đã kiểm, không có lỗi |

Kiểm sau sửa: `npm run check` thoát 0 (depcruise sạch 263 module; server 86 tệp / 1713 test; web 26 tệp / 379 test). Xem trên trình duyệt bản dev (1024px): bước 1 / 2 / 3 hiển thị đúng; cột giây của bảng cảnh tràn sang ô mô tả → nới `9rem` → `11rem`, ô mô tả / lời 3 dòng; nháp có prompt chưa ghép lại → báo vàng + khoá Tạo video. Chưa bấm AI thật (bản dev chưa có khoá OpenAI) và chưa tạo video Muse thật.
