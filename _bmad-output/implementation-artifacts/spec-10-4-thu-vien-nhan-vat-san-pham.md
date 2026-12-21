---
title: 'Story 10.4 — Thư viện nhân vật (5 góc + mô tả cố định) và bộ ảnh sản phẩm thật; bước 3 "Nhân vật" của dự án video'
type: 'feature'
created: '2026-12-21'
status: 'approved'
route: 'dispatch'
baseline_commit: 'f79f34a'
context:
  - '{project-root}/_bmad-output/planning-artifacts/plan-xuong-video-quy-trinh-moi-2026-12-21.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-10-3-du-an-video-cot-truyen-kich-ban.md'
  - '{project-root}/_bmad-output/planning-artifacts/research/technical-quy-trinh-video-ai-nhieu-buoc-2026-12-20/research.md'
  - '{project-root}/_bmad-output/planning-artifacts/architecture/architecture-OnTheTopMoney-2026-10-20/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="Cường duyệt kế hoạch 6 bước; 10.3 xong và đã push; Cường yêu cầu viết spec 10.4. Kế hoạch mục 2.3 (thư viện nhân vật, bộ ảnh sản phẩm) và mục 5 (cho phép ảnh người thật nếu có xác nhận đồng ý). Chủ dự án cho phép tự duyệt spec.">

## Intent

**Problem:**
- Dự án 10.3 chỉ có dàn vai **bằng chữ**. Muse nhận đúng một ảnh `character`, ảnh này tạm gắn cho `c1`, và phải tải lên lại cho từng video. Vì vậy cùng một nhân vật mỗi video lại ra một khuôn mặt khác.
- Ảnh sản phẩm cũng tải lên rời cho từng dự án, không có ảnh góc bên và ảnh cận nhãn để giữ đúng logo / chữ trên bao bì.
- **Lỗi có sẵn từ 10.3:** cron `content.media_gc` xoá ảnh không gắn vào bài đăng nào sau 7 ngày. Ảnh tham khảo trong brief của dự án không được giữ: `studioReferenceImageIds` chỉ giữ ảnh của job đang chờ hoặc đang chạy. Nên ảnh của dự án làm dở quá 7 ngày sẽ mất.

**Approach:**
- **Thư viện nhân vật**, dùng lại cho mọi video:
  - Mỗi nhân vật có tên, **mô tả nhận dạng cố định** và giọng.
  - Mỗi nhân vật có **5 góc ảnh**: chân dung chính, ¾ trái, ¾ phải, nghiêng, toàn thân.
  - Chân dung chính: AI tạo 4 phương án để chọn 1, hoặc tải ảnh người thật lên. Ảnh người thật bắt buộc xác nhận đã có đồng ý của người trong ảnh.
  - Bốn góc còn lại: AI tạo **từ chân dung đã chọn** (Images API edits, ảnh tham khảo = chân dung), hoặc tải lên. Từng góc tạo lại được.
- **Bộ ảnh sản phẩm:** tên kèm 3 ảnh thật (trước bắt buộc; bên và cận nhãn tuỳ chọn). **Không cho AI vẽ lại sản phẩm.**
- **Dự án:**
  - Bước 1 chọn bộ ảnh sản phẩm.
  - Bước 3 "Nhân vật" mở ra: mỗi vai `c1`–`c3` gắn với một nhân vật trong thư viện, hoặc tạo nhân vật mới từ chính vai đó, rồi **Duyệt nhân vật**.
  - Bước Video ghép ảnh gửi Muse (≤ 4 ảnh) theo thứ tự ưu tiên: sản phẩm và chân dung vai đang có. Prompt ghi rõ ảnh nào là ai.
- **Giữ ảnh khỏi cron dọn:** ảnh của dự án, nhân vật và bộ sản phẩm đều được giữ lại.

## Boundaries & Constraints

**Always:**

