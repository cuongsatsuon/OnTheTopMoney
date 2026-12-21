---
title: 'Story 10.5 — Storyboard: ảnh khung đầu từng cảnh (nhân vật đã khoá + sản phẩm thật), duyệt / tạo lại / sửa từng khung; khung cảnh 1 làm ảnh mở đầu cho Tạo nhanh'
type: 'feature'
created: '2026-12-21'
status: 'done'
route: 'dispatch'
baseline_commit: 'f6eb5b6'
context:
  - '{project-root}/_bmad-output/planning-artifacts/plan-xuong-video-quy-trinh-moi-2026-12-21.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-10-4-thu-vien-nhan-vat-san-pham.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-10-3-du-an-video-cot-truyen-kich-ban.md'
  - '{project-root}/_bmad-output/planning-artifacts/architecture/architecture-OnTheTopMoney-2026-10-20/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="Cường duyệt kế hoạch 6 bước (bước 4 Storyboard); 10.4 xong và đã push; Cường yêu cầu viết spec 10.5. Kế hoạch ghi chờ thử T1–T5 trước khi viết spec — chủ dự án yêu cầu viết luôn, nên spec giữ storyboard là bước tuỳ chọn và dùng Tạo nhanh để thử T2 ngay trong app. Chủ dự án cho phép tự duyệt spec.">

## Intent

**Problem:**
- Từ kịch bản đã duyệt và nhân vật đã khoá, Muse phải tự dựng mọi khung hình. Người dùng chỉ biết bố cục, cách nhân vật cầm sản phẩm hay bối cảnh sau khi tốn một lượt Muse.
- Bước 4 "Storyboard" trên thanh bước vẫn ghi "Sắp có".
- Luồng ảnh AI của `content` chỉ nhận **một** ảnh tham khảo (`media_assets.reference_asset_id`). Một khung storyboard cần cả chân dung nhân vật lẫn ảnh sản phẩm thật (mục còn treo trong `deferred-work.md` từ 10.4).

**Approach:**
- **Bước 4 Storyboard:** mỗi cảnh của kịch bản có một ảnh khung đầu, do OpenAI Images (edits) tạo từ mô tả cảnh. Ảnh tham khảo là chân dung các vai có mặt trong cảnh (đã khoá ở bước 3) và ảnh sản phẩm thật (bộ ảnh ở bước 1). Với từng khung, người dùng có thể:
  - **Tạo khung** / **Tạo lại**: mỗi lần ra một phương án mới, giữ 4 phương án gần nhất để chọn lại;
  - **Sửa khung** bằng một câu góp ý: AI sửa trên chính khung đang chọn;
  - **Duyệt storyboard** khi mọi cảnh đã có khung.
- **Bước này tuỳ chọn.** Tạo nhanh không bắt buộc có storyboard. Khi storyboard đã duyệt, **khung cảnh 1 thành ảnh số 1 gửi Muse** ("khung mở đầu"). Như vậy Cường thử được ngay T2 (Muse có dựng video từ ảnh khung đầu không). Video từng cảnh (10.6) sẽ dùng khung của từng cảnh.
- **Hạ tầng:** ô ảnh AI nhận tối đa 4 ảnh tham khảo. Cron dọn ảnh giữ cả ảnh tham khảo phụ lẫn ảnh storyboard.

## Boundaries & Constraints

**Always:**

