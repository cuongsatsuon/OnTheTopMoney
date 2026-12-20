// Xưởng video — phần chạy trong request (Story 10.1 / 10.2, AD-25): trạng thái sidecar + phiên Muse, đăng nhập OTP (chuyển
// tiếp sang sidecar), "AI viết kịch bản" + "Ghép prompt" (model chữ, không lưu), tạo / liệt kê / xoá video.
// - Không log email, OTP, brief, kịch bản, prompt; sidecar trả lỗi đã phân loại → mã API (`studioFailure`).
// - Story 10.2: job lưu kèm `brief` / `script` (jsonb) — đọc lại qua schema, dòng hỏng → null (không 500).
// - Tạo video: kiểm cấu hình, ảnh tham khảo, phiên Muse, số video đang chạy → ghi `video_jobs` + enqueue `studio.generate`
//   cùng transaction. Job KHÔNG retry (Muse có thể đã trừ lượt) — chủ shop tự bấm tạo lại.
import {
  VIDEO_ACTIVE_JOBS_MAX,
  VIDEO_JOBS_LIST_MAX,
  VideoBrief,
  VideoScript,
  normalizeScript,
  type BrandProfileDto,
  type ParsedCreateVideoJobRequest,
  type ParsedVideoPromptRequest,
  type ParsedVideoScriptRequest,
  type StudioStatusResponse,
  type VideoAspect,
  type VideoDuration,
  type VideoJobDto,
  type VideoJobErrorCode,
  type VideoPromptResponse,
  type VideoScriptResponse,
} from '@ottm/shared'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { MediaStores } from '../../adapters/media/index.ts'
import type { StudioFailure, VideoStudioClient } from '../../adapters/video-studio/index.ts'
import { bossDbFor, type Db, type DbExecutor } from '../../platform/db/index.ts'
import { AppError } from '../../platform/errors/index.ts'
import type { JobSender } from '../../platform/jobs/index.ts'
import type { Logger } from '../../platform/log/index.ts'
import {
  assembleMusePrompt,
  buildVideoScenesPrompt,
  buildVideoScriptPrompt,
  generateText,
  parseVideoScenesOutput,
  parseVideoScriptOutput,
  type AiDeps,
  type VideoBrand,
} from '../ai/index.ts'
import { commonBrandProfile, uploadedImagesById } from '../content/index.ts'
import { videoJobs, type VideoJobRow } from './schema.ts'

/** Job `running` quá lâu (worker chết / job hết hạn) → coi như lỗi. Lớn hơn hạn job `studio.generate` (900 giây). */
export const VIDEO_RUNNING_STALE_MS = 20 * 60_000
/** Job `queued` quá lâu (worker không chạy) → coi như lỗi. */
export const VIDEO_QUEUED_STALE_MS = 2 * 60 * 60_000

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

/** Hồ sơ thương hiệu chung → phần prompt video dùng (không giá — không in giá lên video). */
function videoBrandOf(brand: BrandProfileDto | null): VideoBrand | null {
  if (!brand) return null
  return {
    name: brand.name,
    industry: brand.industry,
    audience: brand.audience,
    tones: brand.tones,
    colors: brand.colors,
    products: brand.products.map((p) => ({ name: p.name })),
    bannedWords: brand.bannedWords,
  }
}

const aiEmpty = (what: string) => new AppError('AI_PROVIDER_ERROR', 502, { message: `AI chưa ${what} được, thử lại.` })

/**
 * "AI viết kịch bản" (Story 10.2): brief + hồ sơ thương hiệu chung của các trang trong Phạm vi → kịch bản tiếng Việt
 * (`feature=studio_script`, structured output), chuẩn hoá mốc giây; `voice='none'` → mọi lời rỗng. Lỗi gateway ném lên
 * giữ nguyên mã; JSON rỗng / sai schema → `AI_PROVIDER_ERROR` 502. Không lưu, không log.
 */
export async function writeVideoScript(deps: StudioPromptDeps, input: ParsedVideoScriptRequest, signal: AbortSignal): Promise<VideoScriptResponse> {
  const { brief } = input
  const brand = videoBrandOf(await commonBrandProfile(deps.db, brief.pageIds))
  const prompt = buildVideoScriptPrompt({ brief, brand })
  const res = await generateText(deps, {
    feature: 'studio_script',
    instructions: prompt.instructions,
    input: prompt.input,
    maxOutputTokens: prompt.maxOutputTokens,
    jsonSchema: prompt.jsonSchema,
    signal,
  })
  const script = parseVideoScriptOutput(res.text, brief)
  if (!script) throw aiEmpty('viết kịch bản')
  return { script }
}

/**
 * "Ghép prompt" (Story 10.2): kịch bản đã duyệt → model chữ dịch từng cảnh sang tiếng Anh (`feature=studio_prompt`,
 * structured output; không thấy lời thoại) → server ghép prompt Muse theo khuôn cố định (`assembleMusePrompt`). Số cảnh lệch
 * / JSON hỏng → `AI_PROVIDER_ERROR` 502. Không lưu, không log.
 */