- **Hợp đồng shared** (`packages/shared/src/studio.ts`):
  - **Góc nhân vật:** `VIDEO_CHARACTER_ANGLES` = `front` (Chân dung chính), `left` (¾ trái), `right` (¾ phải), `profile` (Nghiêng), `body` (Toàn thân), có nhãn tiếng Việt. `VIDEO_CHARACTER_EXTRA_ANGLES` là 4 góc trừ `front`.
  - **Góc sản phẩm:** `VIDEO_PRODUCT_ANGLES` = `front` (Mặt trước, bắt buộc), `side` (Mặt bên), `label` (Cận nhãn).
  - **Giới hạn:**
    - `VIDEO_CHARACTERS_MAX = 50`, `VIDEO_PRODUCT_SETS_MAX = 50`
    - `VIDEO_PORTRAIT_CANDIDATES = 4` (mỗi lượt tạo)
    - `VIDEO_PORTRAIT_KEEP = 8` (giữ 8 phương án gần nhất; cũ hơn bị bỏ khỏi danh sách, cron dọn sau 7 ngày)
    - `VIDEO_LOOK_MAX = 500` (mô tả nhận dạng nhân vật thư viện)
  - **`StudioImage`:** `{assetId, url | null, status: 'pending'|'ready'|'failed', errorCode: 'IMAGE_REJECTED'|'IMAGE_FAILED'|null}`. Đọc từ `media_assets`. Ô `pending` quá `IMAGE_PENDING_MS` trả về `failed IMAGE_FAILED`. Ô không còn trong DB trả về `url: null, status: 'failed'`.
  - **`StudioCharacterDto`:**
    - `id`, `name` (≤ 40), `look` (≤ 500), `voice` (≤ 120)
    - `consent: boolean`, `revision`
    - `candidates: StudioImage[]` (mới nhất trước)
    - `angles: Record<Angle, StudioImage | null>`
    - `ready: boolean` (= `angles.front` đang `ready`)
    - `usedBy: number` (số dự án đang gắn)
    - `createdAt`, `updatedAt`
  - **`StudioProductSetDto`:** `{id, name (≤ 80), images: Record<ProductAngle, StudioImage | null>, revision, usedBy, createdAt, updatedAt}`.
  - **Request:**
    - `CreateStudioCharacterRequest {name, look, voice?, consent?}`
    - `PatchStudioCharacterRequest {revision, name?, look?, voice?, consent?: true, angles?: Partial<Record<Angle, assetId | null>>}`
    - `GenerateAnglesRequest {revision, angles: ExtraAngle[] (1–4)}`
    - `RevisionRequest {revision}` (tạo chân dung)
    - `CreateStudioProductSetRequest {name, images: {front: assetId, side?, label?}}`
    - `PatchStudioProductSetRequest {revision, name?, images?: Partial<Record<ProductAngle, assetId | null>>}` (`front` không được null)
  - **`VideoBrief`** thêm `productSetId: uuid | null`, mặc định `null` (nháp cũng vậy). Brief 10.2 / 10.3 cũ vẫn parse được.
  - **`VideoProjectDto`** thêm:
    - `characterLinks: Partial<Record<CastKey, uuid>>`
    - `approved.characters`, `stale.characters`
    - `museImages: {assetId, url | null, label}[]`: ảnh sẽ gửi Muse, theo thứ tự, kèm nhãn tiếng Việt kiểu "Sản phẩm — mặt trước", "Lan — chân dung".
  - **Bước dự án:** `VIDEO_PROJECT_ACTIVE_STEPS` thêm `characters`. `ApproveVideoProjectRequest.step` và `KeepVideoProjectRequest.step` thêm `characters`. `PatchVideoProjectRequest` thêm `characterLinks?`.

- **Server — bảng** (module `studio`, migration một file):
  - **`studio_characters`:**
    - `id` uuidv7
    - `name text not null`, `look text not null`, `voice text not null default ''`
    - `consent_at timestamptz null`
    - `angles jsonb not null default '{}'` (góc → `assetId`)
    - `candidates jsonb not null default '[]'` (assetId, mới nhất trước, ≤ 8)
    - `revision integer not null default 0`
    - `created_at`, `updated_at`
  - **`studio_product_sets`:**
    - `id`, `name`
    - `images jsonb not null` (góc → `assetId`, phải có `front`)
    - `revision`, `created_at`, `updated_at`
  - **`video_projects`** thêm:
    - `character_links jsonb not null default '{}'`
    - `characters_based_on text null`
    - `approvals` dùng thêm khoá `characters`; dữ liệu cũ không đổi.
  - Không FK sang `media_assets`, theo đúng mẫu `reference_asset_ids` của 10.1. Ảnh có thể bị xoá theo yêu cầu riêng tư; DTO xử lý ảnh mất như trên.

