// Xưởng video (Story 10.1): khu riêng, KHÔNG nối vào luồng bài đăng / chiến dịch. Video tạo bằng Muse qua sidecar Python
// `video-studio/` (client Muse không chính thức); server gọi sidecar qua HTTP nội bộ, lưu video lên Cloudinary.
// - Đăng nhập Muse ngay trong app: email → "Gửi mã" → nhập OTP → "Xác nhận". Phiên Muse lưu (mã hoá) ở sidecar.
// - Story 10.2: trình hướng dẫn 3 bước — Brief → "AI viết kịch bản" (tiếng Việt, 3 cảnh mở đầu + danh sách cảnh có mốc
//   giây, feature `studio_script`) → "Ghép prompt" (AI dịch từng cảnh sang tiếng Anh, feature `studio_prompt`; server ghép
//   theo khuôn cố định: mốc giây, vai trò ảnh, lời tiếng Việt nguyên văn). Chủ shop sửa được kịch bản và prompt.
// - Story 10.3: mỗi video là một DỰ ÁN lưu trên server (`VideoProjectDto`): Brief → cốt truyện + dàn vai (`studio_story`)
//   → kịch bản (cảnh 4–8 giây, mỗi cảnh tối đa một người nói, số viết bằng chữ — `spellNumbersVi`) → prompt → "Tạo nhanh
//   1 lần". Mỗi bước duyệt = lưu dấu nội dung (`stepFingerprint`); bước sau ghi dấu bước trước để biết "Bước trước đã
//   đổi". Bản nháp lỏng (`*Draft`) khi lưu tự động, bản chặt khi duyệt.
// - Story 10.4: THƯ VIỆN dùng lại cho mọi video — nhân vật (tên, mô tả nhận dạng cố định, giọng, 5 góc ảnh: chân dung chính
//   AI tạo 4 phương án hoặc ảnh người thật có xác nhận đồng ý, 4 góc phụ AI tạo TỪ chân dung) và bộ ảnh sản phẩm thật (trước
//   bắt buộc, bên, cận nhãn — không cho AI vẽ lại). Dự án: bước 1 chọn bộ ảnh sản phẩm, bước 3 "Nhân vật" gắn mỗi vai với
//   một nhân vật (`characterLinks`) rồi duyệt; ảnh gửi Muse (≤ 4) chọn theo thứ tự ưu tiên (`pickMuseImages`).
// - Story 10.5: bước 4 STORYBOARD (tuỳ chọn) — mỗi cảnh một ảnh khung đầu do OpenAI Images (edits) vẽ từ mô tả cảnh, ảnh
//   tham khảo = sản phẩm thật + chân dung các vai có mặt (`pickFrameRefs`); Tạo lại (giữ `VIDEO_FRAME_CANDIDATES` phương án),
//   Sửa khung bằng một câu góp ý, chọn lại phương án, duyệt. Storyboard đã duyệt → khung cảnh 1 là ảnh số 1 gửi Muse.
// - Story 10.6: bước 5 Video có hai cách — "Từng cảnh rồi ghép" (mặc định; duy nhất cho video > 30 giây): mỗi cảnh một clip
//   Muse (prompt + ảnh riêng của cảnh — `pickSceneImages`), giữ `VIDEO_SCENE_TAKES` lượt gần nhất, chọn bản đạt, tick "Đạt",
//   rồi ghép bằng ffmpeg ở sidecar (job `montage`); và "Tạo nhanh 1 lần" (≤ `VIDEO_ONE_SHOT_MAX_SEC`). Video tới 60 giây,
//   tối đa `VIDEO_SCENES_MAX` cảnh.
// - Video: job `studio.generate` (không retry — Muse có thể đã trừ lượt), thư viện liệt kê theo thời gian tạo.
import { z } from 'zod'
import { ImageErrorCode, POST_TARGETS_MAX } from './content.ts'

const IsoDateTime = z.iso.datetime({ offset: false })

/** Tỉ lệ khung hình (nói trong prompt — Muse không có tham số riêng). */
export const VIDEO_ASPECTS = ['9:16', '1:1', '16:9'] as const
export const VideoAspect = z.enum(VIDEO_ASPECTS)
export type VideoAspect = z.infer<typeof VideoAspect>
export const VIDEO_ASPECT_LABEL: Record<VideoAspect, string> = {
  '9:16': 'Dọc 9:16 (Reels, TikTok)',
  '1:1': 'Vuông 1:1',
  '16:9': 'Ngang 16:9',
}

/** Thời lượng (giây) — cũng chỉ nói trong prompt. Story 10.6: thêm 45 / 60 (chỉ tạo được theo từng cảnh rồi ghép). */
export const VIDEO_DURATIONS = [5, 10, 15, 20, 30, 45, 60] as const
export const VideoDuration = z.literal(VIDEO_DURATIONS)
export type VideoDuration = z.infer<typeof VideoDuration>

/** `queued` chờ worker · `running` đang tạo trên Muse · `done` có video · `failed` lỗi (`errorCode`). */
export const VIDEO_JOB_STATUSES = ['queued', 'running', 'done', 'failed'] as const
export const VideoJobStatus = z.enum(VIDEO_JOB_STATUSES)
export type VideoJobStatus = z.infer<typeof VideoJobStatus>

/** Mã lỗi ghi trên job `failed` (tập con `ErrorCode` — FE đổi ra câu ở `error-messages.ts`). */
export const VIDEO_JOB_ERROR_CODES = [
  'MUSE_NOT_LOGGED_IN',
  'MUSE_TIMEOUT',
  'MUSE_ERROR',
  'STUDIO_UNAVAILABLE',
  'STUDIO_NOT_CONFIGURED',
  'MEDIA_NOT_CONFIGURED',
  'UPLOAD_FAILED',
  /** Muse không trả file nào tải được, ảnh tham khảo không còn, job kẹt quá hạn. */
  'VIDEO_FAILED',
  /** Story 10.6: clip nguồn của video ghép không còn (job / video Cloudinary đã xoá). */
  'CLIP_MISSING',
  /** Story 10.6: sidecar ghép clip lỗi (ffmpeg lỗi / quá giờ). */
  'CONCAT_FAILED',
] as const
export const VideoJobErrorCode = z.enum(VIDEO_JOB_ERROR_CODES)
export type VideoJobErrorCode = z.infer<typeof VideoJobErrorCode>

/** Ý tưởng / thông điệp tiếng Việt của brief. */
export const VIDEO_IDEA_MAX = 1000
/** Prompt gửi Muse (ghép từ kịch bản ≤ `VIDEO_AI_PROMPT_MAX`; chủ shop sửa được tới mốc này). Đuôi định dạng ghép lúc chạy
 * job vẫn giữ tổng ≤ 4000 ký tự của sidecar. */
export const VIDEO_PROMPT_MAX = 3500
export const VIDEO_PROMPT_MIN = 10
/** Prompt ghép từ kịch bản (tiếng Anh, lời thoại tiếng Việt giữ nguyên) tối đa bấy nhiêu ký tự. */
export const VIDEO_AI_PROMPT_MAX = 3500
/** Ảnh tham khảo tối đa mỗi video (bằng trần ảnh của sidecar). */
export const VIDEO_REFERENCE_MAX = 4
/** Số video đang chờ / đang tạo cùng lúc tối đa (Muse tạo tuần tự; tránh xếp hàng dài tốn lượt). Story 10.6: chỉ đếm job
 * `full` / `montage` — clip cảnh có trần riêng `VIDEO_SCENE_JOBS_ACTIVE_MAX`. */
export const VIDEO_ACTIVE_JOBS_MAX = 3
/** Story 10.6: clip cảnh đang chờ / đang tạo tối đa trên toàn hệ thống (đủ một video 12 cảnh). */
export const VIDEO_SCENE_JOBS_ACTIVE_MAX = 12
/** Story 10.6: giữ bấy nhiêu lượt tạo gần nhất mỗi cảnh. */
export const VIDEO_SCENE_TAKES = 3
/** Story 10.6: "Tạo nhanh 1 lần" chỉ cho video tới bấy nhiêu giây (giới hạn một clip Muse). */
export const VIDEO_ONE_SHOT_MAX_SEC = 30
/** Story 10.6: câu lỗi / câu nhắc khi video dài hơn `VIDEO_ONE_SHOT_MAX_SEC`. */
export const VIDEO_ONE_SHOT_TOO_LONG = `Video dài hơn ${VIDEO_ONE_SHOT_MAX_SEC} giây chỉ tạo được theo từng cảnh`
/** Story 10.6: dự án trả tối đa bấy nhiêu video ghép mới nhất. */
export const VIDEO_MONTAGES_MAX = 5
/** Thư viện trả tối đa bấy nhiêu video mới nhất. */
export const VIDEO_JOBS_LIST_MAX = 50

/* ---------- Brief (Story 10.2, bước 1; Story 10.3 thêm "Mô tả sản phẩm") ---------- */

/** Kiểu video — quyết định khung kịch bản. */
export const VIDEO_FORMATS = ['ugc_review', 'showcase', 'demo', 'before_after', 'unboxing', 'lifestyle'] as const
export const VideoFormat = z.enum(VIDEO_FORMATS)
export type VideoFormat = z.infer<typeof VideoFormat>
export const VIDEO_FORMAT_LABEL: Record<VideoFormat, string> = {
  ugc_review: 'Khách review',
  showcase: 'Giới thiệu sản phẩm',
  demo: 'Hướng dẫn dùng',
  before_after: 'Trước – sau',
  unboxing: 'Mở hộp',
  lifestyle: 'Phong cách sống',
}

/** Giọng: `dialogue` nhân vật nói vào máy · `voiceover` giọng đọc không lộ mặt · `none` không lời. */
export const VIDEO_VOICES = ['dialogue', 'voiceover', 'none'] as const
export const VideoVoice = z.enum(VIDEO_VOICES)
export type VideoVoice = z.infer<typeof VideoVoice>
export const VIDEO_VOICE_LABEL: Record<VideoVoice, string> = {
  dialogue: 'Nhân vật nói (thử nghiệm)',
  voiceover: 'Giọng đọc, không lộ mặt',
  none: 'Không lời',
}
/** Chú thích dưới ô giọng. */
export const VIDEO_VOICE_NOTE = 'Muse nói tiếng Việt chưa được kiểm chứng'

/** Vai trò ảnh tham khảo: sản phẩm (giữ đúng) · nhân vật (giữ mặt, tóc, trang phục) · phong cách (chỉ tham khảo). */
export const VIDEO_REFERENCE_ROLES = ['product', 'character', 'style'] as const
export const VideoReferenceRole = z.enum(VIDEO_REFERENCE_ROLES)
export type VideoReferenceRole = z.infer<typeof VideoReferenceRole>
export const VIDEO_REFERENCE_ROLE_LABEL: Record<VideoReferenceRole, string> = {
  product: 'Sản phẩm',
  character: 'Nhân vật',
  style: 'Phong cách',
}

