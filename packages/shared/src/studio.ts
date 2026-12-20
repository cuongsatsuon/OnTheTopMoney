// Xưởng video (Story 10.1): khu riêng, KHÔNG nối vào luồng bài đăng / chiến dịch. Video tạo bằng Muse qua sidecar Python
// `video-studio/` (client Muse không chính thức); server gọi sidecar qua HTTP nội bộ, lưu video lên Cloudinary.
// - Đăng nhập Muse ngay trong app: email → "Gửi mã" → nhập OTP → "Xác nhận". Phiên Muse lưu (mã hoá) ở sidecar.
// - Story 10.2: trình hướng dẫn 3 bước — Brief → "AI viết kịch bản" (tiếng Việt, 3 cảnh mở đầu + danh sách cảnh có mốc
//   giây, feature `studio_script`) → "Ghép prompt" (AI dịch từng cảnh sang tiếng Anh, feature `studio_prompt`; server ghép
//   theo khuôn cố định: mốc giây, vai trò ảnh, lời tiếng Việt nguyên văn). Chủ shop sửa được kịch bản và prompt.
// - Video: job `studio.generate` (không retry — Muse có thể đã trừ lượt), thư viện liệt kê theo thời gian tạo.
import { z } from 'zod'
import { POST_TARGETS_MAX } from './content.ts'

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

/** Thời lượng (giây) — cũng chỉ nói trong prompt. */
export const VIDEO_DURATIONS = [5, 10, 15, 20, 30] as const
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
/** Số video đang chờ / đang tạo cùng lúc tối đa (Muse tạo tuần tự; tránh xếp hàng dài tốn lượt). */
export const VIDEO_ACTIVE_JOBS_MAX = 3
/** Thư viện trả tối đa bấy nhiêu video mới nhất. */
export const VIDEO_JOBS_LIST_MAX = 50

/* ---------- Brief (Story 10.2, bước 1) ---------- */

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

export const VideoReference = z.object({ assetId: z.uuid(), role: VideoReferenceRole }).strict()
export type VideoReference = z.infer<typeof VideoReference>

const optionalText = (max: number, label: string) => z.string().trim().max(max, `${label} tối đa ${max} ký tự`).default('')

/** Brief của một video. Chuỗi tuỳ chọn trống = không có. */
export const VideoBrief = z
  .object({
    productName: z
      .string()
      .trim()
      .min(1, 'Nhập tên sản phẩm')
      .max(VIDEO_PRODUCT_NAME_MAX, `Tên sản phẩm tối đa ${VIDEO_PRODUCT_NAME_MAX} ký tự`),
    idea: z.string().trim().min(1, 'Nhập thông điệp / ý tưởng').max(VIDEO_IDEA_MAX, `Ý tưởng tối đa ${VIDEO_IDEA_MAX} ký tự`),
    format: VideoFormat,
    benefits: optionalText(VIDEO_BENEFITS_MAX, 'Lợi ích'),
    offer: optionalText(VIDEO_OFFER_MAX, 'Ưu đãi'),
    /** Trống = không người (hoặc chỉ tay cầm sản phẩm). */
    character: optionalText(VIDEO_CHARACTER_MAX, 'Mô tả nhân vật'),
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
  })
  .strict()
export type VideoBriefInput = z.input<typeof VideoBrief>
export type VideoBrief = z.output<typeof VideoBrief>

/* ---------- Kịch bản (Story 10.2, bước 2) ---------- */

export const VIDEO_SCENE_SHOT_MAX = 300
export const VIDEO_SCENE_LINE_MAX = 200
export const VIDEO_SCRIPT_TITLE_MAX = 80
export const VIDEO_HOOK_OPTIONS_MAX = 3
export const VIDEO_SCENES_MAX = 8
/** Mỗi cảnh tối thiểu bấy nhiêu giây (ngắn hơn → gộp vào cảnh kề). */
export const VIDEO_SCENE_MIN_SEC = 1.5

/** Số cảnh gợi ý theo thời lượng `[ít nhất, nhiều nhất]`. */
export const VIDEO_SCENE_COUNT_HINT: Record<VideoDuration, readonly [number, number]> = {
  5: [1, 2],
  10: [2, 3],
  15: [3, 4],
  20: [4, 5],
  30: [5, 7],
}

/** Số có tối đa 1 chữ số thập phân (sai số dấu phẩy động bỏ qua). */
const tenth = (n: number) => Math.abs(Math.round(n * 10) - n * 10) < 1e-6
const Second = z
  .number()
  .min(0)
  .max(Math.max(...VIDEO_DURATIONS))
  .refine(tenth, 'Giây làm tròn 0,1')

