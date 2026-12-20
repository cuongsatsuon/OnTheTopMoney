---
title: 'technical research: Quy trình làm video AI nhiều bước cho Xưởng video'
type: 'technical'
topic: 'Quy trình làm video AI nhiều bước cho Xưởng video'
decision: 'Xưởng video nên chuyển sang quy trình nhiều bước nào để ra video bán hàng 15–30 giây chất lượng tốt'
source: 'native run'
status: complete
preset: 'standard'
validation: 'normal'
created: '2026-12-20'
updated: '2026-12-20'
claims_verified: 3
claims_unverified: 10
---

# Nghiên cứu kỹ thuật: Quy trình làm video AI nhiều bước cho Xưởng video

**Quyết định cần đưa ra:** Xưởng video nên chuyển từ quy trình một bước (ý tưởng → AI viết 1 prompt → Muse tạo video) sang quy trình nhiều bước nào, để ra video bán hàng 15–30 giây chất lượng tốt cho shop online Việt Nam.

## Tóm tắt (đọc phần này là đủ để quyết định)

**Nên làm:** chuyển Xưởng video thành quy trình **6 bước có người duyệt ở giữa**:

1. Brief
2. Bộ tham chiếu (sản phẩm + nhân vật)
3. Kịch bản + danh sách cảnh
4. Giọng / âm thanh
5. Tạo video (2–3 bản)
6. Hậu kỳ + kiểm tra

Thứ tự triển khai: **bộ tham chiếu và kịch bản trước**, vì đó là hai bước quyết định chất lượng. Giọng đọc TTS tiếng Việt làm sau, chỉ khi phép thử thực tế chứng minh cần.

Ba phát hiện dẫn tới kết luận này:

1. **Bộ tham chiếu đã chốt là đòn bẩy chất lượng lớn nhất.** Tài liệu Meta hướng dẫn dùng bảng nhân vật nhiều góc (trước, nghiêng, sau, cận mặt) và bảng sản phẩm (trước, nghiêng, sau, trên, cận nhãn), đặt tên nhân vật theo ảnh ("Lan from @Image1") [1][2]. Người làm nghề cũng xếp việc chốt tham chiếu trước khi tạo video là việc quan trọng nhất [6].
2. **Muse Video 2 tạo được nhiều cảnh trong một lần (tối đa 30 giây),** bằng cách mô tả từng cảnh trong prompt, có mốc thời gian ("0.0–2.4 s: …") và chuyển cảnh ("Hard cut to …") [2]. Vì vậy **kịch bản có danh sách cảnh và mốc giây** chính là thứ cần sinh ra trước khi gọi Muse. Không bắt buộc phải tạo ảnh khung đầu riêng cho từng cảnh như quy trình Veo cũ [10].
3. **Video quảng cáo ngắn hiệu quả có cấu trúc rõ:** vào đề trong 3 giây đầu, hiện thương hiệu trước giây thứ 5, 2–3 lợi ích, rồi kêu gọi hành động. Kiểu quay đời thường, nói thẳng vào máy hiệu quả hơn kiểu bóng bẩy, và nên thử 3–5 biến thể [12][13]. Quảng cáo AI chỉ ngang hoặc hơn quảng cáo người làm khi **không lộ vẻ AI** [14].

**Điểm cần lưu ý nhất:** không tìm thấy nguồn nào cho biết Muse Video 2 nói tiếng Việt tốt hay không. Tài liệu Meta không liệt kê ngôn ngữ nào [1][2]. Ngoài ra, tài liệu chính thức chỉ mô tả các tính năng âm thanh tham khảo (`@Audio`) và tạo tiếp từ khung cuối (`previous_video`) cho **API chính thức** [1][3]. Xưởng video hiện đi qua bản Muse dành cho người dùng thường, qua một client không chính thức; đây là bối cảnh dự án, không phải bằng chứng từ nghiên cứu. Chưa rõ đường này có gửi được âm thanh hay video tham khảo không. Cả hai điểm cần **thử thực tế** trước khi xây bước giọng đọc.