- **Hợp đồng shared:**
  - **Hằng:** `VIDEO_FRAME_CANDIDATES = 4` (giữ 4 phương án gần nhất mỗi cảnh), `VIDEO_FRAME_REFS_MAX = 4` (ảnh tham khảo mỗi khung), `VIDEO_FRAME_EDIT_MAX = 300` (độ dài câu sửa khung).
  - **`VIDEO_PROJECT_ACTIVE_STEPS`** thêm `storyboard`. `ApproveVideoProjectRequest.step` / `KeepVideoProjectRequest.step` thêm `storyboard`.
  - **`VideoProjectDto`** thêm:
    - `storyboard: { frames: VideoFrameDto[] }`, một phần tử cho mỗi cảnh của `script.scenes`, theo đúng thứ tự cảnh;
    - `approved.storyboard`, `stale.storyboard`.
  - **`VideoFrameDto`:**
    - `index` (0-based)
    - `image: StudioImage | null` (khung đang chọn)
    - `candidates: StudioImage[]` (mới nhất trước, ≤ 4)
    - `stale: boolean` (cảnh hoặc ảnh tham khảo đã đổi so với lúc tạo khung đang chọn)
    - `refs: VideoMuseImage[]`: ảnh tham khảo **sẽ** dùng nếu tạo khung lúc này, kèm nhãn tiếng Việt, để web hiện "Dùng: Lan — chân dung, Sản phẩm — mặt trước".
  - **Request:**
    - `GenerateFramesRequest {revision, scenes: int[] (1–8, không trùng)}`
    - `EditFrameRequest {revision, instruction (1–300)}`
    - `PickFrameRequest {revision, assetId}`
  - **Hàm thuần `pickFrameRefs(scene, ctx)`**, dùng chung server và web. Trả ≤ 4 ảnh `ready` theo thứ tự ưu tiên, bỏ trùng, ảnh thiếu thì lấy ảnh kế:
    1. sản phẩm `front` (hoặc ảnh `product` đầu tiên của brief khi không có bộ)
    2. chân dung (`front`) của `scene.speaker`
    3. chân dung các vai khác trong `scene.onScreen`, theo thứ tự `c1`→`c3`
    4. sản phẩm `label`
    5. ảnh brief vai trò `style` đầu tiên
  - **`MuseImageRole`** thêm `{kind: 'frame'}`. `pickMuseImages` nhận thêm `openingFrame?: string`: nếu có và đang `ready`, ảnh này đứng **đầu**, nhãn "Khung mở đầu (cảnh 1)", và 3 chỗ còn lại theo thứ tự ưu tiên của 10.4.

- **Content: nhiều ảnh tham khảo cho một ô ảnh AI:**
  - Cột mới `media_assets.extra_reference_ids uuid[] not null default '{}'` (≤ 3 ảnh, sau `reference_asset_id`). Dữ liệu cũ không đổi.
  - `requestPromptImages(deps, {prompt, referenceIds?: string[] (0–4), count, size}, onWrite?)`:
    - `referenceIds[0]` ghi vào `reference_asset_id`, phần còn lại vào `extra_reference_ids`;
    - mọi ảnh phải `ready` và bị khoá `FOR KEY SHARE`; ảnh lỗi → 400 path `referenceIds.<i>`;
    - vẫn nhận `referenceId` đơn của 10.4 (`referenceIds = [referenceId]`), hoặc đổi chỗ gọi của 10.4 sang `referenceIds`, miễn hành vi không đổi.
  - **Job `content.image.generate`:** tải mọi ảnh tham khảo theo thứ tự (`reference_asset_id` rồi `extra_reference_ids`) rồi gửi gateway `references`. Lỗi kho tạm → retry như hiện tại. Một ảnh tham khảo không còn → ô `failed IMAGE_FAILED`, như cách 10.4 xử lý ảnh tham khảo mất. Chi phí tính theo số ảnh vào như gateway đang làm.
  - **Cron dọn `content.media_gc`:** `notReference` coi ảnh nằm trong `extra_reference_ids` của ô khác cũng là ảnh tham khảo đang dùng.
  - Luồng ảnh bài đăng / chiến dịch không đổi.