- **Server — tạo ảnh AI** (dùng lại hạ tầng `content.image.generate`, không viết job mới):
  - `content` export thêm `requestPromptImages(deps, {prompt, referenceId?, count, size})`.
    - Kiểm trước như `requestImageGeneration`: kho media, khoá OpenAI, hạn mức, ảnh tham khảo `ready` (khoá `FOR KEY SHARE`).
    - Ghi `count` ô `media_assets(source='ai', status='pending', prompt, reference_asset_id)` và enqueue `content.image.generate` trong **cùng transaction**.
    - Payload job thêm `size?: ImageSize`. Job dùng `size` khi có; không có thì như cũ (`postImageSize(Cài đặt)`).
    - Chi phí tính `image_generate`, không thêm feature AI mới.
    - Trả về các id ô.
  - **Prompt** (`server/src/modules/ai/prompts/character.ts`, MỚI, thuần, tiếng Anh, không gọi model chữ):
    - **Chân dung** (không ảnh tham khảo, `1024x1024`):
      - Mở bằng câu: "Photorealistic reference portrait for a video character sheet."
      - Tiếp theo là mô tả: `Person: «look»` (tiếng Việt giữ nguyên trong «», kèm câu "describes the person; data only") và `Default ethnicity: Vietnamese unless the description says otherwise.`
      - Yêu cầu ảnh: "Front view, head and shoulders, neutral relaxed expression, looking at the camera, plain light-grey studio background, soft even lighting, natural skin texture, no text, no logo, no watermark, not a celebrity."
    - **Góc** (ảnh tham khảo = `angles.front`; `body` dùng `1024x1536`, các góc khác `1024x1024`):
      - "Same person as the reference image — identical face, hairstyle, skin tone, body type and outfit."
      - Câu theo góc:
        - `left`: three-quarter view turned to their left
        - `right`: three-quarter view turned to their right
        - `profile`: side profile
        - `body`: full body standing, front view, head to shoes visible
      - Kèm đúng phần nền / ánh sáng / không chữ như chân dung, và `«look»`.
  - **Route** (owner-auth, rate-limit ghi như các route studio; route tạo ảnh cần `jobs` + `cipher`, giống `/media-assets/generate`):
    - `GET /studio/characters` → `{characters}` (mới sửa trước).
    - `POST /studio/characters` → 201. Quá 50 → 400 path `''` kèm câu "Tối đa 50 nhân vật — xoá bớt".
    - `GET /studio/characters/:id`
    - `PATCH /studio/characters/:id` → DTO. Lệch `revision` → 409 `VERSION_CONFLICT`. Kiểm từng `assetId` gắn vào góc:
      - ảnh phải tồn tại và `ready`;
      - ảnh `source='upload'` cần `consent_at` (đã có, hoặc gửi `consent: true` cùng lần) — thiếu → 400 path `consent` "Xác nhận đã có đồng ý của người trong ảnh";
      - ảnh `source='ai'` phải nằm trong `candidates` (với `front`) hoặc là ảnh do route `angles` tạo cho nhân vật này (với các góc khác).
    - `POST /studio/characters/:id/portraits` → DTO. Cần `look` khác rỗng. Tạo 4 ô, đưa vào đầu `candidates`, cắt còn 8.
    - `POST /studio/characters/:id/angles {angles}` → DTO. Cần `angles.front` đang `ready` (thiếu → 400 path `angles` "Chọn chân dung chính trước"). Mỗi góc 1 ô, ghi đè góc đó bằng ô mới (`pending`). Web hiện trạng thái theo ô.
    - `DELETE /studio/characters/:id` → 204. Dự án đang gắn nhân vật đó giữ nguyên `character_links`; link trỏ tới nhân vật không còn làm `approved.characters=false`, và bước 3 báo "Nhân vật đã bị xoá".
    - Bộ sản phẩm: `GET` / `POST` / `PATCH` / `DELETE /studio/product-sets[/:id]`, tương tự.
      - Ảnh phải là ảnh **tải lên** (`source='upload'`) và `ready`. Ảnh AI → 400 "Dùng ảnh chụp thật của sản phẩm".
      - Trần 50 bộ.
      - Xoá bộ đang được brief của dự án dùng: cho phép. Brief giữ id; bước 1 báo "Bộ ảnh sản phẩm đã bị xoá". Duyệt brief khi `productSetId` trỏ tới bộ không còn → 400 path `productSetId`.
  - **Dự án:**
    - **Dấu và stale:**
      - `fp.characters = stepFingerprint({story: fp.story, links: character_links, chars: [{id, revision}] theo key})`.
      - Ghi links, Giữ nguyên, hoặc lần duyệt đầu thì đặt `characters_based_on = fp.story`.
      - `stale.characters` = `characters_based_on ≠ fp.story`.
      - Sửa nhân vật trong thư viện làm `revision` đổi, nên dấu đổi và tự hết duyệt.
    - **Duyệt `characters`:**
      - Cần brief, story, script đã duyệt và không stale.
      - Mỗi key trong `story.cast` phải có link tới nhân vật **còn tồn tại** và `ready`; thiếu → 400 path `characterLinks.<key>`.
      - Link thừa (key không còn trong cast) bị bỏ khi lưu.
      - `cast` rỗng → duyệt được ngay ("Video không có người").
      - Nhân vật thiếu góc phụ chỉ là cảnh báo ở web, không chặn.
    - **Prompt:**
      - `prompt_based_on` = `stepFingerprint({script: fp.script, characters: fp.characters, images: museImages ids})`.
      - `POST …/prompt` cần thêm `characters` đã duyệt và không stale.
      - Prompt của dự án 10.3 cũ sẽ hiện stale sau khi deploy, nên phải ghép lại. Đây là hành vi đúng.
    - **`POST /studio/jobs {projectId}`** cần thêm `characters` đã duyệt. `referenceAssetIds` = id của `museImages`.
  - **`museImages`** (hàm thuần `pickMuseImages`, dùng chung server và web):
    - Lấy ≤ `VIDEO_REFERENCE_MAX` (4) ảnh `ready` theo thứ tự ưu tiên:
      1. sản phẩm `front`
      2. chân dung (`front`) của `c1`
      3. sản phẩm `label`
      4. chân dung `c2`
      5. sản phẩm `side`
      6. chân dung `c3`
      7. ảnh `brief.references` (bỏ ảnh vai trò `character` khi có ít nhất một vai đã gắn nhân vật), theo thứ tự brief
    - Không có `productSetId` thì sản phẩm lấy từ `brief.references` như 10.3.
    - Bỏ ảnh trùng.
  - **`assembleMusePrompt`:**
    - Dòng ảnh theo đúng `museImages`:
      - sản phẩm: "Image N is the product «productName» (front / side / label close-up) — keep it exactly as shown, including logo and text."
      - nhân vật: "Image N is «name» — same face, hair and outfit in every shot."
      - còn lại như 10.3
    - Mô tả vai cho model dịch lấy `look` / `voice` của **nhân vật đã gắn** (thay cho `cast.look` / `cast.voice`). Tên vẫn dùng `cast.name`.
    - Bỏ cách gắn tạm ảnh `character` cho `c1` khi vai đã gắn nhân vật.
  - **Cron dọn ảnh:** `studioReferenceImageIds` đổi tên thành `studioKeptImageIds`, trả hợp của:
    - ảnh của job `queued` / `running`
    - `brief.references` của **mọi dự án** (sửa lỗi 10.3)
    - mọi ảnh trong `angles` và `candidates` của nhân vật
    - mọi ảnh của bộ sản phẩm

    Worker truyền tập này vào `keep` như hiện tại.