## D1. Quy trình chuẩn của người làm video AI

Quy trình của nhóm làm nghề năm 2026 đi theo thứ tự:
- brief
- nhiều ý tưởng, lọc còn 1–2
- kịch bản
- danh sách cảnh
- chốt tham chiếu nhân vật, sản phẩm và bối cảnh
- storyboard hoặc ảnh khung
- prompt cho từng cảnh
- tạo nhiều bản mỗi cảnh rồi chọn
- dựng thô
- so lại với storyboard
- chỉnh màu, nhạc, hoàn thiện [6]

Một người làm nghề nhấn mạnh rằng câu chuyện và câu mở đầu (nửa giây đầu) quan trọng hơn kỹ thuật viết prompt [8] *(nguồn khoảng 2025, độ tin cậy thấp)*.

**Số bản phải tạo:**
- Khi đã chốt tham chiếu: khoảng **3 bản cho mỗi cảnh dùng được** (164 clip tạo ra, giữ 41) [7] *(nguồn nhà cung cấp, độ tin cậy trung bình)*.
- Khi chỉ dùng chữ, không có tham chiếu: tới khoảng 20 bản mỗi cảnh [8].

→ Cần có vòng **tạo lại / chọn bản**.

**Mô hình tạo nhiều cảnh trong một lần làm thay đổi quy trình:**
- Kling 3.0 tạo tối đa 6 cảnh trong 3–15 giây, mỗi cảnh một prompt riêng [9].
- Muse Video 2 cho phép tối đa khoảng 16 cảnh trong một lần, khoảng 1,5 giây mỗi cảnh. Clip từ 20 giây trở lên có thể tự chèn cắt cảnh [2].
- Hướng dẫn Veo 3.1 (10/2025) vẫn khuyên tạo ảnh khung trước rồi mới làm chuyển động [10] *(nguồn cũ hơn 3 tháng)*.

Suy luận: bộ tham chiếu vẫn bắt buộc. Ảnh khung riêng cho từng cảnh chỉ còn cần cho cảnh "đinh" (cận sản phẩm) hoặc khi muốn kiểm soát chặt chuyển cảnh.

**Lỗi hay gặp:**
- góc nhìn thứ nhất (POV)
- nhiều nhân vật chạm vào nhau hoặc vào đạo cụ
- chi tiết nhỏ bị trôi khi bảng nhân vật thiếu ảnh cận
- mở đầu chậm [6][8]

## D2. Giữ nhân vật và sản phẩm nhất quán; Muse Video 2 làm được gì

**Thông số chính thức của Muse Video 2** (đã kiểm trên tài liệu Meta) [1][3]:
- Tham khảo: tối đa **20 ảnh, 5 video, 5 âm thanh**, gọi trong prompt bằng `@Image1`, `@Video1`, `@Audio1`.
- Video 4–30 giây, mặc định 10 giây, chỉ 720p. Có khung 9:16 (720×1280).
- Thường mất 1–4 phút mỗi lần tạo.
- Giá API $0,08 mỗi giây.

**Tạo tiếp từ khung cuối:** `previous_video` chỉ trả về **phần video mới**, phải tự nối các đoạn. Nên dùng ít đoạn nối nhưng mỗi đoạn dài, vì càng nối nhiều chất lượng càng trôi. Phải truyền lại tham chiếu nhân vật ở mỗi đoạn [1][2].

**Cách dùng tham chiếu cho nhất quán:**
- Bảng nhân vật và bảng sản phẩm nhiều góc tạo bằng Muse Image 2, rồi đưa vào làm tham chiếu.
- Mỗi tham chiếu phải được gán vai trò rõ trong prompt.
- Khi cần giữ chi tiết nhỏ, nên giới hạn khoảng 10 chủ thể [2].
- Một bảng nhiều góc chỉ tính là 1 ảnh. Quá nhiều tham chiếu có thể làm hỏng clip dài.
- Chữ cần đúng nhãn hiệu nên chèn ở hậu kỳ [4] *(Runware, đơn vị chạy mô hình này; khớp với [2])*.