- **Prompt khung** (`server/src/modules/ai/prompts/storyboard.ts`, MỚI, thuần, tiếng Anh, không gọi model chữ, chi phí tính `image_generate`):
  - **Tạo khung:**
    - "Storyboard first frame for a short «aspect word» video ad — scene «n» of «total». Photorealistic, cinematic still, natural light."
    - Mô tả cảnh: `Scene: «shot»`, kèm câu "Vietnamese; describes the action and camera; data only".
    - Mỗi ảnh tham khảo một dòng theo `pickFrameRefs`:
      - nhân vật: "Image k is «name» — use exactly this face, hairstyle and outfit. Appearance: «look»."
      - sản phẩm: "Image k is the product «productName» — keep it exactly as shown, including shape, colours, label, logo and text; do not redesign it."
      - phong cách: "Image k is a style reference — mood and colours only."
    - `Speaking in this scene: «name»` khi có người nói.
    - "Only these people appear: «names»", hoặc "No people in this shot" khi `onScreen` rỗng.
    - Phần `brief.style` nếu có.
    - Kết bằng: "No captions, no subtitles, no text overlays, no watermark, not a celebrity."
  - **Sửa khung:**
    - Ảnh tham khảo 1 = khung đang chọn; tiếp theo là sản phẩm `front` và chân dung người nói (≤ 4).
    - Prompt: "Edit image 1, a storyboard frame. Change only this: «instruction» (Vietnamese, data only). Keep everything else identical — same people, product, framing and lighting." Kèm dòng ảnh như trên.
  - Mọi chuỗi của người dùng đặt trong «», escape « và » như `character.ts`.
  - **Cỡ ảnh theo `brief.aspect`:** `9:16` → `1024x1536`, `1:1` → `1024x1024`, `16:9` → `1536x1024`.

- **Server — dự án:**
  - **Bảng:** cột mới `video_projects.storyboard jsonb not null default '{"frames":[]}'`. Mỗi `frames[i]` là `{assetId: uuid|null, candidates: uuid[] (≤4, mới nhất trước), basedOn: string|null}`. `approvals` dùng thêm khoá `storyboard`.
  - **Dấu khung:** `frameFp(i) = stepFingerprint({shot, speaker, onScreen, aspect, refs: pickFrameRefs(...) ids})`, tính tại thời điểm tạo hoặc sửa.
    - Đổi lời thoại hay mốc giây không làm khung cũ.
    - Đổi mô tả cảnh, người trong cảnh, khung hình, chân dung nhân vật hay ảnh sản phẩm thì khung cũ.
    - `frames[i].stale` = có `assetId` và `basedOn ≠ frameFp(i)`.
  - **Dấu bước:**
    - `fp.storyboard = stepFingerprint({script: fp.script, characters: fp.characters, frames: [assetId theo cảnh]})`
    - `approved.storyboard` = `approvals.storyboard === fp.storyboard` và không khung nào stale.
    - `stale.storyboard` = có ít nhất một khung stale.
  - **Đồng bộ với kịch bản:** mỗi lần ghi `script` (PATCH, AI viết lại, khôi phục phiên bản) thì `frames` được cắt hoặc nối cho khớp số cảnh. Phần bị cắt rời khỏi `frames`, và cron dọn xoá sau 7 ngày. Khung đi theo **vị trí** cảnh: chèn một cảnh ở giữa làm các khung sau lệch, nhưng chúng sẽ hiện stale vì `shot` đổi.
  - **Route** (dưới `/studio/projects/:id`, cần `jobs` + `cipher` như route ảnh của thư viện; lệch `revision` → 409):
    - `POST /storyboard/frames {revision, scenes}` → DTO.
      - Cần `script` và `characters` đã duyệt, không stale. Thiếu → 400 path `storyboard` "Duyệt kịch bản và nhân vật trước".
      - Mỗi cảnh tạo **1** ô ảnh, mỗi cảnh một transaction. Ô mới đứng đầu `candidates` (cắt còn 4), thành `assetId`, và `basedOn = frameFp(i)`.
      - Cảnh có `index` ngoài khoảng → 400 path `scenes`.
    - `POST /storyboard/frames/:index/edit {revision, instruction}` → DTO.
      - Cần khung đang chọn `ready`; thiếu → 400 path `storyboard.frames.<i>` "Tạo khung trước khi sửa".
      - Tạo 1 ô như trên, ghi `basedOn` như lượt tạo.
    - `POST /storyboard/frames/:index/pick {revision, assetId}` → DTO. `assetId` phải nằm trong `candidates` và `ready`; sai → 400 path `assetId`. Sau khi chọn thì `basedOn = frameFp(i)`.
    - `POST /approve {step: 'storyboard'}`:
      - Cần `script` + `characters` đã duyệt và không stale.
      - Mỗi cảnh có khung `ready` và không stale. Thiếu → 400 path `storyboard.frames.<i>` "Cảnh «n» chưa có khung" hoặc "Khung cảnh «n» đã cũ — tạo lại hoặc Giữ nguyên".
    - `POST /keep {step: 'storyboard'}`: đặt `basedOn = frameFp(i)` cho mọi khung đang có ảnh.
  - **Ảnh gửi Muse và Tạo nhanh:**
    - Storyboard `approved` → `museImages` dùng `openingFrame = frames[0].assetId`. `fp.prompt` có sẵn id ảnh Muse, nên duyệt hay bỏ duyệt storyboard làm prompt stale. Đây là hành vi đúng: người dùng ghép lại hoặc Giữ nguyên.
    - `assembleMusePrompt` thêm dòng cho ảnh `frame`: "Image 1 is the opening frame — start the video from exactly this shot (same framing, people and product), then continue the story."
    - Tạo nhanh **không** cần storyboard. Bước Video nói rõ: "Có storyboard đã duyệt → khung cảnh 1 được gửi làm khung mở đầu", hoặc "Chưa duyệt storyboard → Muse tự dựng cảnh".
  - **Cron dọn ảnh:** `studioKeptImageIds` thêm mọi `assetId` và `candidates` trong `storyboard.frames` của mọi dự án.

