---
title: Kế hoạch sửa Xưởng video theo quy trình nhiều bước mới
date: 2026-12-21
status: đã duyệt 2026-12-21 (làm theo thứ tự quy trình, giữ Tạo nhanh 1 lần, lip-sync để sau)
base_commit: e21b6ae (Story 10.2 — giai đoạn A)
---

# Kế hoạch sửa Xưởng video theo quy trình mới

Chưa code. Tài liệu này để Cường duyệt hướng đi, thứ tự làm và vài điểm cần quyết.

## 1. Quy trình mới trên app

Mỗi video là một **dự án**, lưu trên server (không còn là nháp trong tab trình duyệt). Dự án có 6 bước. Bước nào cũng có nút **Duyệt**. Sửa một bước đã duyệt thì các bước sau bị đánh dấu "cần làm lại", nhưng không tự xoá.

| # | Bước | Ai làm | Người dùng duyệt / sửa gì |
|---|---|---|---|
| 1 | **Brief** | Người dùng | Chọn bộ ảnh sản phẩm thật (3 góc: trước, bên, cận nhãn), nhập idea, mô tả, ưu đãi, khung hình, thời lượng |
| 2 | **Cốt truyện → kịch bản** | OpenAI | Duyệt cốt truyện (ý chính + danh sách nhân vật đề xuất), rồi kịch bản chia cảnh 6–8 giây có lời thoại. Góp ý bằng lời ("cảnh 2 vui hơn", "bỏ giá") để AI sửa nhiều vòng, có lịch sử phiên bản. Vẫn sửa tay được. |
| 3 | **Nhân vật** | OpenAI (ảnh) | Mỗi vai trong kịch bản gán một nhân vật trong **thư viện nhân vật**, hoặc tạo mới. Nhân vật mới = chân dung chính (duyệt) → AI tạo thêm 4 góc từ chân dung đó → duyệt/tạo lại từng ảnh. Mô tả cố định và giọng được lưu, dùng lại cho mọi video. |
| 4 | **Storyboard** | OpenAI (ảnh) | Mỗi cảnh một ảnh khung đầu: nhân vật đã khoá + sản phẩm thật, theo mô tả cảnh. Duyệt hoặc tạo lại từng khung. |
| 5 | **Video từng cảnh** | Muse | Mỗi cảnh một clip 6–8 giây: ảnh khung đầu + ảnh sản phẩm thật + ảnh nhân vật + lời thoại. Kiểm tra từng clip (dấu tiếng Việt, khẩu hình, nhãn sản phẩm, tay/mặt). Clip hỏng thì tạo lại riêng clip đó. |
| 6 | **Ghép + hậu kỳ** | Phần mềm (ffmpeg) | Ghép các clip, chèn phụ đề lấy từ kịch bản, giá/logo/lời kêu gọi, nhạc nền liền mạch, nhãn "Nội dung tạo bởi AI" (bắt buộc, không tắt được). Xuất bản cuối, giữ các clip gốc. |

Các bước 2–4 dùng OpenAI qua AI gateway sẵn có, nên chi phí được tính vào ngân sách AI như các tính năng khác. Muse chỉ dùng ở bước 5.

## 2. So với code hiện tại (Story 10.2, commit e21b6ae)

### 2.1 Giữ được (dùng lại hoặc sửa nhẹ)

