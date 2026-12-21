// Bảng của module `studio` (Story 10.1, AD-1, AD-25): `video_jobs` — mỗi dòng một lượt "Tạo video" ở Xưởng video.
// - Khu riêng, KHÔNG nối vào bài đăng / chiến dịch: không FK tới `posts`, `pages`.
// - `reference_asset_ids`: id ảnh tải lên (`media_assets` của `content`) làm ảnh tham khảo — jsonb, không FK (ảnh có thể bị
//   xoá theo yêu cầu; job đang chờ / đang tạo giữ ảnh khỏi `content.media_gc` qua `studioKeptImageIds`).
// - `videos`: video đã lưu Cloudinary (`resource_type: video`) — `{publicId, url, bytes, format}[]`, có đúng khi `done`.
// - `error_code` có đúng khi `failed` (`VideoJobErrorCode`).
// - Story 10.2: `brief` / `script` — brief + kịch bản của trình hướng dẫn (jsonb, `VideoBrief` / `VideoScript`) để "Tạo lại" /
//   "Dùng lại kịch bản"; null = tự viết prompt hoặc job trước 10.2. Đọc lại luôn qua schema (dòng hỏng → null).
// - Story 10.3: `video_projects` — mỗi video là một dự án lưu trên server (brief nháp, cốt truyện, kịch bản, prompt, dấu
//   duyệt từng bước, lịch sử phiên bản). Dự án sinh nhiều job (`video_jobs.project_id`, xoá dự án → null; job vẫn chụp lại
//   brief / kịch bản lúc tạo để "Tạo lại" không phụ thuộc dự án đã sửa). jsonb đọc lại luôn qua schema (dòng hỏng → mặc định).
// - Story 10.4: thư viện dùng lại cho mọi video — `studio_characters` (tên, mô tả nhận dạng cố định, giọng, xác nhận đồng ý
//   ảnh thật, 5 góc ảnh + phương án chân dung) và `studio_product_sets` (bộ ảnh sản phẩm thật). Ảnh là id `media_assets`
//   trong jsonb, KHÔNG FK (như `reference_asset_ids`): ảnh có thể bị xoá theo yêu cầu riêng tư — DTO đọc ảnh mất thành
//   `failed`; cron `content.media_gc` giữ ảnh qua `studioKeptImageIds`. `video_projects` thêm `character_links` (vai →
//   nhân vật) và `characters_based_on` (dấu cốt truyện lúc gắn vai); `approvals` dùng thêm khoá `characters`.
// - Story 10.5: `video_projects.storyboard` — khung đầu từng cảnh `{frames: [{assetId, candidates, basedOn}]}` (id ô
//   `media_assets`, không FK; cron dọn giữ qua `studioKeptImageIds`); `approvals` dùng thêm khoá `storyboard`.
// - Story 10.6: video từng cảnh + ghép. `video_projects.prompt_parts` = phần model trả lúc ghép prompt (`{look, characters,
//   scenes}`, ghép prompt từng cảnh thuần từ đây); `video_projects.clips` = `{scenes: [{prompt, jobIds, pick, checked}]}`
//   theo vị trí cảnh (đồng bộ số cảnh mỗi lần ghi kịch bản, như `storyboard`). `video_jobs.kind` (`full` | `scene` |
//   `montage`), `scene_index` (job `scene`), `clips` (job `montage`: `{jobId, video}[]` theo thứ tự cảnh). Thời lượng: job
//   `scene` 1–`VIDEO_SCENE_MAX_SEC`, job khác thuộc `VIDEO_DURATIONS`.
import { VIDEO_ASPECTS, VIDEO_DURATIONS, VIDEO_JOB_KINDS, VIDEO_JOB_STATUSES, VIDEO_SCENE_MAX_SEC } from '@ottm/shared'
import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

const inList = (xs: readonly (string | number)[]) => sql.raw(xs.map((s) => (typeof s === 'number' ? String(s) : `'${s}'`)).join(', '))

/** Một video đã lưu (dạng lưu trong `video_jobs.videos`). */
export interface StoredStudioVideo {
  publicId: string
  url: string
  bytes: number
  format: string
  /** Story 10.6: độ dài thật (giây) — Cloudinary báo khi upload / ffprobe của video ghép; video cũ không có. */
  durationSec?: number
}