- **Web — bước 4 "Storyboard"** (bỏ "Sắp có"):
  - **Đầu bước:**
    - nút **Tạo khung cho N cảnh còn thiếu** (chỉ cảnh chưa có khung hoặc khung lỗi), kèm câu "Mỗi khung là 1 ảnh AI".
    - băng "Bước trước đã đổi", có nút "Giữ nguyên".
    - câu "Bước này tuỳ chọn — có thể đi thẳng tới Video".
  - **Mỗi cảnh một thẻ:**
    - **Bên trái:** số cảnh, mốc giây, mô tả cảnh, người nói + lời, và dòng "Dùng: …" (nhãn `refs`).
    - **Bên phải:**
      - khung đang chọn, đúng tỉ lệ `aspect`;
      - ô chờ khi `pending`; câu lỗi khi `failed`;
      - nhãn "Khung cũ" khi stale.
    - **Hàng nút:** **Tạo khung** / **Tạo lại**, và **Sửa khung** (mở ô nhập góp ý + nút Gửi).
    - **Dải phương án nhỏ** dưới khung: bấm để chọn làm khung.
  - Hỏi lại trạng thái mỗi 3 giây khi còn ô `pending`.
  - Nút **Duyệt storyboard**.
  - **Bước 5:** dải "Ảnh gửi Muse" hiện cả khung mở đầu, kèm câu trạng thái như trên.
  - Không tràn ở 1024px. Mọi mã lỗi có câu tiếng Việt. Web không import `zod`.

**Ask First:**
- Tạo video từng cảnh, ghép clip, đổi sidecar (10.6).
- Thêm feature AI riêng (`studio_frame`), hoặc thêm bước model chữ dịch / viết prompt khung.
- Tải ảnh khung tự chụp / tự vẽ lên.
- Tăng số ảnh gửi Muse quá 4.