| Phần | Ở đâu | Dùng lại thế nào |
|---|---|---|
| Brief: tên sản phẩm, idea, kiểu video, lợi ích, ưu đãi, giọng, nhạc, khung hình, thời lượng | `packages/shared/src/studio.ts` (`VideoBrief`) | Giữ nguyên các trường. Đổi phần ảnh tham khảo (xem 2.2) |
| AI viết kịch bản có cấu trúc (`studio_script`, schema JSON) | `server/src/modules/ai/prompts/video-script.ts`, `studio/service.ts` | Giữ khung. Thêm luật mới vào prompt và thêm bước cốt truyện phía trước |
| Đếm âm tiết, ngân sách lời (`countSyllables`, `speechBudget`), `normalizeScript` | `studio.ts` | Áp cho từng cảnh: 6–8 giây ≈ 27–36 âm tiết |
| 3 phương án cảnh mở đầu | `VideoScript.hookOptions` | Giữ, cảnh mở đầu nằm trong cảnh 1 |
| Ghép prompt tiếng Anh tất định, giữ nguyên văn lời tiếng Việt | `prompts/video.ts` (`assembleMusePrompt`) | Đổi thành ghép prompt **một cảnh**. Cách giữ lời tiếng Việt và đánh dấu vai trò ảnh vẫn giữ |
| Job `studio.generate`, dọn job treo, giới hạn job đang chạy | `studio/jobs.ts` | Giữ. Mỗi job giờ là một clip của một cảnh |
| Sidecar Muse: đăng nhập OTP, `/generate`, khoá chạy 1 video một lúc, VPN Mỹ | `video-studio/`, `deploy/docker-compose.vpn.yml` | Giữ nguyên. Thêm endpoint ghép video (bước 6) |
| Thư viện video, nút Tạo lại, Dùng lại kịch bản | `web/src/screens/VideoStudio.tsx` | Giữ cho video cũ. Video mới hiện theo dự án |
| Cảnh báo "prompt cũ so với kịch bản" (`promptFingerprint`, `promptStale`) | `web/src/lib/studio.ts` | Mở rộng thành "bước sau đã cũ so với bước trước" cho cả 6 bước |
| Tạo/sửa ảnh bằng OpenAI (`generateImage`, `editImage`, có ảnh tham khảo) | `server/src/adapters/openai/index.ts` (Story 1.6, 6.6) | Dùng cho ảnh nhân vật và khung storyboard, không cần adapter mới |
| Chế độ tạo cả video bằng một prompt nhiều cảnh | Luồng 10.2 | **Đề xuất giữ** làm nút "Tạo nhanh 1 lần" ở bước 5, để so sánh và dùng khi vội |

### 2.2 Cần đổi

| Phần | Hiện tại | Đổi thành |
|---|---|---|
| Nơi lưu nháp | `sessionStorage` (mất khi đóng tab) | Bảng `video_projects` trên server: brief, cốt truyện, các phiên bản kịch bản, vai → nhân vật, storyboard, trạng thái từng bước |
| Luật cảnh | 1,5 giây trở lên, ≤ 8 cảnh, 30 giây = 5–7 cảnh, nhiều người nói chung một video | Mỗi cảnh 4–8 giây (Muse tạo tối thiểu 4 giây), nên 6–8 giây. 30 giây = 4–5 cảnh. **Mỗi cảnh đúng một người nói** (`speakerId` trỏ tới một vai) |
| Lời thoại | Tự do | Số, giá, đơn vị viết bằng chữ ("một trăm chín mươi chín nghìn đồng"). Prompt bắt AI viết vậy, form cảnh báo khi còn chữ số |
| Sửa kịch bản | Sửa tay, hoặc "Tạo lại" (viết lại từ đầu) | Thêm "AI sửa theo góp ý" (kịch bản hiện tại + góp ý → bản mới), lưu lịch sử, quay lại bản cũ được |
| Ảnh tham khảo | Tối đa 4 ảnh, gắn vai trò sản phẩm / nhân vật / phong cách, tối đa 1 nhân vật | Sản phẩm = **bộ 3 góc** có nhãn góc. Nhân vật lấy từ thư viện, không upload rời mỗi lần |
| Tạo video | Một job Muse cho cả 15–30 giây | Mỗi cảnh một job, chạy lần lượt (sidecar chỉ chạy 1 video một lúc), rồi một job ghép |
| Gửi ảnh cho Muse mỗi lần | ≤ 4 ảnh theo brief | ≤ 4 ảnh mỗi cảnh: khung storyboard + nhãn sản phẩm cận + chân dung nhân vật đang nói (+1 góc phụ nếu cần). Giới hạn 4 là của sidecar hiện tại; Muse API cho tới 20, nhưng bản Muse thường chưa thử |
| Nhạc | Muse tự làm nhạc trong từng video | Prompt từng cảnh dặn "không nhạc nền", nhạc thêm một lần ở bước ghép |
| Bảng `video_jobs` | Một dòng = một video hoàn chỉnh | Thêm `project_id`, `scene_index`, `kind` (`scene` / `compose`). Dòng cũ không có dự án vẫn hiện ở thư viện |

