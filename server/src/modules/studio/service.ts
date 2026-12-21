// Xưởng video — phần chạy trong request (Story 10.1 / 10.2 / 10.3, AD-25): trạng thái sidecar + phiên Muse, đăng nhập OTP
// (chuyển tiếp sang sidecar), tạo / liệt kê / xoá video. AI viết cốt truyện / kịch bản / ghép prompt nằm ở `projects.ts`
// (Story 10.3: theo dự án, lưu trên server).
// - Không log email, OTP, brief, kịch bản, prompt; sidecar trả lỗi đã phân loại → mã API (`studioFailure`).
// - Story 10.2: job lưu kèm `brief` / `script` (jsonb) — đọc lại qua schema, dòng hỏng → null (không 500).
// - Story 10.3: job tạo từ dự án lưu `project_id` (xoá dự án → null).
// - Tạo video: kiểm cấu hình, ảnh tham khảo, phiên Muse, số video đang chạy → ghi `video_jobs` + enqueue `studio.generate`
//   cùng transaction. Job KHÔNG retry (Muse có thể đã trừ lượt) — chủ shop tự bấm tạo lại.
// - Story 10.6: job có `kind` — `full` (cả video), `scene` (clip một cảnh, tạo ở `clips.ts`), `montage` (video ghép). Thư viện
//   không liệt kê clip cảnh; trần `VIDEO_ACTIVE_JOBS_MAX` chỉ đếm `full` / `montage`, clip cảnh có trần riêng.
import {
  VIDEO_ACTIVE_JOBS_MAX,
  VIDEO_JOBS_LIST_MAX,
  VIDEO_SCENE_JOBS_ACTIVE_MAX,
  VideoBrief,
  VideoScript,
  normalizeScript,
  type ParsedCreateVideoJobPromptRequest,
  type StudioStatusResponse,
  type VideoAspect,
  type VideoJobDto,
  type VideoJobErrorCode,
  type VideoJobKind,
} from '@ottm/shared'
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { MediaStores } from '../../adapters/media/index.ts'
import type { StudioFailure, VideoStudioClient } from '../../adapters/video-studio/index.ts'
import { bossDbFor, type Db, type DbExecutor } from '../../platform/db/index.ts'
import { AppError } from '../../platform/errors/index.ts'
import type { JobSender } from '../../platform/jobs/index.ts'
import type { Logger } from '../../platform/log/index.ts'
import type { AiDeps } from '../ai/index.ts'
import { uploadedImagesById } from '../content/index.ts'
import { videoJobs, type VideoJobRow } from './schema.ts'

/** Job `running` quá lâu (worker chết / job hết hạn) → coi như lỗi. Lớn hơn hạn job `studio.generate` (900 giây). */
export const VIDEO_RUNNING_STALE_MS = 20 * 60_000
/**
 * Job `queued` quá lâu (worker không chạy) → coi như lỗi. Story 10.6: 4 giờ (trước 2 giờ) — video 12 cảnh xếp 12 lượt Muse
 * chạy lần lượt, lượt cuối có thể chờ vài giờ.
 */
export const VIDEO_QUEUED_STALE_MS = 4 * 60 * 60_000

/** Câu lỗi dưới ô ảnh tham khảo (`VALIDATION_FAILED` path `referenceAssetIds`). */
export const STUDIO_REFERENCE_MISSING = 'Ảnh tham khảo không còn — tải ảnh lên lại'
/** `referenceAssetIds` khác thứ tự / tập ảnh của `brief.references`. */
export const STUDIO_REFERENCE_MISMATCH = 'Ảnh tham khảo không khớp brief — mở lại bước 1 rồi thử lại'

export interface StudioDeps {
  db: Db
  studio: VideoStudioClient
  media: Pick<MediaStores, 'configured'>
  jobs: JobSender
  log?: Logger | undefined
  now?: (() => Date) | undefined
}

export type StudioPromptDeps = Pick<AiDeps, 'db' | 'events' | 'cipher' | 'openai' | 'log'> & { now?: () => Date }