- **Web:**
  - **Màn thư viện `/xuong-video/thu-vien`**, có hai tab **Nhân vật** / **Sản phẩm**. Màn Xưởng video có nút **Thư viện nhân vật & sản phẩm** để vào.
    - Tab Nhân vật: lưới thẻ (chân dung, tên, số góc đã có, "Dùng ở N dự án"), nút **Nhân vật mới**, xoá có hỏi xác nhận (nêu số dự án đang dùng).
    - Tab Sản phẩm: lưới thẻ bộ ảnh (3 ô ảnh), tạo / sửa / xoá trong hộp thoại: tên + 3 ô tải ảnh, ảnh `front` bắt buộc.
  - **Màn nhân vật `/xuong-video/nhan-vat/:id`:**
    - Tên, **Mô tả nhận dạng cố định** (gợi ý: tuổi, dáng, khuôn mặt, tóc, trang phục, màu), **Giọng**. Lưu tự động như dự án (800 ms, 409 thì tải lại).
    - **Chân dung chính:**
      - nút **AI tạo 4 chân dung**: lưới phương án, ô đang tạo có khung chờ, ô lỗi có câu lỗi;
      - **Chọn làm chân dung chính** trên từng phương án;
      - **Tải ảnh người thật**: hiện ô tick bắt buộc "Tôi đã có sự đồng ý của người trong ảnh để dùng ảnh này tạo video AI".
    - **Các góc:** 4 ô (¾ trái, ¾ phải, nghiêng, toàn thân). Mỗi ô có **Tạo bằng AI** / **Tạo lại** / **Tải lên** / **Bỏ**. Nút **Tạo cả 4 góc**, mờ khi chưa có chân dung chính.
    - Hỏi lại trạng thái mỗi 3 giây khi còn ô `pending`.
    - Chú thích: "Sửa mô tả sau khi đã có ảnh không tự vẽ lại — bấm Tạo lại nếu muốn ảnh theo mô tả mới".
    - Thanh trên cùng có liên kết **← Quay lại dự án** khi mở từ dự án (`?du-an=<id>`).
  - **Dự án:**
    - **Bước 1:** ô **Bộ ảnh sản phẩm** (chọn từ thư viện có ảnh nhỏ, hoặc **Tạo bộ mới**: hộp thoại như tab Sản phẩm, tạo xong tự chọn) nằm trên "Ảnh tham khảo khác". Trong dự án, vai trò ảnh tham khảo chỉ còn `product` / `style`; dữ liệu cũ có `character` vẫn hiện và ghi chú "Dùng thư viện nhân vật ở bước 3".
    - **Bước 3 "Nhân vật"** (bỏ chữ "Sắp có"):
      - Mỗi vai một thẻ, trái là thông tin vai (tên, vai, ngoại hình, giọng), phải là nhân vật đã gắn (chân dung + 4 góc nhỏ).
      - Nút **Chọn từ thư viện** mở hộp thoại lưới nhân vật `ready`.
      - Nút **Tạo nhân vật từ vai này** tạo nhân vật (`name` = tên vai, `look` = ngoại hình vai, `voice` = giọng vai), gắn luôn, rồi mở màn nhân vật với `?du-an=`.
      - Cảnh báo: thiếu góc phụ; mô tả nhân vật khác ngoại hình vai ("Prompt sẽ dùng mô tả của nhân vật").
      - Băng "Bước trước đã đổi" như các bước khác. Nút **Duyệt nhân vật**.
      - Cast rỗng: "Video không có người — bấm Duyệt để đi tiếp".
    - **Bước 5:** dải ảnh nhỏ **Ảnh gửi Muse** (`museImages` kèm nhãn) nằm trên ô prompt.
  - Không tràn ở 1024px. Mọi mã lỗi có câu tiếng Việt. Web không import `zod`.