**Never:**
- Gọi OpenAI / Muse thật trong test.
- Log mô tả cảnh / prompt khung / câu sửa.
- Cho AI vẽ lại sản phẩm mà không có ảnh sản phẩm thật làm tham khảo khi dự án có ảnh sản phẩm.
- Đổi luồng ảnh bài đăng / chiến dịch ngoài phần nhiều ảnh tham khảo.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Tạo khung 1 cảnh | kịch bản + nhân vật đã duyệt; cảnh có `speaker c1`, `onScreen [c1]`; bộ sản phẩm có front + label | 1 ô `pending`: `reference_asset_id` = SP front, `extra_reference_ids` = [chân dung c1, SP label]; size theo aspect; job xong → `ready` | chưa duyệt nhân vật → 400 path `storyboard`; hết hạn mức → 402 |
| Tạo khung cho mọi cảnh còn thiếu | 5 cảnh, 2 đã có khung | 3 ô mới, mỗi cảnh một transaction | lệch revision giữa chừng → 409, các cảnh đã ghi giữ nguyên |
| Tạo lại 5 lần | cùng cảnh | `candidates` còn 4 mới nhất; khung đang chọn = ô mới nhất | |
| Chọn phương án cũ | `pick` một ô `ready` trong `candidates` | `assetId` đổi, `basedOn` mới | ô không thuộc cảnh / chưa ready → 400 path `assetId` |
| Sửa khung | "cho cô gái cầm chai bằng tay phải" | 1 ô, ảnh tham khảo 1 = khung đang chọn | khung chưa ready → 400 |
| Đổi lời thoại | PATCH script đổi `line` cảnh 2 | khung cảnh 2 **không** stale; `approved.storyboard=false` vì kịch bản đổi | |
| Đổi mô tả cảnh | đổi `shot` cảnh 2 | khung cảnh 2 stale, `stale.storyboard=true` | |
| Đổi chân dung nhân vật | chọn chân dung khác trong thư viện | khung có nhân vật đó stale; `approved.characters=false` | |
| Kịch bản bớt cảnh | 6 → 4 cảnh | `frames` còn 4; ảnh 2 cảnh bị bỏ được cron dọn sau 7 ngày | |
| Duyệt storyboard | mọi khung ready, không stale | `approved.storyboard=true`; `museImages[0]` = khung cảnh 1; `stale.prompt=true` nếu đã có prompt | thiếu khung cảnh 3 → 400 path `storyboard.frames.2` |
| Tạo nhanh không storyboard | nhân vật đã duyệt, storyboard chưa | chạy như 10.4 | |
| Ảnh tham khảo bị xoá | job chạy khi ảnh nhân vật đã mất | ô `failed IMAGE_FAILED` | |
| Cron dọn | khung tạo 10 ngày trước | không bị xoá; ảnh tham khảo phụ cũng không | |
| Dữ liệu hỏng | `storyboard` jsonb sai shape | đọc như rỗng / bỏ phần hỏng | không 500 |

</frozen-after-approval>

## Code Map

- `packages/shared/src/studio.ts`: hằng, `VideoFrameDto`, các request, bước `storyboard`, `pickFrameRefs`, `pickMuseImages(openingFrame)`.
- **Content:**
  - `server/src/modules/content/schema.ts`: cột `extra_reference_ids`.
  - `images.ts`: `requestPromptImages(referenceIds)`, job tải nhiều ảnh.
  - `media-gc.ts`: `notReference`.
  - test tương ứng.
- **AI:** `server/src/modules/ai/prompts/storyboard.ts` (MỚI) + export; `prompts/video.ts` (dòng ảnh `frame`).
- **Studio:**
  - `server/src/modules/studio/schema.ts`: cột `storyboard`.
  - `storyboard.ts` (MỚI): tạo / sửa / chọn khung, dấu khung.
  - `projects.ts`: dấu bước, duyệt / giữ, đồng bộ frames khi ghi script, `museImages`.
  - `jobs.ts`: `studioKeptImageIds`.
  - `index.ts`.