export const VIDEO_PRODUCT_NAME_MAX = 80
export const VIDEO_BENEFITS_MAX = 300
export const VIDEO_OFFER_MAX = 120
export const VIDEO_CHARACTER_MAX = 300
/** "Mô tả sản phẩm" (Story 10.3): chất liệu, công dụng, cách dùng, giá… */
export const VIDEO_DESCRIPTION_MAX = 1000

export const VideoReference = z.object({ assetId: z.uuid(), role: VideoReferenceRole }).strict()
export type VideoReference = z.infer<typeof VideoReference>

/**
 * Chuỗi bắt buộc: bản chặt (duyệt / AI) cắt khoảng trắng và đòi khác rỗng; bản nháp (lưu tự động, Story 10.3) giữ
 * nguyên chuỗi người gõ (không cắt — lưu giữa lúc gõ không được ăn mất dấu cách), chỉ kiểm trần.
 */
const requiredText = (strict: boolean, max: number, label: string, empty: string) =>
  strict ? z.string().trim().min(1, empty).max(max, `${label} tối đa ${max} ký tự`) : z.string().max(max, `${label} tối đa ${max} ký tự`)
/** Chuỗi tuỳ chọn, trống = không có. */
const optionalText = (strict: boolean, max: number, label: string) =>
  (strict ? z.string().trim() : z.string()).max(max, `${label} tối đa ${max} ký tự`).default('')

const briefShape = (strict: boolean) => ({
  productName: requiredText(strict, VIDEO_PRODUCT_NAME_MAX, 'Tên sản phẩm', 'Nhập tên sản phẩm'),
  idea: requiredText(strict, VIDEO_IDEA_MAX, 'Ý tưởng', 'Nhập thông điệp / ý tưởng'),
  format: VideoFormat,
  /** Story 10.3: "Mô tả sản phẩm". */
  description: optionalText(strict, VIDEO_DESCRIPTION_MAX, 'Mô tả sản phẩm'),
  benefits: optionalText(strict, VIDEO_BENEFITS_MAX, 'Lợi ích'),
  offer: optionalText(strict, VIDEO_OFFER_MAX, 'Ưu đãi'),
  /** "Gợi ý nhân vật" — trống = không người (hoặc chỉ tay cầm sản phẩm). */
  character: optionalText(strict, VIDEO_CHARACTER_MAX, 'Gợi ý nhân vật'),
  voice: VideoVoice,
  music: z.boolean().default(true),
  aspect: VideoAspect,
  durationSec: VideoDuration,
  references: z
    .array(VideoReference)
    .max(VIDEO_REFERENCE_MAX, `Tối đa ${VIDEO_REFERENCE_MAX} ảnh tham khảo`)
    .refine((refs) => new Set(refs.map((r) => r.assetId)).size === refs.length, 'Ảnh tham khảo bị trùng')
    .refine((refs) => refs.filter((r) => r.role === 'character').length <= 1, 'Tối đa 1 ảnh nhân vật')
    .default([]),
  pageIds: z.array(z.uuid()).max(POST_TARGETS_MAX).optional(),
  /** Story 10.4: bộ ảnh sản phẩm của thư viện; null = ảnh sản phẩm lấy từ `references` như 10.3. Brief cũ → null. */
  productSetId: z.uuid().nullable().default(null),
})

/** Brief của một video. Chuỗi tuỳ chọn trống = không có. */
export const VideoBrief = z.object(briefShape(true)).strict()
export type VideoBriefInput = z.input<typeof VideoBrief>
export type VideoBrief = z.output<typeof VideoBrief>

/** Brief nháp (Story 10.3): lưu tự động trong lúc sửa — chuỗi bắt buộc được rỗng. */
export const VideoBriefDraft = z.object(briefShape(false)).strict()
export type VideoBriefDraftInput = z.input<typeof VideoBriefDraft>
export type VideoBriefDraft = z.output<typeof VideoBriefDraft>

/** Brief nháp mặc định của dự án mới (như nháp web 10.2): khách review, giọng đọc, dọc 9:16, 15 giây, có nhạc. */
export const VIDEO_BRIEF_DRAFT_DEFAULT: VideoBriefDraft = {
  productName: '',
  idea: '',
  format: 'ugc_review',
  description: '',
  benefits: '',
  offer: '',
  character: '',
  voice: 'voiceover',
  music: true,
  aspect: '9:16',
  durationSec: 15,
  references: [],
  productSetId: null,
}

/* ---------- Cốt truyện + dàn vai (Story 10.3) ---------- */

/** Khoá vai trong dàn vai — theo thứ tự `c1`, `c2`, `c3`. */
export const VIDEO_CAST_KEYS = ['c1', 'c2', 'c3'] as const
export const VideoCastKey = z.enum(VIDEO_CAST_KEYS)
export type VideoCastKey = z.infer<typeof VideoCastKey>
export const VIDEO_CAST_MAX = VIDEO_CAST_KEYS.length

export const VIDEO_CAST_NAME_MAX = 40
export const VIDEO_CAST_ROLE_MAX = 80
export const VIDEO_CAST_LOOK_MAX = 300
export const VIDEO_CAST_VOICE_MAX = 120
export const VIDEO_STORY_TITLE_MAX = 80
export const VIDEO_STORY_LOGLINE_MAX = 300
export const VIDEO_STORY_BEAT_MAX = 200
export const VIDEO_STORY_BEATS_MAX = 6

const castMemberShape = (strict: boolean) => ({
  key: VideoCastKey,
  /** Tên gọi trong truyện. */
  name: requiredText(strict, VIDEO_CAST_NAME_MAX, 'Tên vai', 'Nhập tên vai'),
  /** Vai trong truyện: "khách hàng", "chủ shop"… */
  role: optionalText(strict, VIDEO_CAST_ROLE_MAX, 'Vai'),
  /** Ngoại hình, tuổi, trang phục (tiếng Việt). */
  look: requiredText(strict, VIDEO_CAST_LOOK_MAX, 'Ngoại hình', 'Nhập ngoại hình của vai'),
  /** Giới tính, tuổi, vùng miền, chất giọng. */
  voice: optionalText(strict, VIDEO_CAST_VOICE_MAX, 'Giọng'),
})

const castList = <T extends z.ZodType<{ key: VideoCastKey }>>(member: T) =>
  z
    .array(member)
    .max(VIDEO_CAST_MAX, `Tối đa ${VIDEO_CAST_MAX} vai`)
    .refine((cast) => cast.every((c, i) => c.key === VIDEO_CAST_KEYS[i]), 'Vai phải đi theo thứ tự c1, c2, c3')

export const VideoCastMember = z.object(castMemberShape(true)).strict()
export type VideoCastMember = z.output<typeof VideoCastMember>
export const VideoCastMemberDraft = z.object(castMemberShape(false)).strict()
export type VideoCastMemberDraft = z.output<typeof VideoCastMemberDraft>

/** Cốt truyện: tiêu đề, ý chính, các nhịp truyện, dàn vai 0–3 người. */
export const VideoStory = z
  .object({
    title: requiredText(true, VIDEO_STORY_TITLE_MAX, 'Tiêu đề', 'Nhập tiêu đề'),
    logline: requiredText(true, VIDEO_STORY_LOGLINE_MAX, 'Ý chính', 'Nhập ý chính'),
    beats: z
      .array(requiredText(true, VIDEO_STORY_BEAT_MAX, 'Nhịp truyện', 'Nhịp truyện không được trống'))
      .min(1, 'Cần ít nhất 1 nhịp truyện')
      .max(VIDEO_STORY_BEATS_MAX, `Tối đa ${VIDEO_STORY_BEATS_MAX} nhịp truyện`),
    cast: castList(VideoCastMember),
  })
  .strict()
export type VideoStoryInput = z.input<typeof VideoStory>
export type VideoStory = z.output<typeof VideoStory>

/** Cốt truyện nháp: chuỗi được rỗng, `beats` được rỗng. */
export const VideoStoryDraft = z
  .object({
    title: requiredText(false, VIDEO_STORY_TITLE_MAX, 'Tiêu đề', ''),
    logline: requiredText(false, VIDEO_STORY_LOGLINE_MAX, 'Ý chính', ''),
    beats: z.array(requiredText(false, VIDEO_STORY_BEAT_MAX, 'Nhịp truyện', '')).max(VIDEO_STORY_BEATS_MAX, `Tối đa ${VIDEO_STORY_BEATS_MAX} nhịp truyện`),
    cast: castList(VideoCastMemberDraft),
  })
  .strict()
export type VideoStoryDraftInput = z.input<typeof VideoStoryDraft>
export type VideoStoryDraft = z.output<typeof VideoStoryDraft>

/* ---------- Kịch bản (Story 10.2, bước 2; Story 10.3: người nói, cảnh 4–8 giây) ---------- */

export const VIDEO_SCENE_SHOT_MAX = 300
export const VIDEO_SCENE_LINE_MAX = 200
export const VIDEO_SCRIPT_TITLE_MAX = 80
export const VIDEO_HOOK_OPTIONS_MAX = 3
/** Story 10.6: 12 (trước là 8) — đủ cho video 60 giây. Mọi trần theo số cảnh (token AI, khung, clip) đi theo hằng này. */
export const VIDEO_SCENES_MAX = 12
/** Mỗi cảnh tối thiểu bấy nhiêu giây (thời lượng ngắn nhất Muse tạo). */
export const VIDEO_SCENE_MIN_SEC = 4
/** Trần mềm: cảnh dài hơn → khẩu hình dễ lệch (cảnh báo, không chặn). */
export const VIDEO_SCENE_MAX_SEC = 8
/** Tốc độ nói ước lượng (âm tiết / giây) — cùng tốc độ với `speechBudget`. */
export const VIDEO_SYLLABLES_PER_SEC = 4.5

/** Số cảnh tối đa cho một thời lượng: mỗi cảnh ≥ `VIDEO_SCENE_MIN_SEC`, không quá `VIDEO_SCENES_MAX`. */
export const maxScenesFor = (durationSec: number): number => Math.min(VIDEO_SCENES_MAX, Math.floor(durationSec / VIDEO_SCENE_MIN_SEC))

/** Số cảnh gợi ý theo thời lượng `[ít nhất, nhiều nhất]` (cảnh 6–8 giây). */
export const VIDEO_SCENE_COUNT_HINT: Record<VideoDuration, readonly [number, number]> = {
  5: [1, 1],
  10: [2, 2],
  15: [2, 2],
  20: [3, 3],
  30: [4, 5],
  45: [6, 8],
  60: [8, 10],
}