/** Lỗi sidecar → lỗi API (5xx ẩn câu, FE đổi mã ra câu tiếng Việt). */
export function studioFailure(failure: StudioFailure): AppError {
  switch (failure.kind) {
    case 'NOT_CONFIGURED':
      return new AppError('STUDIO_NOT_CONFIGURED', 503, { message: 'VIDEO_STUDIO_URL / VIDEO_STUDIO_TOKEN chưa đặt' })
    case 'NOT_LOGGED_IN':
      return new AppError('MUSE_NOT_LOGGED_IN', 409, { message: 'Chưa đăng nhập Muse hoặc phiên đã hết' })
    case 'LOGIN_FAILED':
      return new AppError('MUSE_LOGIN_FAILED', 400, { message: 'Muse không gửi được mã hoặc mã không đúng' })
    case 'LOGIN_EXPIRED':
      return new AppError('MUSE_LOGIN_EXPIRED', 409, { message: 'Mã đã hết hạn — bấm Gửi mã lại' })
    case 'TIMEOUT':
      return new AppError('MUSE_TIMEOUT', 504)
    case 'MUSE_ERROR':
      return new AppError('MUSE_ERROR', 502)
    default:
      return new AppError('STUDIO_UNAVAILABLE', 503)
  }
}

const DISCONNECTED: StudioStatusResponse = { configured: true, reachable: false, loggedIn: false, pendingLogin: null }

/** Trạng thái Xưởng video: máy chủ đã cấu hình chưa, sidecar trả lời không, đã đăng nhập Muse chưa. Không ném. */
export async function getStudioStatus(deps: Pick<StudioDeps, 'studio' | 'log'>, signal?: AbortSignal): Promise<StudioStatusResponse> {
  if (!deps.studio.configured) return { configured: false, reachable: false, loggedIn: false, pendingLogin: null }
  const res = await deps.studio.status(signal)
  if (!res.ok) {
    // TOKEN_REJECTED = hai bên đặt token khác nhau (lỗi cấu hình, đáng để ý); không log gì khác của sidecar.
    deps.log?.warn({ kind: res.kind }, 'studio: sidecar không trả lời trạng thái')
    return { ...DISCONNECTED }
  }
  return { configured: true, reachable: true, loggedIn: res.loggedIn, pendingLogin: res.pendingLogin }
}

/** "Gửi mã": sidecar mở lượt đăng nhập Muse mới, Muse gửi OTP tới email. */
export async function startMuseLogin(deps: Pick<StudioDeps, 'studio'>, email: string): Promise<StudioStatusResponse> {
  const res = await deps.studio.startLogin({ email })
  if (!res.ok) throw studioFailure(res)
  return { configured: true, reachable: true, loggedIn: res.loggedIn, pendingLogin: res.pendingLogin }
}

/** "Xác nhận": nhập OTP — sidecar lưu phiên (mã hoá). */
export async function confirmMuseLogin(deps: Pick<StudioDeps, 'studio'>, otp: string): Promise<StudioStatusResponse> {
  const res = await deps.studio.confirmLogin(otp)
  if (!res.ok) throw studioFailure(res)
  return { configured: true, reachable: true, loggedIn: res.loggedIn, pendingLogin: res.pendingLogin }
}

/** "Đăng xuất Muse": sidecar xoá phiên đã lưu. Video đã tạo giữ nguyên. */
export async function logoutMuse(deps: Pick<StudioDeps, 'studio'>): Promise<StudioStatusResponse> {
  const res = await deps.studio.logout()
  if (!res.ok) throw studioFailure(res)
  return { configured: true, reachable: true, loggedIn: res.loggedIn, pendingLogin: res.pendingLogin }
}