export async function writeVideoPrompt(deps: StudioPromptDeps, input: ParsedVideoPromptRequest, signal: AbortSignal): Promise<VideoPromptResponse> {
  const { brief } = input
  const script = normalizeScript(input.script, brief.durationSec)
  const brand = videoBrandOf(await commonBrandProfile(deps.db, brief.pageIds))
  const prompt = buildVideoScenesPrompt({ brief, script, brand })
  const res = await generateText(deps, {
    feature: 'studio_prompt',
    instructions: prompt.instructions,
    input: prompt.input,
    maxOutputTokens: prompt.maxOutputTokens,
    jsonSchema: prompt.jsonSchema,
    signal,
  })
  const scenes = parseVideoScenesOutput(res.text, script.scenes.length)
  if (!scenes) throw aiEmpty('ghép được prompt')
  return { prompt: assembleMusePrompt({ brief, script, scenes }) }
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

/** `images`: ảnh tham khảo còn trong kho (id → url); ảnh không có trong map hiện `url: null`. */
export function toVideoJobDto(row: VideoJobRow, now: Date, images: ReadonlyMap<string, { url: string }> = new Map()): VideoJobDto {
  const stale = isStaleVideoJob(row, now)
  return {
    id: row.id,
    idea: row.idea,
    prompt: row.prompt,
    aspect: row.aspect as VideoAspect,
    durationSec: row.durationSec as VideoDuration,
    referenceCount: row.referenceAssetIds.length,
    references: row.referenceAssetIds.map((id) => ({ assetId: id, url: images.get(id)?.url ?? null })),
    status: stale ? 'failed' : (row.status as VideoJobDto['status']),
    errorCode: stale ? 'VIDEO_FAILED' : (row.errorCode as VideoJobErrorCode | null),
    videos: row.videos.map((v) => ({ url: v.url, bytes: v.bytes, format: v.format })),
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: stale ? null : (row.finishedAt?.toISOString() ?? null),
    brief: parseStored<VideoBrief>(VideoBrief, row.brief),
    script: parseStored<VideoScript>(VideoScript, row.script),
  }
}

/** Thư viện: `VIDEO_JOBS_LIST_MAX` video mới nhất. */
export async function listVideoJobs(db: DbExecutor, now: Date = new Date()): Promise<VideoJobDto[]> {
  const rows = await db.select().from(videoJobs).orderBy(desc(videoJobs.createdAt), desc(videoJobs.id)).limit(VIDEO_JOBS_LIST_MAX)
  const images = await uploadedImagesById(db, rows.flatMap((r) => r.referenceAssetIds))
  return rows.map((r) => toVideoJobDto(r, now, images))
}

const invalidField = (path: string, message: string) => new AppError('VALIDATION_FAILED', 400, { message, details: [{ path: [path], message }] })

/**
 * Story 10.2: brief / kịch bản kèm theo phải khớp request — `referenceAssetIds` đúng thứ tự `brief.references`, khung hình /
 * thời lượng như brief, kịch bản chỉ đi cùng brief. Trả kịch bản đã chuẩn hoá mốc giây.
 */
function checkBriefInput(input: ParsedCreateVideoJobRequest): VideoScript | null {
  const { brief, script } = input
  if (!brief) {
    if (script) throw invalidField('brief', 'Kịch bản cần kèm brief')
    return null
  }
  const ids = brief.references.map((r) => r.assetId)
  if (ids.length !== input.referenceAssetIds.length || ids.some((id, i) => id !== input.referenceAssetIds[i])) {
    throw invalidField('referenceAssetIds', STUDIO_REFERENCE_MISMATCH)
  }
  if (brief.aspect !== input.aspect || brief.durationSec !== input.durationSec) throw invalidField('brief', 'Brief không khớp khung hình / thời lượng')
  return script ? normalizeScript(script, brief.durationSec) : null
}

/**
 * "Tạo video". Chặn trước khi ghi: brief / kịch bản không khớp, sidecar / Cloudinary chưa cấu hình, ảnh tham khảo không
 * còn, sidecar không trả lời, chưa đăng nhập Muse, đã có `VIDEO_ACTIVE_JOBS_MAX` video đang chờ / đang tạo (`STUDIO_BUSY`).
 */
export async function createVideoJob(deps: StudioDeps, input: ParsedCreateVideoJobRequest): Promise<VideoJobDto> {
  const script = checkBriefInput(input)
  if (!deps.studio.configured) throw studioFailure({ ok: false, kind: 'NOT_CONFIGURED' })
  if (!deps.media.configured) throw new AppError('MEDIA_NOT_CONFIGURED', 500, { message: 'CLOUDINARY_URL chưa đặt' })
  const refs = await uploadedImagesById(deps.db, input.referenceAssetIds)
  if (input.referenceAssetIds.some((id) => !refs.has(id))) {
    throw new AppError('VALIDATION_FAILED', 400, {
      message: STUDIO_REFERENCE_MISSING,
      details: [{ path: ['referenceAssetIds'], message: STUDIO_REFERENCE_MISSING }],
    })
  }
  const status = await deps.studio.status()
  if (!status.ok) throw studioFailure(status)
  if (!status.loggedIn) throw studioFailure({ ok: false, kind: 'NOT_LOGGED_IN' })
  const now = deps.now?.() ?? new Date()
  return deps.db.transaction(async (tx) => {
    // Một chủ shop: khoá tư vấn theo transaction để hai lượt bấm cùng lúc không vượt trần.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('studio:video_jobs', 0))`)
    const active = await tx
      .select({ status: videoJobs.status, createdAt: videoJobs.createdAt, startedAt: videoJobs.startedAt })
      .from(videoJobs)
      .where(inArray(videoJobs.status, ['queued', 'running']))
    if (active.filter((r) => !isStaleVideoJob(r, now)).length >= VIDEO_ACTIVE_JOBS_MAX) {
      throw new AppError('STUDIO_BUSY', 409, { message: `Đang tạo ${VIDEO_ACTIVE_JOBS_MAX} video — chờ xong rồi tạo tiếp` })
    }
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