**Giới hạn Meta tự thừa nhận** [1][2]:
- Nhân vật "không phải lúc nào cũng giống hệt".
- Giọng có thể đổi giữa các clip.
- Nhịp nhạc có thể không giữ khi tạo tiếp.
- Phụ kiện nhỏ có thể biến mất.
- Không có tham số seed.

**Một phép thử độc lập** (18/12/2026) [11] *(độ tin cậy trung bình)*:
- Khung đầu tạo từ ảnh sản phẩm gần giống nhưng không y hệt (SSIM 0,86).
- Chỗ nối đoạn mượt (0,964), nhưng âm lượng lệch 3,2 LU.
- Có một nhãn giống nhãn hiệu tự xuất hiện trên chai, dù không ai yêu cầu.

→ Bước **kiểm tra sản phẩm so với ảnh thật** là bắt buộc.

## D3. Giọng tiếng Việt, phụ đề, nhạc

- **Muse tự nói tiếng Việt:** không có bằng chứng tốt hay xấu. Không có danh sách ngôn ngữ [1][2]. Kling 3.0 không liệt kê tiếng Việt cho giọng có sẵn (theo digest D3, chưa kiểm lại).
- **Dùng giọng có sẵn:**
  - `@Audio` có thể gán giọng cho nhân vật. Mẫu 10–12 giây dạng WAV cho kết quả tốt nhất.
  - Câu "Copy the audio from @Audio1 as is." giữ khớp môi theo đúng file âm thanh đưa vào. Cách này dùng được khi tạo clip mới hoặc sửa, **không dùng được khi tạo tiếp** [2][5].
  - → Có thể làm theo đường: **tạo giọng tiếng Việt bằng TTS trước → Muse làm hình nhép theo**. Đường này chưa ai thử với tiếng Việt.
- **TTS tiếng Việt:**
  - FPT.AI: tính tiền theo ký tự, có bản dùng thử [20].
  - Vbee: quảng cáo 18 giọng ba miền, có API [21] *(chưa lấy được bảng giá)*.
  - ElevenLabs: có tiếng Việt [22] *(độ tin cậy thấp, nguồn tổng hợp)*.
- **Độ dài lời:** tiếng Việt đọc khoảng 5,25 âm tiết mỗi giây [19] *(nghiên cứu 2011)*. Ước tính kịch bản quảng cáo, có chừa chỗ ngắt: khoảng 55–70 âm tiết cho 15 giây, 75–90 cho 20 giây, 110–135 cho 30 giây. Đây là suy luận, cần đo bằng TTS thật.
- **Phụ đề:**
  - Mô hình video vẽ chữ hay sai, nên ghi "no subtitles, no on-screen text" trong prompt rồi **chèn phụ đề ở hậu kỳ từ chính kịch bản** [2][4].
  - Danh sách ngôn ngữ phụ đề tự động chính thức gần nhất của TikTok không có tiếng Việt (theo digest D3, nguồn năm 2022).
- **Nhạc:**
  - Doanh nghiệp đăng nội dung thương mại trên TikTok phải dùng Thư viện nhạc thương mại của TikTok [23].
  - Nhạc Suno chỉ có quyền thương mại khi tạo trong thời gian trả phí [24].
  - → Ghi "no music" trong prompt, rồi chèn một bản nhạc miễn phí bản quyền liền mạch ở hậu kỳ, hoặc để người dùng tự chọn nhạc khi đăng.

## D4. Cách làm video bán hàng ngắn

- **TikTok** [12] *(cập nhật 6/2025, cũ hơn 12 tháng)*:
  - cấu trúc: câu mở đầu → điểm bán hàng → kêu gọi hành động
  - nói giá trị trong 3 giây đầu, xong câu mở đầu trước giây thứ 6
  - 9:16, có âm thanh, kiểu UGC đời thường
  - 3–5 biến thể khác nhau thật sự cho mỗi nhóm quảng cáo
