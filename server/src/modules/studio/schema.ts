// Bảng của module `studio` (Story 10.1, AD-1, AD-25): `video_jobs` — mỗi dòng một lượt "Tạo video" ở Xưởng video.
// - Khu riêng, KHÔNG nối vào bài đăng / chiến dịch: không FK tới `posts`, `pages`.
// - `reference_asset_ids`: id ảnh tải lên (`media_assets` của `content`) làm ảnh tham khảo — jsonb, không FK (ảnh có thể bị
//   xoá theo yêu cầu; job đang chờ / đang tạo giữ ảnh khỏi `content.media_gc` qua `studioReferenceImageIds`).
// - `videos`: video đã lưu Cloudinary (`resource_type: video`) — `{publicId, url, bytes, format}[]`, có đúng khi `done`.
// - `error_code` có đúng khi `failed` (`VideoJobErrorCode`).
// - Story 10.2: `brief` / `script` — brief + kịch bản của trình hướng dẫn (jsonb, `VideoBrief` / `VideoScript`) để "Tạo lại" /
//   "Dùng lại kịch bản"; null = tự viết prompt hoặc job trước 10.2. Đọc lại luôn qua schema (dòng hỏng → null).
import { VIDEO_ASPECTS, VIDEO_DURATIONS, VIDEO_JOB_STATUSES } from '@ottm/shared'
import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

const inList = (xs: readonly (string | number)[]) => sql.raw(xs.map((s) => (typeof s === 'number' ? String(s) : `'${s}'`)).join(', '))

/** Một video đã lưu (dạng lưu trong `video_jobs.videos`). */
export interface StoredStudioVideo {
  publicId: string
  url: string
  bytes: number
  format: string
}

export const videoJobs = pgTable(
  'video_jobs',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    /** Ý tưởng tiếng Việt (ô "Ý tưởng") — có thể trống khi chủ shop tự viết prompt. */
    idea: text('idea'),
    /** Prompt chủ shop gửi (AI viết hoặc tự gõ / sửa); prompt gửi Muse thêm dòng định dạng lúc chạy job. */
    prompt: text('prompt').notNull(),
    /** `VideoAspect`. */
    aspect: text('aspect').notNull(),
    /** `VideoDuration` (giây). */
    durationSec: integer('duration_sec').notNull(),
    referenceAssetIds: jsonb('reference_asset_ids').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** `VideoJobStatus`. */
    status: text('status').notNull().default('queued'),
    /** `VideoJobErrorCode` — có đúng khi `failed`. */
    errorCode: text('error_code'),
    videos: jsonb('videos').$type<StoredStudioVideo[]>().notNull().default(sql`'[]'::jsonb`),
    /** `VideoBrief` (Story 10.2) — `unknown` vì đọc lại phải qua schema. */
    brief: jsonb('brief').$type<unknown>(),
    /** `VideoScript` (Story 10.2). */
    script: jsonb('script').$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /** Lúc worker nhận job (`queued` → `running`). */
    startedAt: timestamp('started_at', { withTimezone: true, precision: 3 }),
    /** Lúc xong / lỗi. */
    finishedAt: timestamp('finished_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    index('video_jobs_created_at_idx').on(t.createdAt),
    index('video_jobs_status_idx').on(t.status),
    check('video_jobs_status_check', sql`${t.status} in (${inList(VIDEO_JOB_STATUSES)})`),
    check('video_jobs_aspect_check', sql`${t.aspect} in (${inList(VIDEO_ASPECTS)})`),
    check('video_jobs_duration_check', sql`${t.durationSec} in (${inList(VIDEO_DURATIONS)})`),
    check('video_jobs_error_code_check', sql`(${t.status} = 'failed') = (${t.errorCode} is not null)`),
  ],
)

export type VideoJobRow = typeof videoJobs.$inferSelect