/** Một cảnh: mốc giây, mô tả cảnh (hành động, góc máy) và lời nói — tiếng Việt; `line` trống = không lời. */
export const VideoScene = z
  .object({
    startSec: Second,
    endSec: Second,
    shot: z.string().trim().min(1, 'Nhập mô tả cảnh').max(VIDEO_SCENE_SHOT_MAX, `Mô tả cảnh tối đa ${VIDEO_SCENE_SHOT_MAX} ký tự`),
    line: z.string().trim().max(VIDEO_SCENE_LINE_MAX, `Lời tối đa ${VIDEO_SCENE_LINE_MAX} ký tự`).default(''),
  })
  .strict()
  .refine((s) => s.endSec > s.startSec, { message: 'Cảnh phải kết thúc sau khi bắt đầu', path: ['endSec'] })
export type VideoSceneInput = z.input<typeof VideoScene>
export type VideoScene = z.output<typeof VideoScene>

/** Kịch bản: ≤ 3 phương án cảnh mở đầu (cùng bắt đầu ở 0) + danh sách cảnh; `scenes[0]` là cảnh mở đầu đang chọn. */
export const VideoScript = z
  .object({
    title: z.string().trim().min(1, 'Nhập tiêu đề').max(VIDEO_SCRIPT_TITLE_MAX, `Tiêu đề tối đa ${VIDEO_SCRIPT_TITLE_MAX} ký tự`),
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

/** Ngân sách lời (âm tiết) theo thời lượng: ~4,5 âm tiết / giây, chừa chỗ ngắt. */
export const speechBudget = (durationSec: number): number => Math.floor(durationSec * 4.5)

/** Số tiếng (âm tiết) tiếng Việt: tách theo khoảng trắng, bỏ dấu câu. */
export function countSyllables(text: string): number {
  return text
    .split(/\s+/u)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean).length
}

/** Tổng âm tiết lời của các cảnh. */
export const scriptSyllables = (script: Pick<VideoScript, 'scenes'>): number => script.scenes.reduce((n, s) => n + countSyllables(s.line), 0)

const round1 = (n: number) => Math.round(n * 10) / 10

function joinCut(a: string, b: string, max: number): string {
  const joined = [a.trim(), b.trim()].filter(Boolean).join(' ')
  if (joined.length <= max) return joined
  const cut = joined.slice(0, max + 1)
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : joined.slice(0, max)).trim()
}

/**
 * Chuẩn hoá mốc giây của kịch bản: các cảnh nối liền từ 0 tới `durationSec` (co giãn theo tỉ lệ độ dài từng cảnh, làm tròn
 * 0,1 giây; cảnh cuối kết thúc đúng `durationSec`), cảnh ngắn hơn `VIDEO_SCENE_MIN_SEC` gộp vào cảnh kề (nối mô tả / lời).
 * Phương án cảnh mở đầu lấy đúng mốc của `scenes[0]`. Thuần — dùng chung server (đầu ra AI, body request) và web.
 */
export function normalizeScript(script: VideoScript, durationSec: number): VideoScript {
  if (!script.scenes.length) return script
  const lengths = script.scenes.map((s) => (Number.isFinite(s.endSec - s.startSec) ? Math.max(0, s.endSec - s.startSec) : 0))
  const total = lengths.reduce((a, b) => a + b, 0)
  const weights = total > 0 ? lengths : lengths.map(() => 1)
  const sum = total > 0 ? total : weights.length
  let acc = 0
  let scenes = script.scenes.map((s, i) => {
    const start = round1((acc / sum) * durationSec)
    acc += weights[i]!
    const end = i === script.scenes.length - 1 ? durationSec : round1((acc / sum) * durationSec)
    return { ...s, startSec: start, endSec: end }
  })
  // Gộp cảnh quá ngắn vào cảnh kề (sau nó; cảnh cuối thì cảnh trước) tới khi không còn cảnh ngắn hoặc chỉ còn 1 cảnh.
  for (;;) {
    const i = scenes.findIndex((s) => round1(s.endSec - s.startSec) < VIDEO_SCENE_MIN_SEC)
    if (i < 0 || scenes.length < 2) break
    const [a, b] = i < scenes.length - 1 ? [i, i + 1] : [i - 1, i]
    const first = scenes[a]!
    const second = scenes[b]!
    const merged = {
      ...first,
      startSec: first.startSec,
      endSec: second.endSec,
      shot: joinCut(first.shot, second.shot, VIDEO_SCENE_SHOT_MAX),
      line: joinCut(first.line, second.line, VIDEO_SCENE_LINE_MAX),
    }
    scenes = [...scenes.slice(0, a), merged, ...scenes.slice(b + 1)]
  }
  const head = scenes[0]!
  const hookOptions = script.hookOptions.map((h) => ({ ...h, startSec: 0, endSec: head.endSec }))
  return { ...script, hookOptions, scenes }
}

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