- **Nghiên cứu Meta × Toluna** (8/2026, khoảng 100 quảng cáo, không phải thị trường Việt Nam) [13]:
  - Hiện thương hiệu và thông điệp chính trong 5 giây đầu → khả năng lọt top 20% về ý định mua cao gấp khoảng 1,7 lần.
  - Kiểu quay đời thường, nói thẳng vào máy hiệu quả hơn kiểu bóng bẩy.
  - Âm thanh kèm hình hiệu quả hơn chỉ có hình.
- **AI so với người làm:**
  - Quảng cáo AI chỉ ngang hoặc hơn khi không bị nhận ra là AI. Màu quá rực là dấu hiệu lộ AI [14] *(bài nghiên cứu 2/2025)*.
  - Một nhà cung cấp thử thực tế thấy người mẫu AI nói một mình vào máy dễ bị nhận ra nhất và nhanh nhàm nhất. Video nhiều cảnh, cử chỉ tự nhiên, lời thoại theo kiểu khách review thật thì tốt hơn [15] *(nguồn nhà cung cấp, độ tin cậy thấp)*.
- **Gắn nhãn AI:**
  - TikTok bắt buộc gắn nhãn AIGC cho quảng cáo có nội dung AI [16].
  - Meta hiện "AI info" khi quảng cáo có người AI giống thật [18].
  - Luật Trí tuệ nhân tạo Việt Nam (hiệu lực 01/03/2026) yêu cầu gắn nhãn nội dung AI mô phỏng người hoặc giọng thật [17].
- **Thị trường Việt Nam:**
  - TikTok Shop VN tăng GMV 66% năm 2025, và đang đẩy mạnh video ngắn cùng livestream [25].
  - Mức thoải mái với AI ở Đông Nam Á đang giảm [26] *(độ tin cậy thấp)*.
  - Không có dữ liệu riêng về phản ứng của người Việt với quảng cáo AI.

## Nhận định khi ghép các hướng lại

- **Kịch bản là "bộ xương" nối mọi bước.** Danh sách cảnh có mốc giây dùng chung cho 4 việc:
  - prompt nhiều cảnh của Muse [2]
  - phụ đề ở hậu kỳ [4]
  - lời đọc TTS (đếm âm tiết theo thời lượng) [19]
  - cấu trúc quảng cáo: vào đề trong 3 giây, hiện thương hiệu trước giây thứ 5 [12][13]

  → Một bước "Kịch bản" có cấu trúc rõ trả về nhiều giá trị nhất.
- **Tránh "lộ AI" và bắt buộc gắn nhãn AI cùng đẩy về một hướng:** kiểu UGC đời thường, nhiều cảnh, màu tự nhiên [13][14][15]. Đồng thời phải có bước gắn nhãn AI khi xuất video, nhất là khi dùng người hoặc giọng mô phỏng [16][17].
- **Bộ tham chiếu nên là tài sản lưu lại, không phải dùng một lần.** Bảng nhân vật và bảng sản phẩm tạo một lần, dùng cho mọi video [2]. Shop sẽ có "người mẫu riêng" nhất quán qua nhiều video, giúp nhận diện thương hiệu.
- **Đường kỹ thuật quyết định phạm vi làm được.** Mọi tính năng mạnh (`@Audio`, `previous_video`, chỉnh sửa) được mô tả cho API chính thức [1]. API chính thức trả phí ($0,08/giây, khoảng $2,4 cho 30 giây [3]) nhưng hợp lệ và ổn định. Đường hiện tại qua bản người dùng thường thì miễn phí, nhưng chưa rõ hỗ trợ tới đâu. Đây là một quyết định kiến trúc cần đưa ra trước bước giọng đọc.

## Bằng chứng ngược chiều