### 2.3 Làm mới

1. **Thư viện nhân vật** (bảng `studio_characters`):
   - tên, đoạn mô tả nhận dạng cố định, mô tả giọng;
   - 5 ảnh góc: chính diện, ¾ trái, ¾ phải, nghiêng, toàn thân;
   - nguồn: AI tạo, hoặc ảnh người thật upload (bắt tick "đã có đồng ý của người trong ảnh").
2. **Bộ ảnh sản phẩm** (bảng `studio_products`, hoặc gắn vào media sẵn có): 3 ảnh có nhãn góc, dùng lại cho nhiều video.
3. **Cốt truyện**: AI feature mới `studio_story` trả ý chính, nhịp truyện và danh sách vai (1–3 vai, mỗi vai có tính cách và giọng).
4. **Storyboard**: AI feature mới `studio_frame` dùng `editImage` (ảnh vào = chân dung nhân vật + ảnh sản phẩm trước) để tạo ảnh khung đầu từng cảnh.
5. **Ghép và hậu kỳ bằng ffmpeg trong sidecar**. Sidecar đã giữ file video, nên chỉ cần thêm ffmpeg và font tiếng Việt (Be Vietnam Pro, giấy phép OFL) vào `Dockerfile.video-studio`. Việc ghép gồm:
   - nối clip;
   - phụ đề theo thời lượng thật của từng clip;
   - chữ giá, logo, lời kêu gọi;
   - nhạc nền, tự nhỏ xuống khi có tiếng nói;
   - nhãn AI.
6. **Kiểm tra từng clip**:
   - danh sách kiểm tra để người dùng tick;
   - tuỳ chọn tự nghe lại: tách tiếng bằng ffmpeg, OpenAI chuyển thành chữ, so với lời kịch bản và báo tỷ lệ khớp. Cách này bắt được lỗi dấu và nói sai lời, nhưng không đo được khẩu hình.
7. **Dự phòng lip-sync** (làm sau, tuỳ kết quả thử):
   - giọng đọc đã duyệt (TTS);
   - dịch vụ lip-sync áp lên clip Muse.

   Cần chọn nhà cung cấp, có key và chi phí riêng. Hiện chưa có trong hệ thống.

## 3. Rủi ro cần thử trước khi code

Bản Muse mình đang dùng là app người dùng thường, qua client không chính thức. Các tính năng tài liệu Meta mô tả là của **API**, chưa chắc có ở app thường. Vì vậy, trước khi viết spec cần thử tay bằng chính app hiện tại: bước 3 cho sửa prompt và cho gắn ảnh, nên không cần code.

| Mã | Câu hỏi | Cách thử | Nếu kết quả xấu |
|---|---|---|---|
| T1 | Muse nói tiếng Việt có đúng dấu và khớp miệng không? | Tạo 2–3 clip 8 giây, mỗi clip 1 người nói 1 câu | Đưa lip-sync dự phòng (2.3 mục 7) lên trước |
| T2 | Muse có lấy ảnh gửi kèm làm **khung đầu** không, hay chỉ tham khảo? | Gửi 1 ảnh khung storyboard + prompt 1 cảnh | Storyboard chỉ còn là ảnh hướng dẫn bố cục. Vẫn có ích nhưng kém hơn |
| T3 | Clip có dài đúng 6–8 giây khi prompt ghi thời lượng không? | Prompt "8 seconds" | Cắt bớt khi ghép. Clip dài hơn thì vẫn dùng được, ngắn hơn thì phải tạo lại |
| T4 | Cùng một nhân vật ở hai clip khác nhau thì **giọng có giống nhau** không? | 2 clip cùng mô tả giọng | Khó nhất. Cần giọng cố định (TTS + lip-sync) hoặc chọn kịch bản dùng lời dẫn thay cho thoại |
| T5 | Muse có giới hạn lượt tạo/ngày không? (5 cảnh + tạo lại ≈ 6–10 lượt một video, so với 1 lượt hiện nay) | Theo dõi khi thử | Có nút "Tạo nhanh 1 lần", và chỉ tạo lại cảnh hỏng |