/** Story 10.6: một clip đã lưu của dự án (đọc lại luôn qua kiểm — `scene-clips.ts`). */
export interface StoredClip {
  /** Bản sửa tay prompt cảnh; null = dùng bản ghép từ `prompt_parts`. */
  prompt: string | null
  /** Job `scene` của cảnh, mới nhất trước (≤ `VIDEO_SCENE_TAKES`). */
  jobIds: string[]
  pick: { jobId: string; video: number } | null
  checked: boolean
}

/** Story 10.6: clip nguồn của job `montage` (theo thứ tự cảnh). */
export interface StoredMontageClip {
  jobId: string
  video: number
}

/** Dấu nội dung lúc duyệt từng bước (`stepFingerprint`); thiếu = chưa duyệt. */
export interface StoredApprovals {
  brief?: string
  story?: string
  script?: string
  /** Story 10.4. */
  characters?: string
  /** Story 10.5. */
  storyboard?: string
}

/** Story 10.5: một khung đã lưu (đọc lại luôn qua kiểm — `frames.ts`). `basedOn` = dấu khung lúc tạo / sửa / chọn / Giữ nguyên. */
export interface StoredFrame {
  assetId: string | null
  /** Phương án, mới nhất trước (≤ `VIDEO_FRAME_CANDIDATES`). */
  candidates: string[]
  basedOn: string | null
}

export const videoProjects = pgTable(
  'video_projects',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    /** `VideoBriefDraft` — `unknown` vì đọc lại phải qua schema. */
    brief: jsonb('brief').$type<unknown>().notNull(),
    /** `VideoStoryDraft`; null = chưa có cốt truyện. */
    story: jsonb('story').$type<unknown>(),
    /** Dấu brief lúc viết cốt truyện (lệch dấu hiện tại = "Bước trước đã đổi"). */
    storyBasedOn: text('story_based_on'),
    /** `VideoScriptDraft`; null = chưa có kịch bản. */
    script: jsonb('script').$type<unknown>(),
    /** Dấu cốt truyện (`{brief, story}`) lúc viết kịch bản. */
    scriptBasedOn: text('script_based_on'),
    /** Prompt Muse (AI ghép hoặc sửa tay). */
    prompt: text('prompt'),
    /** Dấu kịch bản (`{brief, story, script}`) lúc ghép prompt. */
    promptBasedOn: text('prompt_based_on'),
    promptManual: boolean('prompt_manual').notNull().default(false),
    /** Story 10.4: vai → nhân vật thư viện (`VideoCharacterLinks`) — `unknown` vì đọc lại phải qua schema. */
    characterLinks: jsonb('character_links').$type<unknown>().notNull().default(sql`'{}'::jsonb`),
    /** Story 10.4: dấu cốt truyện lúc gắn vai / Giữ nguyên / duyệt lần đầu (lệch = "Bước trước đã đổi"). */
    charactersBasedOn: text('characters_based_on'),
    /** Story 10.5: `{frames: StoredFrame[]}` theo vị trí cảnh — `unknown` vì đọc lại phải qua kiểm (dòng hỏng → rỗng). */
    storyboard: jsonb('storyboard').$type<unknown>().notNull().default(sql`'{"frames":[]}'::jsonb`),
    /** Story 10.6: `{look, characters, scenes}` model trả lúc ghép prompt (đã kiểm); null = chưa ghép bằng AI. */
    promptParts: jsonb('prompt_parts').$type<unknown>(),
    /** Story 10.6: `{scenes: StoredClip[]}` theo vị trí cảnh — `unknown` vì đọc lại phải qua kiểm (dòng hỏng → rỗng). */
    clips: jsonb('clips').$type<unknown>().notNull().default(sql`'{"scenes":[]}'::jsonb`),
    approvals: jsonb('approvals').$type<StoredApprovals>().notNull().default(sql`'{}'::jsonb`),
    /** Lịch sử cốt truyện / kịch bản (`VideoStoryVersion[]` / `VideoScriptVersion[]`, mới nhất trước, ≤ 10). */
    storyVersions: jsonb('story_versions').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    scriptVersions: jsonb('script_versions').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    /** Tăng mỗi lần ghi — lưu tự động / AI ghi kèm `revision` đã đọc, lệch → 409. */
    revision: integer('revision').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index('video_projects_updated_at_idx').on(t.updatedAt)],
)