/** Số có tối đa 1 chữ số thập phân (sai số dấu phẩy động bỏ qua). */
const tenth = (n: number) => Math.abs(Math.round(n * 10) - n * 10) < 1e-6
const Second = z
  .number()
  .min(0)
  .max(Math.max(...VIDEO_DURATIONS))
  .refine(tenth, 'Giây làm tròn 0,1')

/** Người nói của một cảnh: `''` = giọng đọc thuyết minh hoặc không lời; ngược lại là khoá một vai trong dàn vai. */
export const VideoSpeaker = z.union([z.literal(''), VideoCastKey])
export type VideoSpeaker = z.infer<typeof VideoSpeaker>

const sceneShape = (strict: boolean) => ({
  startSec: Second,
  endSec: Second,
  shot: requiredText(strict, VIDEO_SCENE_SHOT_MAX, 'Mô tả cảnh', 'Nhập mô tả cảnh'),
  line: optionalText(strict, VIDEO_SCENE_LINE_MAX, 'Lời'),
  /** Story 10.3: tối đa MỘT người nói mỗi cảnh. Mặc định `''` để kịch bản 10.2 vẫn đọc được. */
  speaker: VideoSpeaker.default(''),
  /** Story 10.3: các vai có mặt trong cảnh. */
  onScreen: z
    .array(VideoCastKey)
    .max(VIDEO_CAST_MAX)
    .refine((keys) => new Set(keys).size === keys.length, 'Vai trong cảnh bị trùng')
    .default([]),
})

/** Một cảnh: mốc giây, mô tả cảnh (hành động, góc máy) và lời nói — tiếng Việt; `line` trống = không lời. */
export const VideoScene = z
  .object(sceneShape(true))
  .strict()
  .refine((s) => s.endSec > s.startSec, { message: 'Cảnh phải kết thúc sau khi bắt đầu', path: ['endSec'] })
export type VideoSceneInput = z.input<typeof VideoScene>
export type VideoScene = z.output<typeof VideoScene>

/** Cảnh nháp (Story 10.3): mô tả được rỗng, mốc giây chưa cần đúng thứ tự. */
export const VideoSceneDraft = z.object(sceneShape(false)).strict()
export type VideoSceneDraft = z.output<typeof VideoSceneDraft>

/** Kịch bản: ≤ 3 phương án cảnh mở đầu (cùng bắt đầu ở 0) + danh sách cảnh; `scenes[0]` là cảnh mở đầu đang chọn. */
export const VideoScript = z
  .object({
    title: requiredText(true, VIDEO_SCRIPT_TITLE_MAX, 'Tiêu đề', 'Nhập tiêu đề'),
    hookOptions: z
      .array(VideoScene)
      .min(1)
      .max(VIDEO_HOOK_OPTIONS_MAX)
      .refine((hooks) => hooks.every((h) => h.startSec === 0), 'Cảnh mở đầu bắt đầu ở giây 0'),
    scenes: z.array(VideoScene).min(1, 'Cần ít nhất 1 cảnh').max(VIDEO_SCENES_MAX, `Tối đa ${VIDEO_SCENES_MAX} cảnh`),
  })
  .strict()
export type VideoScriptInput = z.input<typeof VideoScript>
export type VideoScript = z.output<typeof VideoScript>

/** Kịch bản nháp (Story 10.3): tiêu đề / mô tả được rỗng, `hookOptions` / `scenes` được rỗng. */
export const VideoScriptDraft = z
  .object({
    title: requiredText(false, VIDEO_SCRIPT_TITLE_MAX, 'Tiêu đề', ''),
    hookOptions: z.array(VideoSceneDraft).max(VIDEO_HOOK_OPTIONS_MAX),
    scenes: z.array(VideoSceneDraft).max(VIDEO_SCENES_MAX, `Tối đa ${VIDEO_SCENES_MAX} cảnh`),
  })
  .strict()
export type VideoScriptDraftInput = z.input<typeof VideoScriptDraft>
export type VideoScriptDraft = z.output<typeof VideoScriptDraft>

/** Ngân sách lời (âm tiết) theo thời lượng: ~4,5 âm tiết / giây, chừa chỗ ngắt. */
export const speechBudget = (durationSec: number): number => Math.floor(durationSec * VIDEO_SYLLABLES_PER_SEC)

/** Số tiếng (âm tiết) tiếng Việt: tách theo khoảng trắng và gạch nối ("mi-li-lít" = 3 tiếng), bỏ dấu câu. */
export function countSyllables(text: string): number {
  return text
    .split(/[\s-]+/u)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean).length
}

/** Tổng âm tiết lời của các cảnh. */
export const scriptSyllables = (script: { scenes: readonly { line: string }[] }): number => script.scenes.reduce((n, s) => n + countSyllables(s.line), 0)

const round1 = (n: number) => Math.round(n * 10) / 10

interface Timed {
  startSec: number
  endSec: number
}

/**
 * Chuẩn hoá mốc giây của kịch bản (Story 10.3 — KHÔNG gộp cảnh: gộp hai cảnh của hai người nói phá luật "mỗi cảnh một
 * người nói"):
 * - co giãn theo tỉ lệ độ dài từng cảnh cho liền 0 → `durationSec`, làm tròn 0,1 giây (mọi cảnh dài 0 → chia đều);
 * - cảnh nào < `VIDEO_SCENE_MIN_SEC` thì mượn giây từ cảnh dài nhất, khi còn khả thi (số cảnh ≤ `maxScenesFor`);
 *   không khả thi thì giữ kết quả co giãn (`scriptIssues` báo lỗi);
 * - phương án cảnh mở đầu lấy đúng mốc của `scenes[0]`.
 * Thuần — dùng chung server (đầu ra AI, duyệt, tạo video) và web ("Chia lại thời gian").
 */
export function normalizeScript<S extends Timed, T extends { hookOptions: S[]; scenes: S[] }>(script: T, durationSec: number): T {
  const n = script.scenes.length
  if (!n) return script
  const lengths = script.scenes.map((s) => (Number.isFinite(s.endSec - s.startSec) ? Math.max(0, s.endSec - s.startSec) : 0))
  const total = lengths.reduce((a, b) => a + b, 0)
  const weights = total > 0 ? lengths : lengths.map(() => 1)
  const sum = total > 0 ? total : n
  const end = Math.round(durationSec * 10)
  // Mốc tính bằng phần mười giây (số nguyên) để mượn giây không sai số.
  const bounds = [0]
  let acc = 0
  for (let i = 0; i < n; i++) {
    acc += weights[i]!
    bounds.push(i === n - 1 ? end : Math.round((acc / sum) * durationSec * 10))
  }
  const tenths = script.scenes.map((_, i) => bounds[i + 1]! - bounds[i]!)
  const min = VIDEO_SCENE_MIN_SEC * 10
  if (n <= maxScenesFor(durationSec) && n * min <= end) {
    for (let guard = 0; guard < n * 100; guard++) {
      const i = tenths.findIndex((t) => t < min)
      if (i < 0) break
      const j = tenths.reduce((best, t, k) => (k !== i && (best < 0 || t > tenths[best]!) ? k : best), -1)
      const give = j < 0 ? 0 : Math.min(min - tenths[i]!, tenths[j]! - min)
      if (give <= 0) break
      tenths[i]! += give
      tenths[j]! -= give
    }
  }
  let at = 0
  const scenes = script.scenes.map((s, i) => {
    const startSec = at / 10
    at += tenths[i]!
    return { ...s, startSec, endSec: i === n - 1 ? durationSec : at / 10 }
  })
  const head = scenes[0]!
  const hookOptions = script.hookOptions.map((h) => ({ ...h, startSec: 0, endSec: head.endSec }))
  return { ...script, hookOptions, scenes }
}

/** Kịch bản có người nói nhưng người đó chưa có trong `onScreen` → thêm vào (chỉ khi `voice='dialogue'`). Thuần. */
export function withSpeakersOnScreen<T extends { hookOptions: VideoSceneDraft[]; scenes: VideoSceneDraft[] }>(script: T, voice: VideoVoice): T {
  if (voice !== 'dialogue') return script
  const fix = (s: VideoSceneDraft): VideoSceneDraft =>
    s.speaker && !s.onScreen.includes(s.speaker) && s.onScreen.length < VIDEO_CAST_MAX
      ? { ...s, onScreen: VIDEO_CAST_KEYS.filter((k) => k === s.speaker || s.onScreen.includes(k)) }
      : s
  return { ...script, hookOptions: script.hookOptions.map(fix), scenes: script.scenes.map(fix) }
}

/** Lỗi chặn duyệt + cảnh báo của một kịch bản. */
export interface ScriptIssues {
  blocking: string[]
  warnings: string[]
}

/**
 * Kiểm cấu trúc kịch bản (Story 10.3, thuần): chặn duyệt khi mốc giây không liền 0 → thời lượng, cảnh < 4 giây, quá
 * `maxScenesFor` cảnh, người nói không khớp kiểu giọng / dàn vai; chỉ cảnh báo khi cảnh > 8 giây, lời một cảnh vượt
 * `floor(giây × 4,5)` âm tiết, tổng lời vượt `speechBudget`, lời còn chữ số đọc được (như `spellNumbersVi`). Ô trống do
 * schema chặt bắt (không ở đây).
 */