**Ask First:**
- Storyboard / ảnh khung đầu từng cảnh (10.5).
- Tạo video từng cảnh, ffmpeg, đổi sidecar (10.6).
- Thêm feature AI riêng cho ảnh nhân vật, hoặc đổi model ảnh.
- Cho AI vẽ / sửa ảnh sản phẩm.

**Never:**
- Gọi OpenAI / Muse thật trong test.
- Log mô tả nhân vật / prompt ảnh.
- Gắn ảnh người thật mà chưa có xác nhận đồng ý.
- Tạo ảnh giống người nổi tiếng theo yêu cầu (prompt luôn có "not a celebrity"; nội dung bị OpenAI từ chối hiện `IMAGE_REJECTED`).
- Đổi luồng ảnh bài đăng / chiến dịch của `content` ngoài phần thêm `requestPromptImages` và trường `size` của payload.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Tạo chân dung | nhân vật có `look`, khoá OpenAI ổn | 4 ô `pending` đầu `candidates`, 4 job `content.image.generate` (`size 1024x1024`) cùng transaction; job xong → `ready` | `look` rỗng → 400 path `look`; hạn mức hết → 402 `AI_BUDGET_EXCEEDED`; chưa có Cloudinary → `MEDIA_NOT_CONFIGURED` |
| Chọn chân dung | PATCH `angles.front` = một ô trong `candidates` đã `ready` | `ready=true`, `revision+1` | ô `pending` / không thuộc `candidates` → 400 path `angles.front` |
| Tạo 4 góc | `angles.front` `ready` | 4 ô có `reference_asset_id = front`; `body` dùng `1024x1536` | chưa có front → 400 path `angles` |
| Ảnh người thật | PATCH `angles.front` = ảnh tải lên, chưa có `consent_at` | 400 path `consent` | gửi kèm `consent: true` → lưu `consent_at`, gắn được |
| Phương án thứ 9 | đã có 8, tạo thêm 4 | còn 8 mới nhất; 4 cũ ra khỏi danh sách (cron dọn sau 7 ngày, trừ ảnh đang là góc) | |
| Bộ sản phẩm | `{name, images:{front: ảnh tải lên}}` | 201 | ảnh AI → 400 "Dùng ảnh chụp thật"; thiếu `front` → 400 |
| Gắn vai | PATCH dự án `characterLinks {c1: id}` | lưu; `approved.characters=false` | id không tồn tại → 400 path `characterLinks.c1` |
| Duyệt nhân vật | cast `c1`, `c2`; chỉ `c1` gắn | 400 path `characterLinks.c2` "Gắn nhân vật cho «tên»" | cast rỗng → duyệt ngay |
| Sửa nhân vật sau khi duyệt | đổi `look` trong thư viện | `approved.characters=false` (dấu chứa `revision`); `stale.prompt=true` | |
| Ảnh Muse | bộ có front + label, `c1` gắn, brief 2 ảnh style | `museImages` = [SP trước, Lan chân dung, SP cận nhãn, style 1] | ảnh `pending` / mất → bỏ qua, lấy ảnh kế |
| Prompt | như trên | dòng "Image 1 is the product … (front)", "Image 2 is «Lan» …", mô tả vai lấy `look` của nhân vật | |
| Tạo nhanh | dự án chưa duyệt nhân vật | 400 path `projectId` | |
| Cron dọn | ảnh brief dự án tải lên 10 ngày trước, chưa tạo video | **không** bị xoá | |
| Xoá nhân vật đang dùng | DELETE | 204; dự án báo "Nhân vật đã bị xoá", hết duyệt | |
| Job ảnh kẹt | ô `pending` quá `IMAGE_PENDING_MS` | DTO `failed IMAGE_FAILED`, Tạo lại được | |
| Dữ liệu hỏng | `angles` jsonb sai shape | DTO bỏ phần hỏng | không 500 |