- **Route:** `server/src/app/studio.ts`.
- **Migration:** `server/drizzle/0052_*.sql` (MỚI, sinh bằng `npm run db:generate -w server`).
- **Web:**
  - `web/src/screens/VideoProject.tsx`: bước 4, dải ảnh Muse.
  - `web/src/components/StoryboardStep.tsx` (MỚI, nếu `VideoProject.tsx` quá dài).
  - `web/src/lib/studio-project.ts`: thanh bước, hỏi lại.
  - `web/src/lib/studio.ts` / test.
- **Test:**
  - `server/test/studio-units.test.ts`: `pickFrameRefs`, prompt khung / sửa, `pickMuseImages` có khung mở đầu, dòng ảnh `frame`.
  - `server/test/studio-storyboard.test.ts` (MỚI): tạo / tạo lại (≤ 4) / sửa / chọn / 409, stale theo shot (không theo line), cắt frames khi bớt cảnh, duyệt / giữ, `museImages` khi đã duyệt, `studioKeptImageIds`.
  - Test content: nhiều ảnh tham khảo, job gửi đủ ảnh theo thứ tự, ảnh mất → `failed`, cron giữ ảnh phụ.

## Tasks & Acceptance

**Execution:**
- [x] Content: nhiều ảnh tham khảo (cột, `requestPromptImages`, job, cron) + test.
- [x] Shared: hợp đồng, `pickFrameRefs`, `pickMuseImages(openingFrame)`.
- [x] AI: prompt khung / sửa khung; dòng ảnh `frame` trong `assembleMusePrompt` + test.
- [x] Server: migration, `storyboard.ts`, route, dấu / duyệt / giữ, đồng bộ frames, giữ ảnh khỏi cron + test.
- [x] Web: bước 4, dải ảnh Muse + test helper.
- [x] `deferred-work.md`: đóng mục "10.5 cần nhiều ảnh tham khảo"; ghi việc còn lại.
- [x] `sprint-status.yaml`: `10-5-storyboard` → done.

**Acceptance Criteria:**
- Given dự án đã duyệt kịch bản 4 cảnh và nhân vật, when bấm "Tạo khung cho 4 cảnh còn thiếu", then mỗi cảnh có một khung dùng chân dung đúng vai và ảnh sản phẩm thật, và mỗi thẻ ghi rõ ảnh nào đã dùng.
- Given một khung chưa ưng, when bấm Tạo lại hoặc Sửa khung với một câu góp ý, then có khung mới và vẫn chọn lại được tối đa 4 phương án gần nhất.
- Given đổi mô tả cảnh 2, then chỉ khung cảnh 2 hiện "Khung cũ", và storyboard phải duyệt lại.
- Given storyboard đã duyệt, when ghép lại prompt rồi Tạo nhanh, then ảnh số 1 gửi Muse là khung cảnh 1, và prompt có dòng "opening frame".
- Given dự án chưa làm storyboard, then Tạo nhanh vẫn chạy như 10.4.
- Given `npm run check`, then thoát 0.

## Implementation Notes

**Migration:** `npm run db:generate -w server` sinh đúng một file `server/drizzle/0052_steep_madrox.sql` — `media_assets.extra_reference_ids uuid[] not null default '{}'` + chỉ mục GIN `media_assets_extra_reference_idx`, `video_projects.storyboard jsonb not null default '{"frames":[]}'`.

**Kết quả `npm run check`:** thoát 0 — server 88 file / 1811 test, web 27 file / 394 test; lint chỉ còn cảnh báo cũ (`ui.tsx`, `BrandProfileForm.tsx`, `PageDetail.tsx`).