export function scriptIssues(
  brief: Pick<VideoBriefDraft, 'durationSec' | 'voice'>,
  story: { cast: readonly { key: VideoCastKey }[] } | null,
  script: { scenes: readonly VideoSceneDraft[] },
): ScriptIssues {
  const blocking: string[] = []
  const warnings: string[] = []
  const d = brief.durationSec
  const scenes = script.scenes
  const keys = new Set<string>(story?.cast.map((c) => c.key) ?? [])
  if (!scenes.length) return { blocking: ['Cần ít nhất 1 cảnh'], warnings }
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6
  const contiguous = scenes.every((s, i) => (i === 0 ? same(s.startSec, 0) : same(s.startSec, scenes[i - 1]!.endSec)) && s.endSec > s.startSec)
  if (!contiguous || !same(scenes.at(-1)!.endSec, d)) blocking.push(`Mốc giây phải nối liền từ 0 tới ${d} — bấm "Chia lại thời gian"`)
  const max = maxScenesFor(d)
  if (scenes.length > max) blocking.push(`Tối đa ${max} cảnh cho ${d} giây`)
  scenes.forEach((s, i) => {
    const n = i + 1
    const sec = round1(s.endSec - s.startSec)
    const line = s.line.trim()
    if (sec < VIDEO_SCENE_MIN_SEC) blocking.push(`Cảnh ${n} ngắn hơn ${VIDEO_SCENE_MIN_SEC} giây — Muse tạo tối thiểu ${VIDEO_SCENE_MIN_SEC} giây`)
    if (brief.voice === 'dialogue' && line && !keys.has(s.speaker)) blocking.push(`Cảnh ${n}: chọn người nói`)
    if (brief.voice === 'voiceover' && s.speaker) blocking.push(`Cảnh ${n}: video dùng giọng đọc — bỏ người nói`)
    if (brief.voice === 'none' && line) blocking.push(`Cảnh ${n}: video không lời — xoá lời`)
    if (s.onScreen.some((k) => !keys.has(k))) blocking.push(`Cảnh ${n}: có vai không còn trong dàn vai`)
    if (sec > VIDEO_SCENE_MAX_SEC) warnings.push(`Cảnh ${n} dài hơn ${VIDEO_SCENE_MAX_SEC} giây — khẩu hình dễ lệch`)
    const used = countSyllables(line)
    const budget = Math.floor(Math.max(0, sec) * VIDEO_SYLLABLES_PER_SEC)
    if (used > budget) warnings.push(`Cảnh ${n}: lời ${used} âm tiết, quá ${budget} — nói không kịp`)
    // Chỉ báo số đọc được thành chữ (số dính chữ như "B5" là tên riêng — `spellNumbersVi` không đụng).
    if (spellNumbersVi(line) !== line) warnings.push(`Cảnh ${n}: lời còn chữ số — bấm "Đổi số thành chữ"`)
  })
  const used = scriptSyllables(script)
  const budget = speechBudget(d)
  if (used > budget) warnings.push(`Tổng lời ${used} / ${budget} âm tiết — dài quá, Muse có thể nói không kịp`)
  return { blocking, warnings }
}

/* ---------- Đọc số thành chữ (Story 10.3) ---------- */

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'] as const

/** Đọc một nhóm ba chữ số. `full` = nhóm đứng sau nhóm lớn hơn (đọc cả "không trăm", "linh"). */
function readTriple(n: number, full: boolean): string {
  const h = Math.floor(n / 100)
  const t = Math.floor((n % 100) / 10)
  const u = n % 10
  const words: string[] = []
  if (h > 0 || full) words.push(DIGITS[h]!, 'trăm')
  if (t === 0) {
    if (u > 0) words.push(...(h > 0 || full ? ['linh', DIGITS[u]!] : [DIGITS[u]!]))
  } else {
    words.push(t === 1 ? 'mười' : `${DIGITS[t]!} mươi`)
    if (u === 5) words.push('lăm')
    else if (u === 1 && t > 1) words.push('mốt')
    else if (u === 4 && t > 1) words.push('tư')
    else if (u > 0) words.push(DIGITS[u]!)
  }
  return words.join(' ')
}

const SCALES = ['', 'nghìn', 'triệu', 'tỷ'] as const

/** Số nguyên không âm tới hàng trăm tỷ → chữ tiếng Việt; lớn hơn → `null`. */
export function readIntegerVi(n: number): string | null {
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1e12) return null
  if (n === 0) return 'không'
  const groups: number[] = []
  for (let x = n; x > 0; x = Math.floor(x / 1000)) groups.push(x % 1000)
  const words: string[] = []
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]!
    if (g === 0) continue
    words.push(readTriple(g, words.length > 0))
    if (SCALES[i]) words.push(SCALES[i]!)
  }
  return words.join(' ')
}

/** Đơn vị liền sau số → chữ (khớp không phân biệt hoa thường; dài trước ngắn sau). */
const UNIT_WORDS: [string, string][] = [
  ['vnđ', 'đồng'],
  ['vnd', 'đồng'],
  ['đồng', 'đồng'],
  ['kg', 'ki-lô-gam'],
  ['ml', 'mi-li-lít'],
  ['cm', 'xăng-ti-mét'],
  ['mm', 'mi-li-mét'],
  ['k', 'nghìn'],
  ['g', 'gam'],
  ['l', 'lít'],
  ['m', 'mét'],
  ['đ', 'đồng'],
  ['₫', 'đồng'],
  ['%', 'phần trăm'],
]
const UNIT_OF = new Map(UNIT_WORDS)
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * Số: phần nguyên + các nhóm phân cách nghìn (`.` / `,` theo sau ĐÚNG 3 chữ số) + phần thập phân tuỳ chọn; đơn vị liền
 * sau (cách tối đa một dấu cách). Số dính chữ ở trước / sau (B5, 24h) không đụng tới.
 */
const NUMBER_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(\\d+(?:[.,]\\d{3}(?!\\d))*)(?:[.,](\\d+))?(?:\\s?(${UNIT_WORDS.map(([u]) => escapeRe(u)).join('|')}))?(?![\\p{L}\\p{N}])`,
  'giu',
)

function readNumberToken(intPart: string, decimals: string | undefined): string | null {
  const digits = intPart.replace(/[.,]/g, '')
  // Số mở đầu bằng 0 (mã, số điện thoại) → đọc từng chữ số.
  const int = digits.length > 1 && digits.startsWith('0') ? digits.split('').map((c) => DIGITS[Number(c)]!).join(' ') : readIntegerVi(Number(digits))
  if (int === null) return null
  if (decimals === undefined) return int
  const zeros = decimals.match(/^0*/)![0].length
  const rest = decimals.slice(zeros)
  const restWords = rest ? readIntegerVi(Number(rest)) : null
  if (rest && restWords === null) return null
  return [int, 'phẩy', ...Array<string>(zeros).fill('không'), ...(restWords ? [restWords] : [])].join(' ')
}

/**
 * Đổi số trong lời thành chữ tiếng Việt (Story 10.3, thuần, tất định): "Giá chỉ 199k, giảm 20%" → "Giá chỉ một trăm chín
 * mươi chín nghìn, giảm hai mươi phần trăm". Đọc đúng luật mười / mươi, mốt, lăm, tư, linh, "không trăm"; `.` / `,` theo
 * sau đúng 3 chữ số là phân cách nghìn, còn lại là thập phân ("phẩy"); đơn vị đ / ₫ / vnđ / vnd / đồng, k, %, kg, g, ml,
 * l, cm, mm, m. Không đụng chữ quanh số; số quá hàng trăm tỷ giữ nguyên.
 */
export function spellNumbersVi(text: string): string {
  return text.replace(NUMBER_RE, (match: string, intPart: string, decimals: string | undefined, unit: string | undefined) => {
    const words = readNumberToken(intPart, decimals)
    if (words === null) return match
    return unit ? `${words} ${UNIT_OF.get(unit.toLowerCase()) ?? unit}` : words
  })
}

/** `spellNumbersVi` cho mọi lời của kịch bản (cả phương án mở đầu). */
export function spellScriptNumbers<T extends { hookOptions: VideoSceneDraft[]; scenes: VideoSceneDraft[] }>(script: T): T {
  const fix = (s: VideoSceneDraft) => ({ ...s, line: spellNumbersVi(s.line) })
  return { ...script, hookOptions: script.hookOptions.map(fix), scenes: script.scenes.map(fix) }
}

/* ---------- Dấu bước (Story 10.3) ---------- */

/** JSON ổn định: khoá object theo thứ tự, bỏ trường `undefined` (như `JSON.stringify`). */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : stableJson(v))).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`
}

/**
 * Dấu nội dung một bước: JSON ổn định (khoá theo thứ tự) rồi băm FNV-1a 32 bit trên byte UTF-8, ra 8 ký tự hex. Thuần,
 * dùng chung server và web (duyệt = lưu dấu; bước sau ghi dấu bước trước lúc tạo để biết "Bước trước đã đổi").
 */
export function stepFingerprint(value: unknown): string {
  const text = stableJson(value)
  let hash = 0x811c9dc5
  const add = (byte: number) => {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (cp < 0x80) add(cp)
    else if (cp < 0x800) {
      add(0xc0 | (cp >> 6))
      add(0x80 | (cp & 0x3f))
    } else if (cp < 0x10000) {
      add(0xe0 | (cp >> 12))
      add(0x80 | ((cp >> 6) & 0x3f))
      add(0x80 | (cp & 0x3f))
    } else {
      add(0xf0 | (cp >> 18))
      add(0x80 | ((cp >> 12) & 0x3f))
      add(0x80 | ((cp >> 6) & 0x3f))
      add(0x80 | (cp & 0x3f))
    }
  }
  return hash.toString(16).padStart(8, '0')
}

/* ---------- Dự án video (Story 10.3) ---------- */

/** Các bước của quy trình. Thanh 6 bước: 1 Brief · 2 Kịch bản (`story` + `script`) · 3 Nhân vật · 4 Storyboard · 5 Video · 6 Hoàn thiện. */
export const VIDEO_PROJECT_STEPS = ['brief', 'story', 'script', 'characters', 'storyboard', 'video', 'finish'] as const
export const VideoProjectStep = z.enum(VIDEO_PROJECT_STEPS)
export type VideoProjectStep = z.infer<typeof VideoProjectStep>
/** Các bước đã làm (10.3: brief → video; 10.4 thêm `characters`; 10.5 thêm `storyboard`); bước khác hiện "Sắp có". */
export const VIDEO_PROJECT_ACTIVE_STEPS = ['brief', 'story', 'script', 'characters', 'storyboard', 'video'] as const satisfies readonly VideoProjectStep[]

/** Lịch sử phiên bản cốt truyện / kịch bản giữ tối đa bấy nhiêu bản. */
export const VIDEO_VERSIONS_MAX = 10
/** Góp ý cho AI sửa tối đa bấy nhiêu ký tự. */
export const VIDEO_FEEDBACK_MAX = 500
/** Danh sách dự án trả tối đa bấy nhiêu dự án mới sửa gần nhất. */
export const VIDEO_PROJECTS_LIST_MAX = 50
/** Tên dự án khi chưa có tiêu đề cốt truyện / tên sản phẩm. */
export const VIDEO_PROJECT_UNTITLED = 'Dự án mới'

/** Nguồn một phiên bản: AI viết mới · AI sửa theo góp ý · chủ shop sửa tay · lấy lại bản cũ. */
export const VIDEO_VERSION_SOURCES = ['ai', 'revise', 'manual', 'restore'] as const
export const VideoVersionSource = z.enum(VIDEO_VERSION_SOURCES)
export type VideoVersionSource = z.infer<typeof VideoVersionSource>

const versionOf = <T extends z.ZodType>(content: T) =>
  z.object({ id: z.uuid(), at: IsoDateTime, source: VideoVersionSource, feedback: z.string(), content })
export const VideoStoryVersion = versionOf(VideoStoryDraft)
export type VideoStoryVersion = z.output<typeof VideoStoryVersion>
export const VideoScriptVersion = versionOf(VideoScriptDraft)
export type VideoScriptVersion = z.output<typeof VideoScriptVersion>