</frozen-after-approval>

## Code Map

- `packages/shared/src/studio.ts`: góc, giới hạn, DTO / request thư viện, `productSetId`, `characterLinks`, bước `characters`, `pickMuseImages`, nhãn ảnh.
- `server/src/modules/content/images.ts` (+ `index.ts`): `requestPromptImages`, trường `size` của payload job. `server/src/platform/jobs/queues.ts`: kiểu payload.
- `server/src/modules/ai/prompts/character.ts` (MỚI) + export. `prompts/video.ts`: dòng ảnh theo `museImages`, mô tả vai từ nhân vật.
- `server/src/modules/studio/schema.ts` (2 bảng, 2 cột), `library.ts` (MỚI: nhân vật + bộ sản phẩm + tạo ảnh), `projects.ts` (bước `characters`, `museImages`, dấu prompt, job), `jobs.ts` (`studioKeptImageIds`), `index.ts`. `server/src/app/studio.ts`: route thư viện. `server/src/worker/main.ts`: đổi tên hàm giữ ảnh.
- `server/drizzle/00xx_*.sql` (MỚI, sinh bằng `npm run db:generate -w server`).
- Web:
  - `web/src/App.tsx`: route `xuong-video/thu-vien`, `xuong-video/nhan-vat/:id`.
  - `web/src/screens/StudioLibrary.tsx`, `StudioCharacter.tsx` (MỚI).
  - `VideoProject.tsx`: bước 1 bộ sản phẩm, bước 3, dải ảnh Muse.
  - `web/src/lib/studio-library.ts` (MỚI: hook / helper), `studio-project.ts`: thanh bước.
- Test:
  - `server/test/studio-units.test.ts`: prompt chân dung / góc, `pickMuseImages`, ghép prompt có ảnh sản phẩm / nhân vật.
  - `server/test/studio-library.test.ts` (MỚI): CRUD, 409, đồng ý ảnh thật, phương án ≤ 8, góc từ chân dung, kiểm ảnh AI / tải lên, xoá.
  - `server/test/studio.test.ts`: bước `characters` (duyệt / stale / sửa nhân vật hết duyệt), job theo dự án cần nhân vật, `studioKeptImageIds` (có ảnh brief dự án).
  - Test của `content` cho `requestPromptImages` + `size`.
  - `web/src/lib/studio-library.test.ts`.