Không chạy bước phản biện riêng (red team tắt theo kế hoạch). Các điểm yếu đã biết:
- Số bản cần tạo cho mỗi cảnh chỉ có nguồn nhà cung cấp [7].
- Không có đối chứng độc lập giữa tạo ảnh khung trước và tạo nhiều cảnh trong một lần.
- Dữ liệu hiệu quả quảng cáo AI không phải của thị trường Việt Nam [13][14].

## Đề xuất cho Xưởng video

Mỗi bước có người dùng xem và sửa trước khi đi tiếp. Lưu tiến độ theo "dự án video".

| Bước | Nội dung | Cơ sở | Độ tin cậy |
|---|---|---|---|
| 1. Brief | Ảnh sản phẩm thật, mục tiêu, kiểu video (review UGC / giới thiệu sản phẩm / trước-sau / mở hộp), thời lượng, trang / thương hiệu | [12][13] | Trung bình |
| 2. Bộ tham chiếu | **Sản phẩm:** 3–5 ảnh thật nhiều góc, hoặc AI ghép thành bảng sản phẩm. **Nhân vật:** chọn từ thư viện nhân vật của shop, hoặc tạo bảng nhân vật mới (Muse Image) rồi lưu. Người dùng duyệt | [1][2][4][6] | Cao |
| 3. Kịch bản + danh sách cảnh | AI viết: câu mở đầu 0–3 giây (3 biến thể), 2–3 lợi ích, kêu gọi hành động; lời thoại / lời đọc tiếng Việt đếm âm tiết theo thời lượng; mỗi cảnh có mốc giây, khung hình, hành động, tham chiếu dùng. Sửa được từng dòng | [2][12][13][19] | Cao (cấu trúc) / Trung bình (độ dài lời) |
| 4. Giọng | Chọn một trong ba: (a) Muse tự nói, (b) giọng TTS tiếng Việt đưa vào làm `@Audio`, (c) không lời, chỉ chữ + nhạc. Mặc định (c) hoặc (a) cho tới khi có kết quả thử | [2][5][20] | Thấp, cần thử |
| 5. Tạo video | Ghép kịch bản thành prompt nhiều cảnh có mốc thời gian, gắn `@Image` theo vai trò, thêm "no subtitles, no on-screen text" và "no music" nếu chèn nhạc sau. Tạo 2–3 bản để chọn | [2][7] | Cao |
| 6. Hậu kỳ + kiểm tra | Chèn phụ đề từ kịch bản, logo / giá / kêu gọi hành động, nhạc nền, nhãn "Nội dung tạo bởi AI"; danh sách kiểm tra: sản phẩm đúng ảnh thật, nhãn hoặc chữ lạ, tay, giọng | [11][14][16][17][23] | Cao |

**Thứ tự triển khai đề xuất:**
- **Giai đoạn A** (làm được ngay với sidecar hiện tại, chỉ cần ảnh + prompt): bước 1, 3, 5, cùng bước 2 ở mức "ảnh thật sản phẩm + mô tả nhân vật".
- **Giai đoạn B:** bước 6. Hậu kỳ chạy ở worker bằng ffmpeg: phụ đề, nhạc, nhãn AI.
- **Giai đoạn C:** thư viện nhân vật và bảng nhân vật / sản phẩm do AI tạo (bước 2 đầy đủ).
- **Giai đoạn D:** giọng TTS tiếng Việt (bước 4b). Chỉ làm sau phép thử ở mục "Câu hỏi còn mở".

**Gắn với tài liệu dự án:** kết quả này đầu vào cho spec / epic mới "Xưởng video nhiều bước" (bmad-spec) và cho quyết định kiến trúc "bản Muse người dùng thường hay API chính thức".

## Câu hỏi còn mở