/** Ảnh tham khảo theo thứ tự `brief.references`; `url` null = ảnh đã bị xoá. */
export const VideoReferenceUrl = z.object({ assetId: z.uuid(), url: z.url().nullable() })
export type VideoReferenceUrl = z.infer<typeof VideoReferenceUrl>

/** Vai → nhân vật thư viện (Story 10.4). Thiếu khoá = vai chưa gắn. */
export const VideoCharacterLinks = z
  .object({ c1: z.uuid().optional(), c2: z.uuid().optional(), c3: z.uuid().optional() })
  .strict()
export type VideoCharacterLinks = z.infer<typeof VideoCharacterLinks>

/** Trạng thái một ô ảnh của thư viện (đọc từ `media_assets`): chờ tạo / dùng được / lỗi (kể cả ảnh không còn). */
export const STUDIO_IMAGE_STATUSES = ['pending', 'ready', 'failed'] as const
export const StudioImageStatus = z.enum(STUDIO_IMAGE_STATUSES)
export type StudioImageStatus = z.infer<typeof StudioImageStatus>

/**
 * Một ô ảnh: `url` có khi `ready`. Ô `pending` quá `IMAGE_PENDING_MS` đọc ra `failed IMAGE_FAILED` (tạo lại được); ô không
 * còn trong DB → `url: null, status: 'failed'`.
 */
export const StudioImage = z.object({
  assetId: z.uuid(),
  url: z.url().nullable(),
  status: StudioImageStatus,
  errorCode: ImageErrorCode.nullable(),
})
export type StudioImage = z.infer<typeof StudioImage>

/** Một ảnh sẽ gửi Muse (Story 10.4) theo thứ tự, kèm nhãn tiếng Việt ("Sản phẩm — mặt trước", "Lan — chân dung"). */
export const VideoMuseImage = z.object({ assetId: z.uuid(), url: z.url().nullable(), label: z.string() })
export type VideoMuseImage = z.infer<typeof VideoMuseImage>

/* ---------- Video (job) ---------- */

/**
 * Một video đã lưu trên Cloudinary (`url` công khai, phát / tải trực tiếp). Story 10.6: `durationSec` = độ dài thật (Cloudinary
 * báo khi upload, video ghép lấy từ ffprobe); video cũ không có.
 */
export const StudioVideoDto = z.object({
  url: z.url(),
  bytes: z.number().int().nonnegative(),
  format: z.string(),
  durationSec: z.number().positive().optional(),
})
export type StudioVideoDto = z.infer<typeof StudioVideoDto>

/** Story 10.6: `full` = cả video một lần (10.1–10.3) · `scene` = clip một cảnh · `montage` = video ghép từ các clip đã chọn. */
export const VIDEO_JOB_KINDS = ['full', 'scene', 'montage'] as const
export const VideoJobKind = z.enum(VIDEO_JOB_KINDS)
export type VideoJobKind = z.infer<typeof VideoJobKind>

export const VideoJobDto = z.object({
  id: z.uuid(),
  /** Story 10.6: job cũ là `full`. */
  kind: VideoJobKind,
  /** Story 10.6: cảnh (0-based) của job `scene`; job khác → null. */
  sceneIndex: z.number().int().nonnegative().nullable(),
  idea: z.string().nullable(),
  prompt: z.string(),
  aspect: VideoAspect,
  /**
   * Giây: job `full` = thời lượng brief; `scene` = độ dài cảnh làm tròn lên (1–8); `montage` = độ dài thật từ ffprobe khi có,
   * không thì thời lượng brief.
   */
  durationSec: z.number().positive(),
  referenceCount: z.number().int().nonnegative(),
  /** Ảnh tham khảo theo thứ tự gửi Muse; `url` null = ảnh đã bị xoá (Tạo lại sẽ báo lỗi ảnh). */
  references: z.array(VideoReferenceUrl),
  status: VideoJobStatus,
  errorCode: VideoJobErrorCode.nullable(),
  videos: z.array(StudioVideoDto),
  createdAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
  /** Brief / kịch bản lưu kèm (Story 10.2); job tự viết prompt hoặc dữ liệu cũ hỏng → null. */
  brief: VideoBrief.nullable(),
  script: VideoScript.nullable(),
  /** Dự án tạo ra video (Story 10.3); null = tự viết prompt / video cũ / dự án đã xoá. */
  projectId: z.uuid().nullable(),
})
export type VideoJobDto = z.infer<typeof VideoJobDto>

/* ---------- Storyboard (Story 10.5) ---------- */

/** Giữ bấy nhiêu phương án khung gần nhất mỗi cảnh (cũ hơn rời danh sách; cron dọn sau 7 ngày). */
export const VIDEO_FRAME_CANDIDATES = 4
/** Ảnh tham khảo tối đa mỗi khung (bằng trần ảnh vào của Images API edits). */
export const VIDEO_FRAME_REFS_MAX = 4
/** Câu "Sửa khung" tối đa bấy nhiêu ký tự. */
export const VIDEO_FRAME_EDIT_MAX = 300

/**
 * Khung đầu của một cảnh (cùng thứ tự `script.scenes`). `image` = khung đang chọn; `candidates` mới nhất trước; `stale` =
 * mô tả cảnh / người trong cảnh / khung hình / ảnh tham khảo đã đổi so với lúc tạo khung đang chọn; `refs` = ảnh tham khảo
 * SẼ dùng nếu tạo khung lúc này (nhãn tiếng Việt).
 */
export const VideoFrameDto = z.object({
  index: z.number().int().nonnegative(),
  image: StudioImage.nullable(),
  candidates: z.array(StudioImage),
  stale: z.boolean(),
  refs: z.array(VideoMuseImage),
})
export type VideoFrameDto = z.infer<typeof VideoFrameDto>

/* ---------- Video từng cảnh + ghép (Story 10.6) ---------- */

/** Lượt đang chọn của một cảnh: job `scene` + vị trí video trong job. */
export const VideoClipPick = z.object({ jobId: z.uuid(), video: z.number().int().nonnegative() })
export type VideoClipPick = z.infer<typeof VideoClipPick>

/**
 * Clip của một cảnh (cùng thứ tự `script.scenes`). `prompt` = prompt SẼ gửi cho cảnh này (bản sửa tay nếu có; null = chưa
 * ghép prompt ở bước Video); `images` = ảnh sẽ gửi (`pickSceneImages`); `takes` ≤ `VIDEO_SCENE_TAKES`, mới nhất trước;
 * `stale` = bản đã chọn được tạo bằng prompt / ảnh khác bản hiện tại; `ready` = `pick` trỏ tới job `done` còn video đó.
 */
export const VideoSceneClipDto = z.object({
  index: z.number().int().nonnegative(),
  prompt: z.string().nullable(),
  promptManual: z.boolean(),
  images: z.array(VideoMuseImage),
  takes: z.array(VideoJobDto),
  pick: VideoClipPick.nullable(),
  checked: z.boolean(),
  stale: z.boolean(),
  ready: z.boolean(),
})
export type VideoSceneClipDto = z.infer<typeof VideoSceneClipDto>

/**
 * Một dự án video. `approved.*` chỉ `true` khi dấu đã duyệt bằng dấu hiện tại; `stale.*` = bước trước đã đổi so với lúc
 * viết bước này. `storyVersions` / `scriptVersions` mới nhất trước.
 */