## 4. Thứ tự làm đề xuất

Theo đúng thứ tự quy trình, vì bước sau dùng kết quả bước trước. Mỗi story chạy được độc lập, nên dừng ở story nào app vẫn dùng được.

| Thứ tự | Story | Nội dung | Phụ thuộc |
|---|---|---|---|
| 0 | Thử T1–T5 | Cường thử tay trên VPS bằng bản 10.2 (sau khi push và deploy) | — |
| 1 | **10.3 Dự án video + cốt truyện + kịch bản nhiều vòng** | Bảng `video_projects`; bỏ `sessionStorage`; bước cốt truyện; luật cảnh 6–8 giây, 1 người nói, số viết bằng chữ; AI sửa theo góp ý và lịch sử phiên bản; khung 6 bước với cờ "cần làm lại". Cuối bước vẫn tạo video bằng cách cũ (1 lần) | — |
| 2 | **10.4 Thư viện nhân vật + bộ ảnh sản phẩm** | Bảng, màn quản lý; AI tạo chân dung rồi 4 góc; upload ảnh thật có xác nhận đồng ý; gán vai → nhân vật trong dự án | Làm song song với 10.3 được, trừ phần gán vai |
| 3 | **10.5 Storyboard** | Ảnh khung đầu từng cảnh, duyệt/tạo lại từng khung | 10.3, 10.4 |
| 4 | **10.6 Video từng cảnh + ghép** | Prompt một cảnh; job theo cảnh chạy lần lượt; ffmpeg trong sidecar để nối clip; tạo lại từng cảnh; danh sách kiểm tra và tự nghe lại | 10.3 (storyboard là tuỳ chọn, nên làm được trước 10.5 nếu muốn có kết quả sớm) |
| 5 | **10.7 Hậu kỳ** (giai đoạn B cũ) | Phụ đề, giá/logo/lời kêu gọi, nhạc nền, nhãn AI bắt buộc | 10.6 (dùng chung ffmpeg) |
| 6 | **10.8 Lip-sync dự phòng** | Chọn nhà cung cấp TTS và lip-sync, thêm adapter | Kết quả T1/T4. Có thể lên trước 10.7 nếu Muse nói tiếng Việt kém |

**Ước lượng:** 10.3 và 10.6 là hai story lớn nhất (mỗi cái cỡ 10.2). 10.4, 10.5 và 10.7 cỡ trung bình.

**Thời gian một video 30 giây** (sau khi xong hết): chừng 4–5 lượt Muse chạy lần lượt, mỗi lượt vài phút, cộng thời gian ghép. Tổng khoảng 15–30 phút chờ, chưa tính tạo lại. Hiện nay là 1 lượt.

## 5. Cần Cường quyết

1. **Giữ chế độ "Tạo nhanh 1 lần"** (luồng 10.2) cạnh chế độ từng cảnh? Đề xuất: **giữ**.
2. **Cho phép nhân vật từ ảnh người thật** (người mẫu, chủ shop)? Nếu có, app bắt xác nhận đã có đồng ý, và video luôn gắn nhãn AI (Luật AI Việt Nam, hiệu lực 01/03/2026).
3. **Thứ tự**: làm theo quy trình (10.3 → 10.4 → 10.5 → 10.6 → 10.7), hay kéo 10.6 (video từng cảnh + ghép) lên ngay sau 10.3 để có kết quả chất lượng sớm hơn? Đề xuất: **theo quy trình**, nhưng chờ kết quả T1–T5 trước khi viết spec 10.5 và 10.6.
4. **Lip-sync dự phòng**: để sau, quyết khi có kết quả T1/T4.