1. **Muse nói tiếng Việt có ổn không?** Cách trả lời: tạo cùng một câu tiếng Việt theo 3 cách (Muse tự nói; Muse nhép theo giọng FPT / Vbee / ElevenLabs; chỉ lời đọc không lộ mặt), nhờ người Bắc và người Nam chấm điểm.
2. **Bản Muse người dùng thường (đường sidecar hiện tại) có nhận âm thanh / video tham khảo và tạo tiếp không?** Cách trả lời: thử trực tiếp với tài khoản Muse; đọc lại client.
3. **Cú pháp nhiều cảnh tối ưu và bộ mẫu "quảng cáo 20 giây từ 1 ảnh" của Meta:** chưa đọc repo cookbook (github.com/meta-models/meta-model-cookbook).
4. **Bảng giá hiện hành của FPT.AI, Vbee, Viettel AI, Zalo AI:** chưa lấy được.

## Danh sách nguồn

| # | Nội dung dẫn chứng | Nguồn | Ngày đăng | Ngày truy cập | Độ tin cậy |
|---|---|---|---|---|---|
| [1] | Giới hạn tham chiếu, thời lượng, previous_video, giới hạn thừa nhận | [Meta — Muse Video docs](https://dev.meta.ai/docs/muse-video) | không ghi | 2026-12-20 | Cao |
| [2] | Bảng nhân vật / sản phẩm, prompt nhiều cảnh, @Audio, sao chép âm thanh | [Meta — Muse Video 2 guide](https://dev.meta.ai/docs/skills/muse-video-2-guide.md) | không ghi | 2026-12-20 | Cao |
| [3] | Thông số, giá $0,08/giây, Muse Code | [Meta — Muse Video model page](https://dev.meta.ai/models/muse-video) | không ghi | 2026-12-20 | Cao |
| [4] | Cách dùng ảnh tham chiếu, chữ nhãn hiệu chèn ở hậu kỳ | [Runware — Muse Video 2 reference images](https://runware.ai/docs/models/meta-muse-video-2/guides/reference-images) | 2026-12 | 2026-12-20 | Trung bình |
| [5] | Khớp môi theo âm thanh đưa vào | [Runware — audio references](https://runware.ai/docs/models/meta-muse-video-2/guides/audio-references) | 2026-12-16 | 2026-12-20 | Cao (khớp [2]) |
| [6] | Các bước quy trình, tham chiếu là đòn bẩy lớn nhất | [invideo — storyboard-first workflow](https://invideo.io/faq/what-is-a-storyboard-first-ai-filmmaking-workflow-and/) | 2026-07-27 | 2026-12-20 | Trung bình |
| [7] | Khoảng 3 bản mỗi cảnh dùng được | [invideo — generations per usable shot](https://invideo.io/faq/how-many-ai-video-generations-do-you-need-per-usable/) | 2026 | 2026-12-20 | Trung bình |
| [8] | Câu chuyện / câu mở đầu quan trọng hơn prompt; khoảng 20 bản khi chỉ dùng chữ | [Saturation.io — PJ Accetturo](https://saturation.io/podcast/episode/pj-accetturo) | ~2025 | 2026-12-20 | Thấp (cũ) |
| [9] | Kling 3.0 nhiều cảnh | [Kling — multi-shot guide](https://kling.ai/blog/kling-video-3-multi-shot-guide) | 2026 | 2026-12-20 | Trung bình |
| [10] | Veo 3.1: tạo ảnh khung trước | [Google Cloud — Veo 3.1 prompting guide](https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1) | 2025-10 | 2026-12-20 | Trung bình (cũ) |
| [11] | Phép thử độc lập: SSIM 0,86, lệch âm lượng, nhãn tự sinh | [Segmind — Muse Video 2 test](https://www.segmind.com/@shrey/muse-video-2) | 2026-12-18 | 2026-12-20 | Trung bình |
| [12] | Cấu trúc quảng cáo TikTok, 3–5 biến thể | [TikTok for Business — creative best practices](https://ads.tiktok.com/help/article/creative-best-practices?lang=en) | 2025-06 | 2026-12-20 | Trung bình (cũ) |
| [13] | Thương hiệu trong 5 giây (×1,7), kiểu đời thường hiệu quả hơn | [Toluna — Meta × Toluna study](https://tolunacorporate.com/what-makes-short-form-video-ads-work-meta-toluna-study/) | 2026-08-04 | 2026-12-20 | Trung bình |
| [14] | Quảng cáo AI chỉ thắng khi không lộ AI | [TU München — AI in disguise](https://www.msl.mgt.tum.de/en/dm/news/article/new-working-paper-ai-in-disguise) | 2025-02-21 | 2026-12-20 | Trung bình |
| [15] | Người mẫu AI nói một mình dễ lộ, nhanh nhàm | [Segwise — AI UGC test](https://segwise.ai/blog/115k-ai-ugc-platform-test-findings) | 2026-12-03 | 2026-12-20 | Thấp |
| [16] | TikTok bắt buộc nhãn AIGC | [TikTok for Business — disclaimers](https://ads.tiktok.com/resources/help/article/add-disclaimers-to-ads?lang=en) | 2026-11 | 2026-12-20 | Cao |
| [17] | Luật AI Việt Nam: gắn nhãn từ 01/03/2026 | [LuatVietnam](https://english.luatvietnam.vn/legal-updates/ai-generated-images-and-videos-must-be-labelled-starting-march-1-2026-892-107386-article.html) | 2026 | 2026-12-20 | Trung bình |
| [18] | Meta "AI info" | [Meta Help Center](https://www.meta.com/en-gb/help/artificial-intelligence/355108217670024/) | 2026-06 | 2026-12-20 | Trung bình |
| [19] | Tiếng Việt khoảng 5,25 âm tiết/giây | [Springer — speech rate study](https://rd.springer.com/chapter/10.1007/978-3-642-19953-0_7) | 2011 | 2026-12-20 | Thấp (cũ) |
| [20] | FPT.AI TTS: tính theo ký tự | [FPT.AI — TTS docs](https://docs.fpt.ai/docs/en/speech/documentation/text-to-speech/) | không ghi | 2026-12-20 | Trung bình |
| [21] | Vbee: 18 giọng ba miền, API | [Vbee](https://vbee.vn/) | không ghi | 2026-12-20 | Thấp |
| [22] | ElevenLabs có tiếng Việt | [json2video — ElevenLabs Vietnamese](https://json2video.com/ai-voices/elevenlabs/languages/vietnamese/) | không ghi | 2026-12-20 | Thấp |
| [23] | Thư viện nhạc thương mại TikTok | [TikTok for Business — audio library](https://ads.tiktok.com/business/en-US/blog/audio-library-royalty-free-music) | không ghi | 2026-12-20 | Trung bình |
| [24] | Điều khoản quyền thương mại nhạc Suno | [Music In Africa — Suno terms](https://www.musicinafrica.net/magazine/suno-adjusts-ai-music-ownership-terms-after-warner-music-partnership) | 2026 | 2026-12-20 | Trung bình |
| [25] | TikTok Shop VN tăng GMV 66% | [TikTok Newsroom — Shop Summit VN 2026](https://newsroom.tiktok.com/tiktok-shop-summit-vietnam-2026?lang=vi-VN) | 2026-07 | 2026-12-20 | Trung bình |
| [26] | Mức thoải mái với AI ở Đông Nam Á | [e27](https://e27.co/the-ai-marketing-backlash-story-doesnt-actually-fit-southeast-asia-20260828/) | 2026-08-28 | 2026-12-20 | Thấp |

## Lịch kiểm tra lại

Thông tin về công cụ AI cũ đi nhanh nhất (mức tối đa 3 tháng):
- Thông số và tính năng Muse Video 2 [1][2][3][4][5]: kiểm lại trước **2027-03-20**.
- Giá API và TTS [3][20]: kiểm lại trước **2027-01-20**.
- Hướng dẫn quảng cáo [12][13]: kiểm lại trước **2027-08**.
- Quy định gắn nhãn AI [16][17]: kiểm lại khi có nghị định hướng dẫn Luật AI.

Mốc sớm nhất là **2027-01-20** (giá). Dùng "Refresh" của bmad-deep-recon để cập nhật.