export const VideoProjectDto = z.object({
  id: z.uuid(),
  /** `story.title`, không có thì `brief.productName`, không có nữa thì "Dự án mới". */
  title: z.string(),
  brief: VideoBriefDraft,
  story: VideoStoryDraft.nullable(),
  script: VideoScriptDraft.nullable(),
  prompt: z.string().nullable(),
  /** Prompt đã sửa tay (không phải bản AI ghép nguyên). */
  promptManual: z.boolean(),
  references: z.array(VideoReferenceUrl),
  /** Story 10.4: vai → nhân vật thư viện (có thể trỏ tới nhân vật đã bị xoá — bước 3 báo). */
  characterLinks: VideoCharacterLinks,
  /** Story 10.4: ảnh sẽ gửi Muse (≤ `VIDEO_REFERENCE_MAX`) theo thứ tự, kèm nhãn — `pickMuseImages`. */
  museImages: z.array(VideoMuseImage),
  /** Story 10.5: một khung cho mỗi cảnh của `script.scenes`, đúng thứ tự cảnh (chưa có kịch bản → rỗng). */
  storyboard: z.object({ frames: z.array(VideoFrameDto) }),
  /** Story 10.6: một clip cho mỗi cảnh + video ghép của dự án (mới nhất trước, ≤ `VIDEO_MONTAGES_MAX`). */
  clips: z.object({ scenes: z.array(VideoSceneClipDto), montages: z.array(VideoJobDto) }),
  revision: z.number().int().nonnegative(),
  approved: z.object({ brief: z.boolean(), story: z.boolean(), script: z.boolean(), characters: z.boolean(), storyboard: z.boolean() }),
  stale: z.object({ story: z.boolean(), script: z.boolean(), characters: z.boolean(), storyboard: z.boolean(), prompt: z.boolean() }),
  storyVersions: z.array(VideoStoryVersion),
  scriptVersions: z.array(VideoScriptVersion),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type VideoProjectDto = z.infer<typeof VideoProjectDto>

/** Một dòng danh sách dự án. `step` = bước xa nhất đã tới. */
export const VideoProjectSummary = z.object({
  id: z.uuid(),
  title: z.string(),
  productName: z.string(),
  step: VideoProjectStep,
  updatedAt: IsoDateTime,
})
export type VideoProjectSummary = z.infer<typeof VideoProjectSummary>

/** `GET /api/v1/studio/projects` — `VIDEO_PROJECTS_LIST_MAX` dự án mới sửa gần nhất. */
export const VideoProjectsResponse = z.object({ projects: z.array(VideoProjectSummary) })
export type VideoProjectsResponse = z.infer<typeof VideoProjectsResponse>

/** `POST /api/v1/studio/projects` → 201 `VideoProjectDto`: dự án mới với brief nháp, hoặc dựng từ một video 10.2 cũ. */
export const CreateVideoProjectRequest = z.union([
  z.object({ brief: VideoBriefDraft.optional() }).strict(),
  z.object({ fromJobId: z.uuid() }).strict(),
])
export type CreateVideoProjectRequest = z.input<typeof CreateVideoProjectRequest>

const Revision = z.number().int().nonnegative()

/** `PATCH /api/v1/studio/projects/:id` — lưu tự động (bản nháp lỏng); `revision` lệch → 409 `VERSION_CONFLICT`. */
export const PatchVideoProjectRequest = z
  .object({
    revision: Revision,
    brief: VideoBriefDraft.optional(),
    story: VideoStoryDraft.optional(),
    script: VideoScriptDraft.optional(),
    prompt: z.string().max(VIDEO_PROMPT_MAX, `Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`).optional(),
    /** Story 10.4: thay cả bảng vai → nhân vật (khoá không còn trong dàn vai bị bỏ khi lưu). */
    characterLinks: VideoCharacterLinks.optional(),
  })
  .strict()
export type PatchVideoProjectRequest = z.input<typeof PatchVideoProjectRequest>

/** `POST /api/v1/studio/projects/:id/approve` — duyệt một bước (kiểm chặt). */
export const ApproveVideoProjectRequest = z
  .object({ revision: Revision, step: z.enum(['brief', 'story', 'script', 'characters', 'storyboard']) })
  .strict()
export type ApproveVideoProjectRequest = z.input<typeof ApproveVideoProjectRequest>

/** `POST /api/v1/studio/projects/:id/keep` — "Giữ nguyên": bước này hết "Bước trước đã đổi", không gọi AI. */
export const KeepVideoProjectRequest = z
  .object({ revision: Revision, step: z.enum(['story', 'script', 'characters', 'storyboard', 'prompt']) })
  .strict()
export type KeepVideoProjectRequest = z.input<typeof KeepVideoProjectRequest>

/** `POST /api/v1/studio/projects/:id/{story|script|prompt}` — AI viết (có `feedback` và đã có bản → sửa theo góp ý). */
export const VideoAiRequest = z
  .object({
    revision: Revision,
    feedback: z.string().trim().max(VIDEO_FEEDBACK_MAX, `Góp ý tối đa ${VIDEO_FEEDBACK_MAX} ký tự`).optional(),
  })
  .strict()
export type VideoAiRequest = z.input<typeof VideoAiRequest>

/** `POST /api/v1/studio/projects/:id/restore` — lấy một phiên bản ra làm hiện tại. */
export const RestoreVersionRequest = z.object({ revision: Revision, kind: z.enum(['story', 'script']), versionId: z.uuid() }).strict()
export type RestoreVersionRequest = z.input<typeof RestoreVersionRequest>

/** Danh sách cảnh (index 0-based) 1–`VIDEO_SCENES_MAX`, không trùng. */
const SceneIndexes = z
  .array(z.number().int().nonnegative())
  .min(1, 'Chọn ít nhất 1 cảnh')
  .max(VIDEO_SCENES_MAX, `Tối đa ${VIDEO_SCENES_MAX} cảnh`)
  .refine((xs) => new Set(xs).size === xs.length, 'Cảnh bị trùng')

/** `POST /api/v1/studio/projects/:id/storyboard/frames` (Story 10.5) — mỗi cảnh (index 0-based) một ô ảnh AI mới. */
export const GenerateFramesRequest = z.object({ revision: Revision, scenes: SceneIndexes }).strict()
export type GenerateFramesRequest = z.input<typeof GenerateFramesRequest>

/** `POST /api/v1/studio/projects/:id/storyboard/frames/:index/edit` — AI sửa khung đang chọn theo một câu góp ý. */
export const EditFrameRequest = z
  .object({
    revision: Revision,
    instruction: z.string().trim().min(1, 'Nhập điều cần sửa').max(VIDEO_FRAME_EDIT_MAX, `Câu sửa tối đa ${VIDEO_FRAME_EDIT_MAX} ký tự`),
  })
  .strict()
export type EditFrameRequest = z.input<typeof EditFrameRequest>

/** `POST /api/v1/studio/projects/:id/storyboard/frames/:index/pick` — chọn một phương án làm khung. */
export const PickFrameRequest = z.object({ revision: Revision, assetId: z.uuid() }).strict()
export type PickFrameRequest = z.input<typeof PickFrameRequest>

/** `POST /api/v1/studio/projects/:id/clips` (Story 10.6) — mỗi cảnh (index 0-based) một job `scene`; cảnh đang chạy bị bỏ qua. */
export const CreateSceneClipsRequest = z.object({ revision: Revision, scenes: SceneIndexes }).strict()
export type CreateSceneClipsRequest = z.input<typeof CreateSceneClipsRequest>

/** `POST /api/v1/studio/projects/:id/clips/:index/prompt` — đặt bản sửa tay prompt cảnh; `null` = dùng lại bản ghép. */
export const SceneClipPromptRequest = z
  .object({
    revision: Revision,
    prompt: z
      .string()
      .trim()
      .min(VIDEO_PROMPT_MIN, `Prompt tối thiểu ${VIDEO_PROMPT_MIN} ký tự`)
      .max(VIDEO_PROMPT_MAX, `Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`)
      .nullable(),
  })
  .strict()
export type SceneClipPromptRequest = z.input<typeof SceneClipPromptRequest>

/** `POST /api/v1/studio/projects/:id/clips/:index/pick` — chọn một video của một lượt làm clip của cảnh. */
export const PickSceneClipRequest = z.object({ revision: Revision, jobId: z.uuid(), video: z.number().int().nonnegative() }).strict()
export type PickSceneClipRequest = z.input<typeof PickSceneClipRequest>

/** `POST /api/v1/studio/projects/:id/clips/:index/check` — tick / bỏ tick "Đạt" (chỉ khi cảnh đã có clip đã chọn). */
export const CheckSceneClipRequest = z.object({ revision: Revision, checked: z.boolean() }).strict()
export type CheckSceneClipRequest = z.input<typeof CheckSceneClipRequest>

/** `POST /api/v1/studio/projects/:id/montage` — ghép các clip đã chọn thành một video (job `montage`). */
export const CreateMontageRequest = z.object({ revision: Revision }).strict()
export type CreateMontageRequest = z.input<typeof CreateMontageRequest>

/* ---------- Request / response ---------- */

/** Lượt đăng nhập Muse đang chờ mã: email đã che (`c***@gmail.com`) + lúc mã hết hạn. */
export const MusePendingLogin = z.object({ contactHint: z.string(), expiresAt: IsoDateTime })
export type MusePendingLogin = z.infer<typeof MusePendingLogin>

/**
 * `GET /api/v1/studio/status`. `configured` = máy chủ đặt `VIDEO_STUDIO_URL` + `VIDEO_STUDIO_TOKEN`; `reachable` = sidecar
 * trả lời đúng token; `loggedIn` = phiên Muse còn dùng được.
 */
export const StudioStatusResponse = z.object({
  configured: z.boolean(),
  reachable: z.boolean(),
  loggedIn: z.boolean(),
  pendingLogin: MusePendingLogin.nullable(),
})
export type StudioStatusResponse = z.infer<typeof StudioStatusResponse>

/** `POST /api/v1/studio/muse/login` — gửi mã OTP tới email tài khoản Muse. */
export const MuseLoginRequest = z.object({ email: z.string().trim().pipe(z.email('Email chưa đúng định dạng').max(254)) }).strict()
export type MuseLoginRequest = z.infer<typeof MuseLoginRequest>

/** `POST /api/v1/studio/muse/confirm` — mã OTP Muse gửi qua email. */
export const MuseConfirmRequest = z
  .object({ otp: z.string().trim().regex(/^[A-Za-z0-9]{4,12}$/, 'Mã gồm 4–12 chữ số / chữ cái') })
  .strict()
export type MuseConfirmRequest = z.infer<typeof MuseConfirmRequest>

/**
 * Biến thể "tự viết prompt" / "Tạo lại" của `POST /api/v1/studio/jobs` (10.1 / 10.2). `referenceAssetIds` = ảnh tải lên
 * (`POST /media-assets`); có `brief` thì phải đúng thứ tự `brief.references` (server kiểm). `brief` / `script` lưu kèm để
 * "Tạo lại" / "Dùng lại kịch bản".
 */
export const CreateVideoJobPromptRequest = z
  .object({
    idea: z.string().trim().max(VIDEO_IDEA_MAX, `Ý tưởng tối đa ${VIDEO_IDEA_MAX} ký tự`).optional(),
    prompt: z
      .string()
      .trim()
      .min(VIDEO_PROMPT_MIN, `Prompt tối thiểu ${VIDEO_PROMPT_MIN} ký tự`)
      .max(VIDEO_PROMPT_MAX, `Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`),
    aspect: VideoAspect,
    /** Story 10.6: một lần chỉ tới `VIDEO_ONE_SHOT_MAX_SEC` (giới hạn một clip Muse). */
    durationSec: VideoDuration.refine((d) => d <= VIDEO_ONE_SHOT_MAX_SEC, VIDEO_ONE_SHOT_TOO_LONG),
    referenceAssetIds: z
      .array(z.uuid())
      .max(VIDEO_REFERENCE_MAX, `Tối đa ${VIDEO_REFERENCE_MAX} ảnh tham khảo`)
      .refine((ids) => new Set(ids).size === ids.length, 'Ảnh tham khảo bị trùng')
      .default([]),
    brief: VideoBrief.optional(),
    script: VideoScript.optional(),
  })
  .strict()
export type CreateVideoJobPromptRequest = z.input<typeof CreateVideoJobPromptRequest>
export type ParsedCreateVideoJobPromptRequest = z.output<typeof CreateVideoJobPromptRequest>

/** Biến thể "Tạo nhanh 1 lần" từ dự án (Story 10.3): server lấy prompt, brief, kịch bản, ảnh từ dự án. */
export const CreateProjectVideoJobRequest = z.object({ projectId: z.uuid() }).strict()
export type CreateProjectVideoJobRequest = z.infer<typeof CreateProjectVideoJobRequest>

/** `POST /api/v1/studio/jobs` → 202 `VideoJobDto` (`queued`): hợp của hai biến thể. */
export const CreateVideoJobRequest = z.union([CreateProjectVideoJobRequest, CreateVideoJobPromptRequest])
export type CreateVideoJobRequest = z.input<typeof CreateVideoJobRequest>
export type ParsedCreateVideoJobRequest = z.output<typeof CreateVideoJobRequest>

/** Parse body `POST /studio/jobs` theo đúng biến thể (có khoá `projectId` → biến thể dự án) để lỗi chỉ đúng ô. */
export function parseCreateVideoJobRequest(body: unknown): ParsedCreateVideoJobRequest {
  const isProject = typeof body === 'object' && body !== null && 'projectId' in body
  return isProject ? CreateProjectVideoJobRequest.parse(body) : CreateVideoJobPromptRequest.parse(body)
}

/** `GET /api/v1/studio/jobs` — mới nhất trước, tối đa `VIDEO_JOBS_LIST_MAX`. */
export const VideoJobsResponse = z.object({ jobs: z.array(VideoJobDto) })
export type VideoJobsResponse = z.infer<typeof VideoJobsResponse>

/* ---------- Thư viện nhân vật + bộ ảnh sản phẩm (Story 10.4) ---------- */

/** Năm góc ảnh của một nhân vật: chân dung chính (AI 4 phương án hoặc ảnh thật) + 4 góc phụ AI tạo TỪ chân dung. */
export const VIDEO_CHARACTER_ANGLES = ['front', 'left', 'right', 'profile', 'body'] as const
export const VideoCharacterAngle = z.enum(VIDEO_CHARACTER_ANGLES)
export type VideoCharacterAngle = z.infer<typeof VideoCharacterAngle>
export const VIDEO_CHARACTER_ANGLE_LABEL: Record<VideoCharacterAngle, string> = {
  front: 'Chân dung chính',
  left: '¾ trái',
  right: '¾ phải',
  profile: 'Nghiêng',
  body: 'Toàn thân',
}
/** Bốn góc phụ (trừ `front`). */
export const VIDEO_CHARACTER_EXTRA_ANGLES = ['left', 'right', 'profile', 'body'] as const satisfies readonly VideoCharacterAngle[]
export const VideoCharacterExtraAngle = z.enum(VIDEO_CHARACTER_EXTRA_ANGLES)
export type VideoCharacterExtraAngle = z.infer<typeof VideoCharacterExtraAngle>

/** Ba ảnh thật của một bộ sản phẩm: mặt trước (bắt buộc), mặt bên, cận nhãn. */
export const VIDEO_PRODUCT_ANGLES = ['front', 'side', 'label'] as const
export const VideoProductAngle = z.enum(VIDEO_PRODUCT_ANGLES)
export type VideoProductAngle = z.infer<typeof VideoProductAngle>
export const VIDEO_PRODUCT_ANGLE_LABEL: Record<VideoProductAngle, string> = {
  front: 'Mặt trước',
  side: 'Mặt bên',
  label: 'Cận nhãn',
}

export const VIDEO_CHARACTERS_MAX = 50
export const VIDEO_PRODUCT_SETS_MAX = 50
/** Mỗi lượt "AI tạo chân dung" ra bấy nhiêu phương án. */
export const VIDEO_PORTRAIT_CANDIDATES = 4
/** Giữ bấy nhiêu phương án gần nhất (cũ hơn bị bỏ khỏi danh sách; cron dọn sau 7 ngày). */
export const VIDEO_PORTRAIT_KEEP = 8
/** Mô tả nhận dạng cố định của nhân vật thư viện. */
export const VIDEO_LOOK_MAX = 500
export const VIDEO_CHARACTER_NAME_MAX = VIDEO_CAST_NAME_MAX
export const VIDEO_CHARACTER_VOICE_MAX = VIDEO_CAST_VOICE_MAX
export const VIDEO_PRODUCT_SET_NAME_MAX = 80
/** Ô tick bắt buộc khi tải ảnh người thật. */
export const VIDEO_CONSENT_TEXT = 'Tôi đã có sự đồng ý của người trong ảnh để dùng ảnh này tạo video AI'

const angleImages = z.object({
  front: StudioImage.nullable(),
  left: StudioImage.nullable(),
  right: StudioImage.nullable(),
  profile: StudioImage.nullable(),
  body: StudioImage.nullable(),
})

/** Nhân vật thư viện. `ready` = chân dung chính đang `ready`; `usedBy` = số dự án đang gắn. */
export const StudioCharacterDto = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Mô tả nhận dạng cố định (tiếng Việt) — prompt ảnh và prompt video dùng. */
  look: z.string(),
  voice: z.string(),
  /** Đã xác nhận có đồng ý của người trong ảnh thật. */
  consent: z.boolean(),
  revision: z.number().int().nonnegative(),
  /** Phương án chân dung AI, mới nhất trước (≤ `VIDEO_PORTRAIT_KEEP`). */
  candidates: z.array(StudioImage),
  angles: angleImages,
  ready: z.boolean(),
  usedBy: z.number().int().nonnegative(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type StudioCharacterDto = z.infer<typeof StudioCharacterDto>

/** `GET /api/v1/studio/characters` — mới sửa trước. */
export const StudioCharactersResponse = z.object({ characters: z.array(StudioCharacterDto) })
export type StudioCharactersResponse = z.infer<typeof StudioCharactersResponse>

/** Bộ ảnh sản phẩm thật. */
export const StudioProductSetDto = z.object({
  id: z.uuid(),
  name: z.string(),
  images: z.object({ front: StudioImage.nullable(), side: StudioImage.nullable(), label: StudioImage.nullable() }),
  revision: z.number().int().nonnegative(),
  usedBy: z.number().int().nonnegative(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type StudioProductSetDto = z.infer<typeof StudioProductSetDto>

/** `GET /api/v1/studio/product-sets` — mới sửa trước. */
export const StudioProductSetsResponse = z.object({ productSets: z.array(StudioProductSetDto) })
export type StudioProductSetsResponse = z.infer<typeof StudioProductSetsResponse>

const characterName = z
  .string()
  .trim()
  .min(1, 'Nhập tên nhân vật')
  .max(VIDEO_CHARACTER_NAME_MAX, `Tên tối đa ${VIDEO_CHARACTER_NAME_MAX} ký tự`)
const lookText = z.string().max(VIDEO_LOOK_MAX, `Mô tả tối đa ${VIDEO_LOOK_MAX} ký tự`)
const voiceText = z.string().max(VIDEO_CHARACTER_VOICE_MAX, `Giọng tối đa ${VIDEO_CHARACTER_VOICE_MAX} ký tự`)

/** `POST /api/v1/studio/characters` → 201. `look` được rỗng (AI tạo chân dung thì cần). `consent: true` = đã xác nhận. */
export const CreateStudioCharacterRequest = z
  .object({ name: characterName, look: lookText, voice: voiceText.optional(), consent: z.boolean().optional() })
  .strict()
export type CreateStudioCharacterRequest = z.input<typeof CreateStudioCharacterRequest>

/**
 * `PATCH /api/v1/studio/characters/:id` — lưu tự động (tên / mô tả / giọng giữ nguyên chuỗi người gõ, tên được rỗng giữa
 * lúc gõ) và gắn / bỏ ảnh từng góc. `revision` lệch → 409. Ảnh tải lên cần `consent` (đã có hoặc gửi `consent: true`).
 */
export const PatchStudioCharacterRequest = z
  .object({
    revision: Revision,
    name: z.string().max(VIDEO_CHARACTER_NAME_MAX, `Tên tối đa ${VIDEO_CHARACTER_NAME_MAX} ký tự`).optional(),
    look: lookText.optional(),
    voice: voiceText.optional(),
    consent: z.literal(true).optional(),
    angles: z
      .object({
        front: z.uuid().nullable().optional(),
        left: z.uuid().nullable().optional(),
        right: z.uuid().nullable().optional(),
        profile: z.uuid().nullable().optional(),
        body: z.uuid().nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
export type PatchStudioCharacterRequest = z.input<typeof PatchStudioCharacterRequest>

/** `POST /api/v1/studio/characters/:id/portraits` — AI tạo `VIDEO_PORTRAIT_CANDIDATES` chân dung. */
export const RevisionRequest = z.object({ revision: Revision }).strict()
export type RevisionRequest = z.input<typeof RevisionRequest>

/** `POST /api/v1/studio/characters/:id/angles` — AI tạo các góc phụ từ chân dung chính (mỗi góc một ô). */
export const GenerateAnglesRequest = z
  .object({
    revision: Revision,
    angles: z
      .array(VideoCharacterExtraAngle)
      .min(1, 'Chọn ít nhất 1 góc')
      .max(VIDEO_CHARACTER_EXTRA_ANGLES.length)
      .refine((xs) => new Set(xs).size === xs.length, 'Góc bị trùng'),
  })
  .strict()
export type GenerateAnglesRequest = z.input<typeof GenerateAnglesRequest>

const productSetName = z
  .string()
  .trim()
  .min(1, 'Nhập tên bộ ảnh')
  .max(VIDEO_PRODUCT_SET_NAME_MAX, `Tên tối đa ${VIDEO_PRODUCT_SET_NAME_MAX} ký tự`)

/** `POST /api/v1/studio/product-sets` → 201. Ảnh phải là ảnh chụp thật (tải lên) và `ready`; `front` bắt buộc. */
export const CreateStudioProductSetRequest = z
  .object({
    name: productSetName,
    images: z.object({ front: z.uuid('Cần ảnh mặt trước'), side: z.uuid().optional(), label: z.uuid().optional() }).strict(),
  })
  .strict()
export type CreateStudioProductSetRequest = z.input<typeof CreateStudioProductSetRequest>

/** `PATCH /api/v1/studio/product-sets/:id` — `front` không được bỏ (null). */
export const PatchStudioProductSetRequest = z
  .object({
    revision: Revision,
    name: productSetName.optional(),
    images: z
      .object({ front: z.uuid('Cần ảnh mặt trước').optional(), side: z.uuid().nullable().optional(), label: z.uuid().nullable().optional() })
      .strict()
      .optional(),
  })
  .strict()
export type PatchStudioProductSetRequest = z.input<typeof PatchStudioProductSetRequest>

/* ---------- Ảnh gửi Muse (Story 10.4) ---------- */

const PRODUCT_IMAGE_WORD: Record<VideoProductAngle, string> = { front: 'mặt trước', side: 'mặt bên', label: 'cận nhãn' }

/**
 * Ảnh gửi Muse là gì (để prompt ghi "Image N is …"). `angle: null` = ảnh sản phẩm lấy từ brief (không rõ góc). Story 10.5:
 * `frame` = khung mở đầu (khung cảnh 1 của storyboard đã duyệt).
 */
export type MuseImageRole =
  | { kind: 'product'; angle: VideoProductAngle | null }
  | { kind: 'character'; key: VideoCastKey; name: string }
  | { kind: 'style' }
  | { kind: 'frame' }

export interface MuseImagePick {
  assetId: string
  label: string
  role: MuseImageRole
}

export interface MuseImageInput {
  brief: { references: readonly VideoReference[] }
  /** Ảnh của bộ sản phẩm (id theo góc); null = brief không chọn bộ / bộ đã bị xoá. */
  productSet: { images: Partial<Record<VideoProductAngle, string>> } | null
  cast: readonly { key: VideoCastKey; name: string }[]
  /** Vai đã gắn nhân vật → id chân dung chính (null = chưa có / nhân vật đã bị xoá). Khoá thiếu = vai chưa gắn. */
  portraits: Partial<Record<VideoCastKey, string | null>>
  /** Ảnh có trong kho và đang `ready`. */
  isReady: (assetId: string) => boolean
  /** Story 10.5: khung cảnh 1 của storyboard đã duyệt — có và `ready` thì đứng đầu. */
  openingFrame?: string | null | undefined
}

/** Nhãn ảnh khung mở đầu (Story 10.5). */
export const OPENING_FRAME_LABEL = 'Khung mở đầu (cảnh 1)'

/**
 * Chọn ≤ `VIDEO_REFERENCE_MAX` ảnh gửi Muse theo thứ tự ưu tiên (Story 10.4, thuần — server và web dùng chung):
 * sản phẩm mặt trước → chân dung `c1` → sản phẩm cận nhãn → chân dung `c2` → sản phẩm mặt bên → chân dung `c3` → ảnh
 * `brief.references` còn lại theo thứ tự brief (bỏ ảnh vai trò `character` khi có ít nhất một vai đã gắn nhân vật). Không
 * có bộ sản phẩm → ô sản phẩm lấy lần lượt ảnh `product` của brief (như 10.3). Ảnh chưa `ready` / không còn → bỏ qua, lấy
 * ảnh kế; bỏ ảnh trùng. Ảnh `character` của brief (khi chưa vai nào gắn) gắn với vai `c1` như 10.3.
 * Story 10.5: `openingFrame` có và `ready` → đứng đầu (nhãn `OPENING_FRAME_LABEL`), 3 chỗ còn lại theo thứ tự trên.
 */
export function pickMuseImages(input: MuseImageInput): MuseImagePick[] {
  const out: MuseImagePick[] = []
  const used = new Set<string>()
  const push = (assetId: string | null | undefined, label: string, role: MuseImageRole): boolean => {
    if (out.length >= VIDEO_REFERENCE_MAX || !assetId || used.has(assetId) || !input.isReady(assetId)) return false
    used.add(assetId)
    out.push({ assetId, label, role })
    return true
  }
  const nameOf = (key: VideoCastKey) => input.cast.find((c) => c.key === key)?.name.trim() ?? ''
  const briefProducts = input.brief.references.filter((r) => r.role === 'product')
  let nextBriefProduct = 0
  const product = (angle: VideoProductAngle) => {
    if (input.productSet) {
      push(input.productSet.images[angle], `Sản phẩm — ${PRODUCT_IMAGE_WORD[angle]}`, { kind: 'product', angle })
      return
    }
    while (nextBriefProduct < briefProducts.length) {
      if (push(briefProducts[nextBriefProduct++]!.assetId, 'Sản phẩm', { kind: 'product', angle: null })) return
    }
  }
  const portrait = (key: VideoCastKey) => {
    if (!input.cast.some((c) => c.key === key)) return
    const name = nameOf(key) || 'Nhân vật'
    push(input.portraits[key], `${name} — chân dung`, { kind: 'character', key, name })
  }
  push(input.openingFrame, OPENING_FRAME_LABEL, { kind: 'frame' })
  product('front')
  portrait('c1')
  product('label')
  portrait('c2')
  product('side')
  portrait('c3')
  const linked = input.cast.some((c) => c.key in input.portraits)
  for (const r of input.brief.references) {
    if (r.role === 'character') {
      if (!linked) push(r.assetId, 'Nhân vật (ảnh brief)', { kind: 'character', key: 'c1', name: nameOf('c1') })
    } else if (r.role === 'product') push(r.assetId, 'Sản phẩm', { kind: 'product', angle: null })
    else push(r.assetId, 'Phong cách', { kind: 'style' })
  }
  return out
}

/* ---------- Ảnh tham khảo của một khung storyboard (Story 10.5) ---------- */

export type FrameRefInput = Omit<MuseImageInput, 'openingFrame'>

/**
 * Chọn ≤ `VIDEO_FRAME_REFS_MAX` ảnh tham khảo cho khung đầu của một cảnh (thuần — server và web dùng chung), theo thứ tự:
 * 1. sản phẩm mặt trước (không có bộ → ảnh `product` đầu tiên của brief còn dùng được);
 * 2. chân dung của người nói (`scene.speaker`);
 * 3. chân dung các vai khác trong `scene.onScreen`, theo thứ tự `c1` → `c3`;
 * 4. sản phẩm cận nhãn (chỉ khi có bộ);
 * 5. ảnh brief vai trò `style` đầu tiên còn dùng được.
 * Ảnh chưa `ready` / không còn / vai chưa gắn → bỏ qua, lấy ảnh kế; bỏ ảnh trùng. Nhãn như `pickMuseImages`.
 */
export function pickFrameRefs(scene: Pick<VideoSceneDraft, 'speaker' | 'onScreen'>, input: FrameRefInput): MuseImagePick[] {
  const out: MuseImagePick[] = []
  const used = new Set<string>()
  const push = (assetId: string | null | undefined, label: string, role: MuseImageRole): boolean => {
    if (out.length >= VIDEO_FRAME_REFS_MAX || !assetId || used.has(assetId) || !input.isReady(assetId)) return false
    used.add(assetId)
    out.push({ assetId, label, role })
    return true
  }
  const portrait = (key: VideoCastKey) => {
    const member = input.cast.find((c) => c.key === key)
    if (!member) return
    const name = member.name.trim() || 'Nhân vật'
    push(input.portraits[key], `${name} — chân dung`, { kind: 'character', key, name })
  }
  if (input.productSet) push(input.productSet.images.front, `Sản phẩm — ${PRODUCT_IMAGE_WORD.front}`, { kind: 'product', angle: 'front' })
  else input.brief.references.some((r) => r.role === 'product' && push(r.assetId, 'Sản phẩm', { kind: 'product', angle: null }))
  if (scene.speaker) portrait(scene.speaker)
  for (const key of VIDEO_CAST_KEYS) if (key !== scene.speaker && scene.onScreen.includes(key)) portrait(key)
  if (input.productSet) push(input.productSet.images.label, `Sản phẩm — ${PRODUCT_IMAGE_WORD.label}`, { kind: 'product', angle: 'label' })
  input.brief.references.some((r) => r.role === 'style' && push(r.assetId, 'Phong cách', { kind: 'style' }))
  return out
}

/* ---------- Ảnh gửi Muse của một clip cảnh (Story 10.6) ---------- */

export interface SceneImageInput extends FrameRefInput {
  /** Cảnh (0-based) — nhãn "Khung đầu cảnh n". */
  index: number
  /** Khung storyboard của cảnh — chỉ truyền khi storyboard đã duyệt; có và `ready` thì đứng đầu. */
  frame?: string | null | undefined
}

/** Nhãn ảnh khung đầu của clip cảnh `index` (0-based). */
export const sceneFrameLabel = (index: number) => `Khung đầu cảnh ${index + 1}`

/**
 * Chọn ≤ `VIDEO_REFERENCE_MAX` ảnh gửi Muse cho clip của MỘT cảnh (thuần — server và web dùng chung), theo thứ tự:
 * 1. khung storyboard của cảnh (`frame`, chỉ khi storyboard đã duyệt — vai trò `frame`);
 * 2. sản phẩm mặt trước (không có bộ → ảnh `product` đầu tiên của brief còn dùng được);
 * 3. chân dung người nói (`scene.speaker`);
 * 4. chân dung các vai khác trong `scene.onScreen`, theo thứ tự `c1` → `c3`;
 * 5. sản phẩm cận nhãn (chỉ khi có bộ).
 * Ảnh chưa `ready` / không còn / vai chưa gắn → bỏ qua, lấy ảnh kế; bỏ ảnh trùng. Nhãn như `pickMuseImages`.
 */
export function pickSceneImages(scene: Pick<VideoSceneDraft, 'speaker' | 'onScreen'>, ctx: SceneImageInput): MuseImagePick[] {
  const out: MuseImagePick[] = []
  const used = new Set<string>()
  const push = (assetId: string | null | undefined, label: string, role: MuseImageRole): boolean => {
    if (out.length >= VIDEO_REFERENCE_MAX || !assetId || used.has(assetId) || !ctx.isReady(assetId)) return false
    used.add(assetId)
    out.push({ assetId, label, role })
    return true
  }
  const portrait = (key: VideoCastKey) => {
    const member = ctx.cast.find((c) => c.key === key)
    if (!member) return
    const name = member.name.trim() || 'Nhân vật'
    push(ctx.portraits[key], `${name} — chân dung`, { kind: 'character', key, name })
  }
  push(ctx.frame, sceneFrameLabel(ctx.index), { kind: 'frame' })
  if (ctx.productSet) push(ctx.productSet.images.front, `Sản phẩm — ${PRODUCT_IMAGE_WORD.front}`, { kind: 'product', angle: 'front' })
  else ctx.brief.references.some((r) => r.role === 'product' && push(r.assetId, 'Sản phẩm', { kind: 'product', angle: null }))
  if (scene.speaker) portrait(scene.speaker)
  for (const key of VIDEO_CAST_KEYS) if (key !== scene.speaker && scene.onScreen.includes(key)) portrait(key)
  if (ctx.productSet) push(ctx.productSet.images.label, `Sản phẩm — ${PRODUCT_IMAGE_WORD.label}`, { kind: 'product', angle: 'label' })
  return out
}

/* ---------- Story 10.6: điều kiện tạo clip từng cảnh ---------- */

export const CLIPS_NEED_SCRIPT = 'Duyệt kịch bản (bước Kịch bản) trước khi tạo từng cảnh'
export const CLIPS_SCRIPT_STALE = 'Kịch bản cũ hơn bước trước — xem lại rồi duyệt kịch bản trước khi tạo từng cảnh'
export const CLIPS_NEED_CHARACTERS = 'Duyệt nhân vật (bước Nhân vật) trước khi tạo từng cảnh'
export const CLIPS_NEED_PROMPT = 'Ghép prompt (bước Video) trước khi tạo từng cảnh'
export const CLIPS_PROMPT_STALE = 'Prompt đã cũ — bấm "Viết lại" hoặc "Giữ nguyên" ở đầu bước Video trước khi tạo từng cảnh'

/**
 * Lý do chưa tạo được clip từng cảnh (null = được), theo thứ tự bước: kịch bản đã duyệt và không cũ → nhân vật đã duyệt và
 * không cũ → prompt từng cảnh đã có (`prompted`) → prompt không cũ. Dùng chung server (400 path `clips`) và web (khoá nút).
 */
export function sceneClipsBlocker(
  p: {
    approved: { script: boolean; characters: boolean }
    stale: { script: boolean; characters: boolean; prompt: boolean }
  },
  prompted: boolean,
): string | null {
  if (!p.approved.script) return CLIPS_NEED_SCRIPT
  if (p.stale.script) return CLIPS_SCRIPT_STALE
  if (!p.approved.characters || p.stale.characters) return CLIPS_NEED_CHARACTERS
  if (!prompted) return CLIPS_NEED_PROMPT
  if (p.stale.prompt) return CLIPS_PROMPT_STALE
  return null
}