/** Job đang chờ / đang tạo đã quá hạn (worker chết, job mất) — hiển thị như lỗi, cron `studio.sweep` chốt hẳn. */
export function isStaleVideoJob(row: Pick<VideoJobRow, 'status' | 'createdAt' | 'startedAt'>, now: Date): boolean {
  if (row.status === 'running') return now.getTime() - (row.startedAt ?? row.createdAt).getTime() > VIDEO_RUNNING_STALE_MS
  if (row.status === 'queued') return now.getTime() - row.createdAt.getTime() > VIDEO_QUEUED_STALE_MS
  return false
}

/** jsonb đọc lại qua schema — dữ liệu cũ / hỏng → null, không ném. */
function parseStored<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, value: unknown): T | null {
  if (value === null || value === undefined) return null
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * `images`: ảnh tham khảo còn trong kho (id → url); ảnh không có trong map hiện `url: null`. Story 10.6: video ghép báo độ
 * dài thật (ffprobe, lưu ở `videos[0].durationSec`) thay vì thời lượng brief.
 */
export function toVideoJobDto(row: VideoJobRow, now: Date, images: ReadonlyMap<string, { url: string }> = new Map()): VideoJobDto {
  const stale = isStaleVideoJob(row, now)
  const kind = row.kind as VideoJobKind
  const measured = kind === 'montage' ? row.videos[0]?.durationSec : undefined
  return {
    id: row.id,
    kind,
    sceneIndex: kind === 'scene' ? row.sceneIndex : null,
    idea: row.idea,
    prompt: row.prompt,
    aspect: row.aspect as VideoAspect,
    durationSec: measured && measured > 0 ? measured : row.durationSec,
    referenceCount: row.referenceAssetIds.length,
    references: row.referenceAssetIds.map((id) => ({ assetId: id, url: images.get(id)?.url ?? null })),
    status: stale ? 'failed' : (row.status as VideoJobDto['status']),
    errorCode: stale ? 'VIDEO_FAILED' : (row.errorCode as VideoJobErrorCode | null),
    videos: row.videos.map((v) => ({
      url: v.url,
      bytes: v.bytes,
      format: v.format,
      ...(typeof v.durationSec === 'number' && v.durationSec > 0 ? { durationSec: v.durationSec } : {}),
    })),
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: stale ? null : (row.finishedAt?.toISOString() ?? null),
    brief: parseStored<VideoBrief>(VideoBrief, row.brief),
    script: parseStored<VideoScript>(VideoScript, row.script),
    projectId: row.projectId,
  }
}

/** Thư viện: `VIDEO_JOBS_LIST_MAX` video mới nhất (Story 10.6: không gồm clip cảnh — clip chỉ hiện trong dự án). */
export async function listVideoJobs(db: DbExecutor, now: Date = new Date()): Promise<VideoJobDto[]> {
  const rows = await db
    .select()
    .from(videoJobs)
    .where(ne(videoJobs.kind, 'scene'))
    .orderBy(desc(videoJobs.createdAt), desc(videoJobs.id))
    .limit(VIDEO_JOBS_LIST_MAX)
  const images = await uploadedImagesById(db, rows.flatMap((r) => r.referenceAssetIds))
  return rows.map((r) => toVideoJobDto(r, now, images))
}

const invalidField = (path: string, message: string) => new AppError('VALIDATION_FAILED', 400, { message, details: [{ path: [path], message }] })

/**
 * Story 10.2: brief / kịch bản kèm theo phải khớp request — `referenceAssetIds` đúng thứ tự `brief.references`, khung hình /
 * thời lượng như brief, kịch bản chỉ đi cùng brief. Trả kịch bản đã chuẩn hoá mốc giây. Story 10.4: video từ dự án gửi
 * ảnh `museImages` (bộ sản phẩm + chân dung nhân vật) — không so với `brief.references` (`matchReferences = false`).
 */
function checkBriefInput(input: ParsedCreateVideoJobPromptRequest, matchReferences: boolean): VideoScript | null {
  const { brief, script } = input
  if (!brief) {
    if (script) throw invalidField('brief', 'Kịch bản cần kèm brief')
    return null
  }
  const ids = brief.references.map((r) => r.assetId)
  if (matchReferences && (ids.length !== input.referenceAssetIds.length || ids.some((id, i) => id !== input.referenceAssetIds[i]))) {
    throw invalidField('referenceAssetIds', STUDIO_REFERENCE_MISMATCH)
  }
  if (brief.aspect !== input.aspect || brief.durationSec !== input.durationSec) throw invalidField('brief', 'Brief không khớp khung hình / thời lượng')
  return script ? normalizeScript(script, brief.durationSec) : null
}

/**
 * Kiểm trước khi gửi việc cho sidecar (dùng chung tạo video / clip cảnh / ghép): sidecar + Cloudinary đã cấu hình, `needsMuse`
 * → sidecar trả lời + đã đăng nhập Muse. Trả ảnh tham khảo còn trong kho; thiếu ảnh nào → 400 path `referenceAssetIds`.
 */
export async function studioPreflight(
  deps: Pick<StudioDeps, 'db' | 'studio' | 'media'>,
  referenceAssetIds: readonly string[],
  needsMuse = true,
): Promise<Map<string, { url: string }>> {
  if (!deps.studio.configured) throw studioFailure({ ok: false, kind: 'NOT_CONFIGURED' })
  if (!deps.media.configured) throw new AppError('MEDIA_NOT_CONFIGURED', 500, { message: 'CLOUDINARY_URL chưa đặt' })
  const refs = await uploadedImagesById(deps.db, [...referenceAssetIds])
  if (referenceAssetIds.some((id) => !refs.has(id))) {
    throw new AppError('VALIDATION_FAILED', 400, {
      message: STUDIO_REFERENCE_MISSING,
      details: [{ path: ['referenceAssetIds'], message: STUDIO_REFERENCE_MISSING }],
    })
  }
  const status = await deps.studio.status()
  if (!status.ok) throw studioFailure(status)
  if (needsMuse && !status.loggedIn) throw studioFailure({ ok: false, kind: 'NOT_LOGGED_IN' })
  return new Map(refs)
}

/** Khoá tư vấn theo transaction (một chủ shop): hai lượt bấm cùng lúc không vượt trần job đang chạy. */
export async function lockVideoJobs(tx: DbExecutor): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('studio:video_jobs', 0))`)
}

/**
 * Số job đang chờ / đang tạo (chưa quá hạn) theo nhóm trần: `scene` = clip cảnh (`VIDEO_SCENE_JOBS_ACTIVE_MAX`), `video` = job
 * `full` / `montage` (`VIDEO_ACTIVE_JOBS_MAX`). Gọi sau `lockVideoJobs` trong cùng transaction.
 */
export async function activeVideoJobs(tx: DbExecutor, group: 'scene' | 'video', now: Date): Promise<number> {
  const rows = await tx
    .select({ status: videoJobs.status, createdAt: videoJobs.createdAt, startedAt: videoJobs.startedAt })
    .from(videoJobs)
    .where(and(inArray(videoJobs.status, ['queued', 'running']), group === 'scene' ? eq(videoJobs.kind, 'scene') : ne(videoJobs.kind, 'scene')))
  return rows.filter((r) => !isStaleVideoJob(r, now)).length
}

/** Trần job `full` / `montage` đang chạy → `STUDIO_BUSY`. */
export async function assertVideoSlot(tx: DbExecutor, now: Date): Promise<void> {
  if ((await activeVideoJobs(tx, 'video', now)) >= VIDEO_ACTIVE_JOBS_MAX) {
    throw new AppError('STUDIO_BUSY', 409, { message: `Đang tạo ${VIDEO_ACTIVE_JOBS_MAX} video — chờ xong rồi tạo tiếp` })
  }
}

/** Trần clip cảnh đang chạy: thêm `adding` clip nữa có vượt `VIDEO_SCENE_JOBS_ACTIVE_MAX` → `STUDIO_BUSY`. */
export async function assertSceneSlots(tx: DbExecutor, adding: number, now: Date): Promise<void> {
  const active = await activeVideoJobs(tx, 'scene', now)
  if (active + adding > VIDEO_SCENE_JOBS_ACTIVE_MAX) {
    throw new AppError('STUDIO_BUSY', 409, {
      message: `Đang tạo ${active} clip cảnh — tối đa ${VIDEO_SCENE_JOBS_ACTIVE_MAX} clip cùng lúc, chờ bớt rồi tạo tiếp`,
    })
  }
}

/**
 * "Tạo video" (`opts.projectId` = tạo từ dự án, Story 10.3). Chặn trước khi ghi: brief / kịch bản không khớp, sidecar / Cloudinary chưa cấu hình, ảnh tham khảo không
 * còn, sidecar không trả lời, chưa đăng nhập Muse, đã có `VIDEO_ACTIVE_JOBS_MAX` video đang chờ / đang tạo (`STUDIO_BUSY`).
 */
export async function createVideoJob(
  deps: StudioDeps,
  input: ParsedCreateVideoJobPromptRequest,
  opts: { projectId?: string | undefined } = {},
): Promise<VideoJobDto> {
  const script = checkBriefInput(input, !opts.projectId)
  const refs = await studioPreflight(deps, input.referenceAssetIds)
  const now = deps.now?.() ?? new Date()
  return deps.db.transaction(async (tx) => {
    await lockVideoJobs(tx)
    await assertVideoSlot(tx, now)
    const [row] = await tx
      .insert(videoJobs)
      .values({
        idea: input.idea || input.brief?.idea || null,
        prompt: input.prompt,
        aspect: input.aspect,
        durationSec: input.durationSec,
        referenceAssetIds: [...input.referenceAssetIds],
        brief: input.brief ?? null,
        script,
        projectId: opts.projectId ?? null,
        createdAt: now,
      })
      .returning()
    await deps.jobs.send('studio.generate', { videoJobId: row!.id }, { db: bossDbFor(tx) })
    return toVideoJobDto(row!, now, refs)
  })
}

/**
 * Xoá một video khỏi thư viện: xoá file Cloudinary trước (lỗi → `UPLOAD_FAILED`, giữ dòng để thử lại), rồi dòng, rồi
 * (cố gắng) file còn sót ở sidecar. Đang tạo → `VIDEO_JOB_RUNNING` (trừ khi đã kẹt quá hạn). Không có → 404.
 */
export async function deleteVideoJob(
  deps: Pick<StudioDeps, 'db' | 'studio' | 'log' | 'now'> & { media: Pick<MediaStores, 'publicStore'> },
  id: string,
): Promise<void> {
  const now = deps.now?.() ?? new Date()
  const [row] = await deps.db.select().from(videoJobs).where(eq(videoJobs.id, id))
  if (!row) throw new AppError('NOT_FOUND', 404, { message: 'Video không còn' })
  if (row.status === 'running' && !isStaleVideoJob(row, now)) {
    throw new AppError('VIDEO_JOB_RUNNING', 409, { message: 'Video đang tạo — chờ xong rồi xoá' })
  }
  for (const video of row.videos) {
    const res = await deps.media.publicStore.deleteVideo(video.publicId)
    if (!res.ok) {
      deps.log?.warn({ videoJobId: id, kind: res.kind }, 'studio: xoá video Cloudinary lỗi')
      throw new AppError('UPLOAD_FAILED', 502, { message: 'Chưa xoá được video trên kho — thử lại' })
    }
  }
  const deleted = await deps.db
    .delete(videoJobs)
    .where(and(eq(videoJobs.id, id), eq(videoJobs.status, row.status)))
    .returning({ id: videoJobs.id })
  if (!deleted.length) throw new AppError('VIDEO_JOB_RUNNING', 409, { message: 'Video vừa đổi trạng thái — thử lại' })
  if (deps.studio.configured) {
    const res = await deps.studio.deleteFiles(id)
    if (!res.ok) deps.log?.debug({ videoJobId: id, kind: res.kind }, 'studio: chưa xoá được file ở sidecar (sidecar tự dọn sau 3 ngày)')
  }
}