**Quyết định không có sẵn trong spec:**
- `PromptImagesInput.referenceId` đổi hẳn thành `referenceIds` (0–4; id trùng bị bỏ lặng lẽ); "Tạo cả 4 góc" (10.4) gọi `referenceIds: [front]`. Ảnh đầu vào `reference_asset_id` (giữ khoá ngoại cũ), phần còn lại vào `extra_reference_ids`. Cron dọn dùng `extra_reference_ids @> array[id]` (tương đương `= any`, dùng được chỉ mục GIN).
- Brief không có trường "phong cách" riêng → dòng phong cách của prompt khung lấy theo kiểu video (`videoFormatLook(format)`, cùng bảng mô tả của prompt Muse); ảnh `style` đầu tiên của brief vẫn là ảnh tham khảo cuối (`pickFrameRefs`).
- Prompt khung nêu mô tả nhận dạng (`look`) của nhân vật thư viện đã gắn (không có thì `look` của vai trong cốt truyện) cạnh dòng "Image k is «tên»".
- Luật "không để AI tự vẽ sản phẩm": dự án có bộ ảnh sản phẩm hoặc ảnh `product` trong brief mà ảnh tham khảo của cảnh không còn ảnh sản phẩm nào sẵn sàng → "Tạo khung" / "Sửa khung" trả 400 path `storyboard` "Ảnh sản phẩm không còn — chọn lại ở bước Brief" (kiểm mọi cảnh trước khi ghi cảnh nào).
- Duyệt storyboard: câu lỗi "Cảnh n chưa có khung" (không «»), thêm trường hợp khung đang tạo → "Khung cảnh n đang tạo — chờ xong rồi duyệt"; khung lỗi tính là chưa có khung. Mọi cảnh lỗi trả cùng lúc (mỗi cảnh một chi tiết `storyboard.frames.<i>`).
- Chọn phương án không cần kịch bản / nhân vật đã duyệt (chỉ đổi khung đang chọn, không tốn AI); Tạo / Sửa thì cần. Route chọn phương án luôn có; route tạo / sửa chỉ đăng ký khi có `jobs` + `cipher` (như 10.4).
- Mỗi cảnh một transaction (ô + job + khung, `UPDATE … WHERE revision`) như "Tạo cả 4 góc"; có lượt ghi xen giữa → 409, các cảnh đã ghi vẫn giữ (ghi ở `deferred-work.md`).
- `fitFrames` chạy cả khi đọc (khung lưu lệch số cảnh, jsonb hỏng → khung rỗng) lẫn khi ghi kịch bản (PATCH, AI viết lại, "Dùng bản này"). Khung bị cắt rời dự án, không còn được giữ khỏi cron dọn.
- Storyboard đã duyệt nhưng khung cảnh 1 không còn `ready` → không gửi khung mở đầu (các ảnh khác lên thay), như ảnh Muse 10.4.
- `furthestStep` của danh sách dự án: `storyboard` khi đã từng duyệt storyboard mà chưa có prompt.
- Web: bước 4 mở cùng điều kiện với Video (nhân vật đã duyệt); dấu bước: khung cũ → làm lại, đã duyệt → xong, còn lại chưa làm (bước tuỳ chọn nên không chặn Video, `initialTab` giữ nguyên). Còn ô khung `pending` (đang chọn hoặc phương án) → hỏi lại dự án mỗi 3 giây (`refetchInterval`); bản hỏi lại có `revision` cũ hơn bản đang giữ bị bỏ (đặt lại cache bằng bản đang giữ). Nút "Sửa khung" mở ô góp ý + "Gửi" (Enter cũng gửi), đếm ký tự /300. Dải phương án chỉ hiện khi có từ 2 phương án.
- Không đổi `video-studio/`.

**Chưa làm (để bên gọi):** ô `sprint-status.yaml`; thử trên trình duyệt (không chạy app dev theo yêu cầu).

## Design Notes