export type VideoProjectRow = typeof videoProjects.$inferSelect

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
    /** `VideoDuration` (giây); Story 10.6: job `scene` = độ dài cảnh làm tròn lên (1–8). */
    durationSec: integer('duration_sec').notNull(),
    /** Story 10.6: `VideoJobKind` — job trước 10.6 là `full`. */
    kind: text('kind').notNull().default('full'),
    /** Story 10.6: cảnh (0-based) của job `scene`. */
    sceneIndex: integer('scene_index'),
    /** Story 10.6: job `montage` — `StoredMontageClip[]` theo thứ tự cảnh. */
    clips: jsonb('clips').$type<StoredMontageClip[]>(),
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
    /** Dự án tạo ra job (Story 10.3); null = tự viết prompt / job cũ / dự án đã xoá. */
    projectId: uuid('project_id').references(() => videoProjects.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /** Lúc worker nhận job (`queued` → `running`). */
    startedAt: timestamp('started_at', { withTimezone: true, precision: 3 }),
    /** Lúc xong / lỗi. */
    finishedAt: timestamp('finished_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    index('video_jobs_created_at_idx').on(t.createdAt),
    index('video_jobs_status_idx').on(t.status),
    index('video_jobs_project_id_idx').on(t.projectId),
    check('video_jobs_status_check', sql`${t.status} in (${inList(VIDEO_JOB_STATUSES)})`),
    check('video_jobs_aspect_check', sql`${t.aspect} in (${inList(VIDEO_ASPECTS)})`),
    check('video_jobs_kind_check', sql`${t.kind} in (${inList(VIDEO_JOB_KINDS)})`),
    check(
      'video_jobs_duration_check',
      sql`(${t.kind} = 'scene' and ${t.durationSec} between 1 and ${sql.raw(String(VIDEO_SCENE_MAX_SEC))}) or (${t.kind} <> 'scene' and ${t.durationSec} in (${inList(VIDEO_DURATIONS)}))`,
    ),
    check('video_jobs_scene_index_check', sql`(${t.kind} = 'scene') = (${t.sceneIndex} is not null)`),
    check('video_jobs_error_code_check', sql`(${t.status} = 'failed') = (${t.errorCode} is not null)`),
  ],
)

export type VideoJobRow = typeof videoJobs.$inferSelect

/** Story 10.4: nhân vật thư viện. `angles` = góc → id ảnh; `candidates` = phương án chân dung AI, mới nhất trước (≤ 8). */
export const studioCharacters = pgTable(
  'studio_characters',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    name: text('name').notNull(),
    /** Mô tả nhận dạng cố định (tiếng Việt). */
    look: text('look').notNull(),
    voice: text('voice').notNull().default(''),
    /** Lúc chủ shop xác nhận có đồng ý của người trong ảnh thật; null = chưa (không gắn được ảnh tải lên). */
    consentAt: timestamp('consent_at', { withTimezone: true, precision: 3 }),
    /** `Partial<Record<VideoCharacterAngle, assetId>>` — `unknown` vì đọc lại phải qua kiểm (dòng hỏng → bỏ phần hỏng). */
    angles: jsonb('angles').$type<unknown>().notNull().default(sql`'{}'::jsonb`),
    candidates: jsonb('candidates').$type<unknown>().notNull().default(sql`'[]'::jsonb`),
    revision: integer('revision').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index('studio_characters_updated_at_idx').on(t.updatedAt)],
)

export type StudioCharacterRow = typeof studioCharacters.$inferSelect

/** Story 10.4: bộ ảnh sản phẩm thật. `images` = góc → id ảnh tải lên (phải có `front`). */
export const studioProductSets = pgTable(
  'studio_product_sets',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    name: text('name').notNull(),
    /** `Partial<Record<VideoProductAngle, assetId>>`. */
    images: jsonb('images').$type<unknown>().notNull(),
    revision: integer('revision').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index('studio_product_sets_updated_at_idx').on(t.updatedAt)],
)

export type StudioProductSetRow = typeof studioProductSets.$inferSelect
