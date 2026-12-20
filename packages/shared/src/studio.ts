// Xưởng video (Story 10.1): khu riêng, KHÔNG nối vào luồng bài đăng / chiến dịch. Video tạo bằng Muse qua sidecar Python
// `video-studio/` (client Muse không chính thức); server gọi sidecar qua HTTP nội bộ, lưu video lên Cloudinary.
// - Đăng nhập Muse ngay trong app: email → "Gửi mã" → nhập OTP → "Xác nhận". Phiên Muse lưu (mã hoá) ở sidecar.
// - "AI viết prompt": ý tưởng tiếng Việt → model chữ viết prompt video tiếng Anh theo hồ sơ thương hiệu (feature
//   `studio_prompt`). Chủ shop sửa được prompt trước khi tạo.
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

/** Ý tưởng tiếng Việt cho "AI viết prompt". */
export const VIDEO_IDEA_MAX = 1000
/** Prompt gửi Muse (AI viết ≤ `VIDEO_AI_PROMPT_MAX`; chủ shop sửa được tới mốc này). */
export const VIDEO_PROMPT_MAX = 1500
export const VIDEO_PROMPT_MIN = 10
/** Prompt do AI viết (tiếng Anh) tối đa bấy nhiêu ký tự. */
export const VIDEO_AI_PROMPT_MAX = 1200
/** Ảnh tham khảo (ảnh sản phẩm tải lên) tối đa mỗi video. */
export const VIDEO_REFERENCE_MAX = 3
/** Số video đang chờ / đang tạo cùng lúc tối đa (Muse tạo tuần tự; tránh xếp hàng dài tốn lượt). */
export const VIDEO_ACTIVE_JOBS_MAX = 3
/** Thư viện trả tối đa bấy nhiêu video mới nhất. */
export const VIDEO_JOBS_LIST_MAX = 50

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

/** `POST /api/v1/studio/prompt` — ý tưởng tiếng Việt → prompt video tiếng Anh; `pageIds` để lấy hồ sơ thương hiệu chung. */
export const VideoPromptRequest = z
  .object({
    idea: z.string().trim().min(1, 'Nhập ý tưởng video').max(VIDEO_IDEA_MAX, `Ý tưởng tối đa ${VIDEO_IDEA_MAX} ký tự`),
    aspect: VideoAspect,
    durationSec: VideoDuration,
    hasReference: z.boolean().default(false),
    pageIds: z.array(z.uuid()).max(POST_TARGETS_MAX).optional(),
  })
  .strict()
export type VideoPromptRequest = z.input<typeof VideoPromptRequest>
export type ParsedVideoPromptRequest = z.output<typeof VideoPromptRequest>

export const VideoPromptResponse = z.object({ prompt: z.string().min(1).max(VIDEO_AI_PROMPT_MAX) })
export type VideoPromptResponse = z.infer<typeof VideoPromptResponse>

/** `POST /api/v1/studio/jobs` → 202 `VideoJobDto` (`queued`). `referenceAssetIds` = ảnh tải lên (`POST /media-assets`). */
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
  status: VideoJobStatus,
  errorCode: VideoJobErrorCode.nullable(),
  videos: z.array(StudioVideoDto),
  createdAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
})
export type VideoJobDto = z.infer<typeof VideoJobDto>

/** `GET /api/v1/studio/jobs` — mới nhất trước, tối đa `VIDEO_JOBS_LIST_MAX`. */
export const VideoJobsResponse = z.object({ jobs: z.array(VideoJobDto) })
export type VideoJobsResponse = z.infer<typeof VideoJobsResponse>