/** `POST /api/v1/studio/script` — brief → kịch bản tiếng Việt (AI, không lưu). */
export const VideoScriptRequest = z.object({ brief: VideoBrief }).strict()
export type VideoScriptRequest = z.input<typeof VideoScriptRequest>
export type ParsedVideoScriptRequest = z.output<typeof VideoScriptRequest>

export const VideoScriptResponse = z.object({ script: VideoScript })
export type VideoScriptResponse = z.infer<typeof VideoScriptResponse>

/** `POST /api/v1/studio/prompt` — brief + kịch bản → prompt Muse nhiều cảnh (tiếng Anh, lời tiếng Việt giữ nguyên văn). */
export const VideoPromptRequest = z.object({ brief: VideoBrief, script: VideoScript }).strict()
export type VideoPromptRequest = z.input<typeof VideoPromptRequest>
export type ParsedVideoPromptRequest = z.output<typeof VideoPromptRequest>

export const VideoPromptResponse = z.object({ prompt: z.string().min(1).max(VIDEO_AI_PROMPT_MAX) })
export type VideoPromptResponse = z.infer<typeof VideoPromptResponse>

/**
 * `POST /api/v1/studio/jobs` → 202 `VideoJobDto` (`queued`). `referenceAssetIds` = ảnh tải lên (`POST /media-assets`); có
 * `brief` thì phải đúng thứ tự `brief.references` (server kiểm). `brief` / `script` lưu kèm để "Tạo lại" / "Dùng lại kịch bản".
 */
export const CreateVideoJobRequest = z
  .object({
    idea: z.string().trim().max(VIDEO_IDEA_MAX, `Ý tưởng tối đa ${VIDEO_IDEA_MAX} ký tự`).optional(),
    prompt: z
      .string()
      .trim()
      .min(VIDEO_PROMPT_MIN, `Prompt tối thiểu ${VIDEO_PROMPT_MIN} ký tự`)
      .max(VIDEO_PROMPT_MAX, `Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`),
    aspect: VideoAspect,
    durationSec: VideoDuration,
    referenceAssetIds: z
      .array(z.uuid())
      .max(VIDEO_REFERENCE_MAX, `Tối đa ${VIDEO_REFERENCE_MAX} ảnh tham khảo`)
      .refine((ids) => new Set(ids).size === ids.length, 'Ảnh tham khảo bị trùng')
      .default([]),
    brief: VideoBrief.optional(),
    script: VideoScript.optional(),
  })
  .strict()
export type CreateVideoJobRequest = z.input<typeof CreateVideoJobRequest>
export type ParsedCreateVideoJobRequest = z.output<typeof CreateVideoJobRequest>

/** Một video đã lưu trên Cloudinary (`url` công khai, phát / tải trực tiếp). */
export const StudioVideoDto = z.object({ url: z.url(), bytes: z.number().int().nonnegative(), format: z.string() })
export type StudioVideoDto = z.infer<typeof StudioVideoDto>

export const VideoJobDto = z.object({
  id: z.uuid(),
  idea: z.string().nullable(),
  prompt: z.string(),
  aspect: VideoAspect,
  durationSec: VideoDuration,
  referenceCount: z.number().int().nonnegative(),
  /** Ảnh tham khảo theo thứ tự gửi Muse; `url` null = ảnh đã bị xoá (Tạo lại sẽ báo lỗi ảnh). */
  references: z.array(z.object({ assetId: z.uuid(), url: z.url().nullable() })),
  status: VideoJobStatus,
  errorCode: VideoJobErrorCode.nullable(),
  videos: z.array(StudioVideoDto),
  createdAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
  /** Brief / kịch bản lưu kèm (Story 10.2); job tự viết prompt hoặc dữ liệu cũ hỏng → null. */
  brief: VideoBrief.nullable(),
  script: VideoScript.nullable(),
})
export type VideoJobDto = z.infer<typeof VideoJobDto>

/** `GET /api/v1/studio/jobs` — mới nhất trước, tối đa `VIDEO_JOBS_LIST_MAX`. */
export const VideoJobsResponse = z.object({ jobs: z.array(VideoJobDto) })
export type VideoJobsResponse = z.infer<typeof VideoJobsResponse>