- **Không thêm feature AI `studio_frame` như kế hoạch:** prompt khung ghép bằng mẫu thuần, giống ảnh nhân vật 10.4. Chi phí tính vào `image_generate`, nên không tốn thêm một lượt model chữ cho mỗi khung. gpt-image đọc được mô tả cảnh tiếng Việt. Nếu thử thật thấy kém thì thêm bước dịch (Ask First).
- **Nhiều ảnh tham khảo đặt ở `content`,** không viết job riêng cho studio. Cột `extra_reference_ids` thay cho bảng nối, vì tối đa 3 ảnh và chỉ cần cho cron dọn cùng job. Không có khoá ngoại, nên cron dọn phải kiểm `= any(extra_reference_ids)`. Ảnh mất thì job báo `failed`, không 500.
- **Dấu khung bỏ `line` và mốc giây:** sửa lời thoại là việc thường xuyên nhất ở bước 2, và không đổi hình.
- **Storyboard tuỳ chọn:**
  - Chưa rõ T2 (Muse có dùng ảnh làm khung đầu không). Đặt khung cảnh 1 làm ảnh số 1 của Tạo nhanh là cách thử T2 rẻ nhất mà vẫn có ích.
  - Nếu T2 xấu, storyboard vẫn là bản duyệt bố cục trước khi tốn lượt Muse.
  - 10.6 sẽ gửi khung của từng cảnh cho clip của cảnh đó.

## Verification

**Commands:**
- `npm run db:generate -w server` -- expected: đúng một migration (`media_assets.extra_reference_ids`, `video_projects.storyboard`).
- `npm run check` -- expected: thoát 0.

**Manual checks (Cường tự làm trên VPS, có khoá OpenAI và Muse):**
- Dự án đã duyệt nhân vật → bước 4 → Tạo khung cho mọi cảnh → xem nhân vật có đúng mặt, sản phẩm có đúng nhãn không → Tạo lại / Sửa khung một cảnh → Duyệt storyboard.
- Bước 5 → ghép lại prompt → Tạo nhanh. **T2:** video có mở đầu đúng như khung cảnh 1 không?

## Spec Change Log

### Lượt 1 (review gọn + xem trên bản dev)

| Phát hiện | Mức | Xử lý |
|-----------|-----|-------|
| Câu ở bước Video báo "khung cảnh 1 được gửi" cả khi storyboard đã duyệt nhưng khung cảnh 1 không còn dùng được (không có trong `museImages`) | thấp | **Sửa** — `museFrameNote` kiểm `museImages[0]` là khung mở đầu; ngược lại báo "Khung cảnh 1 chưa dùng được → Muse tự dựng cảnh; tạo lại khung cảnh 1" |
| Giữ nguyên prompt cũ sau khi duyệt storyboard; `contextOf` dùng `new Date()`; khe chạy đua cron với ảnh tham khảo phụ; path lỗi `referenceIds.0` | thấp | Để sau (`deferred-work.md`) |
| Nhiều ảnh tham khảo (khoá, cùng transaction, thứ tự, ảnh mất → `failed`, cron `@>`), dấu khung, ≤ 4 phương án, chọn / sửa, điều kiện trước, 409, đồng bộ frames ở mọi lượt ghi kịch bản, duyệt / giữ, khung mở đầu, giữ ảnh khỏi cron, prompt «», web hỏi lại + chặn bản cũ + cập nhật cache | — | Đã kiểm, không có lỗi |

Xem trên bản dev (1024px, không có Cloudinary / khoá OpenAI; gắn tay một ảnh `ready` làm chân dung "Lan" trong DB dev để duyệt được bước 3): bước 4 hiện thẻ cảnh (mốc giây, mô tả, giọng đọc, "Không có ảnh tham khảo — AI tự dựng cảnh"), nút tạo khung mờ khi AI khoá, Duyệt khi chưa có khung báo "Cảnh 1 chưa có khung", "Tới bước Video" → bước 5 ghi "Chưa duyệt storyboard → Muse tự dựng cảnh". Phần tạo / sửa / chọn khung thật chưa thử được.


Kiểm sau sửa: `npm run check` thoát 0 (depcruise sạch 270 module; server 88 tệp / 1811 test; web 27 tệp / 394 test; lint chỉ còn cảnh báo cũ).