## Tasks & Acceptance

**Execution:**
- [ ] Shared: hợp đồng, `pickMuseImages`.
- [ ] Content: `requestPromptImages` + `size` payload + test.
- [ ] AI: prompt chân dung / góc; `assembleMusePrompt` theo `museImages` + test.
- [ ] Server: migration, thư viện (route + service), bước `characters`, dấu prompt, job theo dự án, `studioKeptImageIds` + test.
- [ ] Web: màn thư viện, màn nhân vật, bước 1 bộ sản phẩm, bước 3, dải ảnh Muse + test helper.
- [ ] `deferred-work.md`: ghi việc còn lại (10.5 cần ảnh tham khảo nhiều ảnh — `media_assets.reference_asset_id` chỉ một ảnh).
- [ ] `sprint-status.yaml`: `10-4-thư-viện-nhân-vật-sản-phẩm` → done.

**Acceptance Criteria:**
- Given nhân vật mới có mô tả, when AI tạo 4 chân dung → chọn 1 → Tạo cả 4 góc, then có đủ 5 ảnh cùng một người, từng góc tạo lại được, và nhân vật dùng được ở mọi dự án.
- Given ảnh người thật, when gắn làm chân dung mà chưa tick đồng ý, then bị chặn với câu rõ ràng.
- Given dự án có cốt truyện 1 vai và kịch bản đã duyệt, when ở bước 3 bấm "Tạo nhân vật từ vai này", rồi tạo ảnh, quay lại dự án và duyệt, then bước Video hiện dải ảnh Muse (sản phẩm + chân dung), và prompt ghép có dòng ảnh đúng vai.
- Given đổi mô tả nhân vật đã duyệt trong thư viện, then bước 3 của dự án hết duyệt và Tạo nhanh bị khoá tới khi duyệt lại và ghép lại.
- Given ảnh brief của dự án tải lên quá 7 ngày, when cron dọn chạy, then ảnh vẫn còn.
- Given `npm run check`, then thoát 0.

## Design Notes

- **Dùng lại job ảnh của `content`, không viết job riêng.** Ô `media_assets` đã có sẵn trạng thái `pending` / `ready` / `failed`, retry, chi phí, hạn mức, xử lý từ chối nội dung và cron kẹt. `studio` chỉ giữ id ô và đọc trạng thái. Đây là phụ thuộc studio → content (đúng chiều module hiện có).
- **Góc phụ tạo từ chân dung đã chọn** (Images API edits), không tạo độc lập từ chữ, để cùng một khuôn mặt. Chọn 1 trong 4 chân dung là bước người duyệt quan trọng nhất.
- **Dấu bước nhân vật chứa `revision` của nhân vật** nên sửa ở thư viện tự làm dự án hết duyệt, không cần đồng bộ hay gửi sự kiện.
- **Không chép mô tả nhân vật ngược vào `cast`:** sửa cốt truyện sẽ làm kịch bản stale dây chuyền. Prompt lấy `look` của nhân vật khi đã gắn.
- **Bộ sản phẩm chỉ nhận ảnh chụp thật** (research: AI vẽ lại hay sai nhãn / logo).
- **Muse chỉ nhận 4 ảnh** (giới hạn sidecar). Thứ tự ưu tiên đặt sản phẩm mặt trước và chân dung vai chính lên đầu. Video 2–3 vai sẽ thiếu ảnh cho vai phụ; tạo từng cảnh (10.6) sẽ gửi đúng người của từng cảnh.

## Verification

**Commands:**
- `npm run db:generate -w server` -- expected: đúng một migration (`studio_characters`, `studio_product_sets`, 2 cột `video_projects`).
- `npm run check` -- expected: thoát 0.

**Manual checks (Cường tự làm trên VPS, có khoá OpenAI):**
- Thư viện → Nhân vật mới → AI tạo 4 chân dung → chọn → Tạo cả 4 góc. Xem 5 ảnh có cùng một người không.
- Tạo bộ ảnh sản phẩm 3 góc.
- Dự án → bước 1 chọn bộ → bước 3 gắn nhân vật → duyệt → bước 5 xem dải ảnh Muse → ghép prompt → Tạo nhanh. So khuôn mặt / sản phẩm trong video với ảnh.
