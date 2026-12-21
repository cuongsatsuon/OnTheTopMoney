// Xưởng video — phần chạy ở worker (Story 10.1, AD-25, AD-24):
// - `studio.generate`: nhận job `queued` → `running`, tải ảnh tham khảo (bản thu nhỏ) từ kho công khai, gọi sidecar tạo
//   video trên Muse, lấy từng file về và upload Cloudinary (`resource_type: video`), ghi `done`; lỗi nào cũng chốt
//   `failed` + mã (KHÔNG retry — Muse có thể đã trừ lượt). Xong / lỗi đều xoá file tạm ở sidecar.
// - Story 10.6: job `scene` (clip một cảnh) chạy cùng `studio.generate` — prompt không thêm thời lượng cả video. Worker
//   KHÔNG ghi dự án (ghi `revision` từ worker làm lượt AI dài của người dùng 409 và mất kết quả đã trả tiền): cảnh chưa có
//   bản chọn thì bản chọn được suy ra khi đọc (`projects.ts` `clipStatesOf`).
// - Story 10.6: `studio.concat` — job `montage`: lấy URL Cloudinary của các clip đã chọn, sidecar tải + chuẩn hoá + nối bằng
//   ffmpeg, worker lấy file ghép về và upload Cloudinary, ghi `done` + độ dài thật (ffprobe). Clip nguồn không còn (sidecar
//   `CLIP_UNAVAILABLE`) → `CLIP_MISSING`; ffmpeg lỗi / sidecar không với tới → `CONCAT_FAILED` / `STUDIO_UNAVAILABLE`, thử lại
//   một lần sau `retryDelay` (giữ file ở sidecar để lượt sau dùng lại); sidecar từ chối dữ liệu → `CONCAT_FAILED` không thử
//   lại. Xong / lỗi cuối đều xoá file ở sidecar. Không log URL clip.
// - `studio.sweep`: chốt job kẹt (worker chết / job hết hạn) — mọi loại job.
// - `studioKeptImageIds` (Story 10.4, trước là `studioReferenceImageIds`): ảnh Xưởng video `content.media_gc` phải giữ — ảnh
//   tham khảo của job đang chờ / đang tạo, ảnh brief của MỌI dự án (sửa lỗi 10.3: ảnh dự án làm dở quá 7 ngày bị dọn),
//   mọi ảnh của nhân vật (góc + phương án) và bộ sản phẩm thư viện.
// Không log prompt, URL ảnh, tên file của Muse.
import { z } from 'zod'
import type { VideoAspect, VideoJobErrorCode } from '@ottm/shared'
import { and, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { VIDEO_MAX_BYTES, type MediaErrorKind, type MediaStores, type PublicVideoMime } from '../../adapters/media/index.ts'
import type { StudioErrorKind, StudioImage, VideoStudioClient } from '../../adapters/video-studio/index.ts'
import type { Db, DbExecutor } from '../../platform/db/index.ts'
import type { Logger } from '../../platform/log/index.ts'
import { buildMuseVideoPrompt } from '../ai/index.ts'
import { uploadedImagesById } from '../content/index.ts'
import { detectImageMime } from '../profiles/index.ts'
import { frameImageIds, framesOf } from './frames.ts'
import { isUuid, libraryImageIds } from './library.ts'
import { videoJobs, videoProjects, type StoredStudioVideo, type VideoJobRow } from './schema.ts'
import { VIDEO_QUEUED_STALE_MS, VIDEO_RUNNING_STALE_MS } from './service.ts'

/** Giây chờ Muse trả video (sidecar `timeoutSec`). */
export const MUSE_WAIT_SEC = 540
/** Hạn chót cả lượt (chờ Muse + tải về + upload) — dưới hạn job `studio.generate` (900 giây). */
export const GENERATE_DEADLINE_MS = 870_000
/** Cạnh dài tối đa của ảnh tham khảo gửi Muse (bản thu nhỏ `c_limit` của Cloudinary). */
export const REFERENCE_MAX_SIDE = 2048
/** Story 10.6: hạn chót một lượt ghép (sidecar tải clip + ffmpeg ≤ 600 giây + tải về + upload) — dưới hạn job 900 giây. */
export const CONCAT_DEADLINE_MS = 870_000
/** Story 10.6: khung hình video ghép theo tỉ lệ (sidecar scale + pad mọi clip về đúng cỡ này). */
export const MONTAGE_SIZE: Record<VideoAspect, { width: number; height: number }> = {
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 720, height: 720 },
  '16:9': { width: 1280, height: 720 },
}

export interface StudioJobDeps {
  db: Db
  studio: VideoStudioClient
  media: MediaStores
  log?: Logger | undefined
  now?: (() => Date) | undefined
}

export type GenerateOutcome = 'done' | 'failed' | 'skipped'

const JobData = z.object({ videoJobId: z.uuid() })

const VIDEO_MIME: Record<string, PublicVideoMime> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }

/** Lỗi sidecar khi tạo → mã lỗi trên job. */
export function generateFailureCode(kind: StudioErrorKind): VideoJobErrorCode {
  switch (kind) {
    case 'NOT_CONFIGURED':
      return 'STUDIO_NOT_CONFIGURED'
    case 'NOT_LOGGED_IN':
      return 'MUSE_NOT_LOGGED_IN'
    case 'TIMEOUT':
      return 'MUSE_TIMEOUT'
    case 'MUSE_ERROR':
      return 'MUSE_ERROR'
    case 'CONCAT_FAILED':
      return 'CONCAT_FAILED'
    default:
      return 'STUDIO_UNAVAILABLE'
  }
}

const mediaFailureCode = (kind: MediaErrorKind): VideoJobErrorCode => (kind === 'MEDIA_NOT_CONFIGURED' ? 'MEDIA_NOT_CONFIGURED' : 'UPLOAD_FAILED')

class GenerateFailure extends Error {
  readonly code: VideoJobErrorCode
  /** Story 10.6: `false` = không thử lại dù mã thuộc nhóm thử lại (vd sidecar từ chối dữ liệu). */
  readonly retryable: boolean
  constructor(code: VideoJobErrorCode, reason: string, retryable = true) {
    super(reason)
    this.name = 'GenerateFailure'
    this.code = code
    this.retryable = retryable
  }
}

async function markFailed(db: DbExecutor, id: string, code: VideoJobErrorCode, now: Date): Promise<boolean> {
  const rows = await db
    .update(videoJobs)
    .set({ status: 'failed', errorCode: code, finishedAt: now })
    .where(and(eq(videoJobs.id, id), inArray(videoJobs.status, ['queued', 'running'])))
    .returning({ id: videoJobs.id })
  return rows.length > 0
}

async function loadReferences(deps: StudioJobDeps, ids: readonly string[], signal: AbortSignal): Promise<StudioImage[]> {
  if (!ids.length) return []
  const refs = await uploadedImagesById(deps.db, ids)
  const images: StudioImage[] = []
  for (const id of ids) {
    const ref = refs.get(id)
    if (!ref) throw new GenerateFailure('VIDEO_FAILED', 'reference_missing')
    const res = await deps.media.publicStore.download(ref.url, { maxSide: REFERENCE_MAX_SIDE, signal })
    if (!res.ok) throw new GenerateFailure(res.kind === 'MEDIA_NOT_CONFIGURED' ? 'MEDIA_NOT_CONFIGURED' : 'VIDEO_FAILED', `reference_${res.kind}`)
    const mime = detectImageMime(res.data)
    if (!mime) throw new GenerateFailure('VIDEO_FAILED', 'reference_not_image')
    images.push({ data: res.data, mime })
  }
  return images
}

/** Xoá video đã upload của lượt hỏng (cố gắng; lỗi chỉ log — `privacy.orphan_files` không quét video). */
async function discardUploaded(deps: StudioJobDeps, uploaded: readonly StoredStudioVideo[], videoJobId: string): Promise<void> {
  for (const v of uploaded) {
    const res = await deps.media.publicStore.deleteVideo(v.publicId)
    if (!res.ok) deps.log?.warn({ videoJobId, kind: res.kind }, 'studio: chưa xoá được video Cloudinary của lượt hỏng')
  }
}

/** Ném ra pg-boss để chạy lại lượt tạo khi sidecar đang bận lượt khác (job đã về `queued`; Muse chưa nhận lượt này). */
export class GenerateRetry extends Error {
  constructor() {
    super('generate_retry_BUSY')
    this.name = 'GenerateRetry'
  }
}

/**
 * Một lượt `studio.generate`. Lỗi nghiệp vụ chốt `failed` + mã. Riêng sidecar báo bận (503 `STUDIO_BUSY` — còn lượt tạo
 * khác, vd lượt mồ côi sau khi worker khởi động lại; chưa gọi Muse) khi pg-boss còn lượt retry → job về `queued` rồi ném
 * `GenerateRetry` (chờ `retryDelay` rồi thử lại); hết lượt → `STUDIO_UNAVAILABLE`.
 */
export async function handleGenerateJob(
  deps: StudioJobDeps,
  job: { data: unknown; signal?: AbortSignal | undefined; retryCount?: number | undefined; retryLimit?: number | undefined },
): Promise<GenerateOutcome> {
  const { videoJobId } = JobData.parse(job.data)
  const now = () => deps.now?.() ?? new Date()
  const [row] = await deps.db
    .update(videoJobs)
    .set({ status: 'running', startedAt: now() })
    .where(and(eq(videoJobs.id, videoJobId), eq(videoJobs.status, 'queued'), ne(videoJobs.kind, 'montage')))
    .returning()
  // Đã xoá / đã chạy / đã bị chốt kẹt / job ghép (đi `studio.concat`) → bỏ qua.
  if (!row) return 'skipped'

  const deadline = AbortSignal.timeout(GENERATE_DEADLINE_MS)
  const signal = job.signal ? AbortSignal.any([job.signal, deadline]) : deadline
  const uploaded: StoredStudioVideo[] = []
  const started = Date.now()
  // Đã ghi `done` → không gì sau đó được xoá video đã upload / chốt `failed` (Story 10.6: worker không ghi dự án — bản chọn
  // của clip cảnh suy ra khi đọc).
  let committed = false
  let busyRequeued = false
  try {
    if (!deps.studio.configured) throw new GenerateFailure('STUDIO_NOT_CONFIGURED', 'studio_not_configured')
    if (!deps.media.configured) throw new GenerateFailure('MEDIA_NOT_CONFIGURED', 'media_not_configured')
    const images = await loadReferences(deps, row.referenceAssetIds, signal)
    const prompt = buildMuseVideoPrompt({
      prompt: row.prompt,
      aspect: row.aspect as VideoAspect,
      durationSec: row.durationSec,
      hasReference: images.length > 0,
      scene: row.kind === 'scene',
    })
    const generated = await deps.studio.generate({ jobRef: row.id, prompt, images, timeoutSec: MUSE_WAIT_SEC, signal })
    if (!generated.ok) throw new GenerateFailure(generateFailureCode(generated.kind), `generate_${generated.kind}`)
    if (!generated.files.length) throw new GenerateFailure('VIDEO_FAILED', 'no_files')
    for (const file of generated.files) {
      const fetched = await deps.studio.fetchFile(row.id, file.name, { maxBytes: VIDEO_MAX_BYTES, signal })
      if (!fetched.ok) throw new GenerateFailure(fetched.kind === 'TOO_LARGE' ? 'UPLOAD_FAILED' : generateFailureCode(fetched.kind), `fetch_${fetched.kind}`)
      const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()
      const stored = await deps.media.publicStore.putVideo({ data: fetched.data, mime: VIDEO_MIME[ext] ?? 'video/mp4' })
      if (!stored.ok) throw new GenerateFailure(mediaFailureCode(stored.kind), `upload_${stored.kind}`)
      uploaded.push(storedVideoOf(stored))
    }
    const done = await deps.db
      .update(videoJobs)
      .set({ status: 'done', videos: uploaded, finishedAt: now() })
      .where(and(eq(videoJobs.id, row.id), eq(videoJobs.status, 'running')))
      .returning({ id: videoJobs.id })
    if (!done.length) {
      // Bị chốt kẹt / xoá trong lúc chạy → không giữ video mồ côi.
      await discardUploaded(deps, uploaded, row.id)
      return 'skipped'
    }
    committed = true
    deps.log?.info({ videoJobId: row.id, videos: uploaded.length, reused: generated.reused, downloadErrors: generated.downloadErrors, ms: Date.now() - started }, 'studio: tạo video xong')
    return 'done'
  } catch (err) {
    if (committed) return 'done'
    const code: VideoJobErrorCode = err instanceof GenerateFailure ? err.code : signal.aborted ? 'MUSE_TIMEOUT' : 'VIDEO_FAILED'
    if (err instanceof GenerateFailure) deps.log?.warn({ videoJobId: row.id, code, reason: err.message, ms: Date.now() - started }, 'studio: tạo video lỗi')
    else if (signal.aborted) deps.log?.warn({ videoJobId: row.id, code, ms: Date.now() - started }, 'studio: tạo video quá giờ')
    else deps.log?.error({ videoJobId: row.id, errName: err instanceof Error ? err.name : typeof err }, 'studio: tạo video lỗi không lường trước')
    await discardUploaded(deps, uploaded, row.id)
    // Sidecar bận → chưa có gì ở sidecar cho job này: trả về hàng chờ, không xoá file (lượt đang chạy là của job khác).
    if (err instanceof GenerateFailure && err.message === 'generate_BUSY' && (job.retryCount ?? 0) < (job.retryLimit ?? 0)) {
      const requeued = await deps.db
        .update(videoJobs)
        .set({ status: 'queued', startedAt: null })
        .where(and(eq(videoJobs.id, row.id), eq(videoJobs.status, 'running')))
        .returning({ id: videoJobs.id })
      if (requeued.length) {
        busyRequeued = true
        throw new GenerateRetry()
      }
    }
    await markFailed(deps.db, row.id, code, now())
    return 'failed'
  } finally {
    if (deps.studio.configured && !busyRequeued) {
      const res = await deps.studio.deleteFiles(row.id).catch(() => null)
      if (res && !res.ok) deps.log?.debug({ videoJobId: row.id, kind: res.kind }, 'studio: chưa xoá được file ở sidecar')
    }
  }
}

/** Video đã upload → dạng lưu (kèm độ dài Cloudinary báo, nếu có). */
function storedVideoOf(stored: { publicId: string; url: string; bytes: number; format: string; durationSec?: number | undefined }): StoredStudioVideo {
  return {
    publicId: stored.publicId,
    url: stored.url,
    bytes: stored.bytes,
    format: stored.format,
    ...(stored.durationSec ? { durationSec: stored.durationSec } : {}),
  }
}

/**
 * Story 10.6: URL Cloudinary của các clip nguồn (theo thứ tự cảnh) của job ghép. Job nguồn không còn / chưa `done` / video
 * không còn → `CLIP_MISSING`.
 */
async function montageClipUrls(db: DbExecutor, row: VideoJobRow): Promise<string[]> {
  const clips = row.clips ?? []
  if (clips.length < 2) throw new GenerateFailure('CLIP_MISSING', 'clips_too_few')
  const ids = [...new Set(clips.map((c) => c.jobId).filter(isUuid))]
  const sources = ids.length ? await db.select().from(videoJobs).where(inArray(videoJobs.id, ids)) : []
  const byId = new Map(sources.map((s) => [s.id, s]))
  return clips.map((c) => {
    const source = byId.get(c.jobId)
    const video = source?.status === 'done' ? source.videos[c.video] : undefined
    if (!video) throw new GenerateFailure('CLIP_MISSING', 'clip_missing')
    return video.url
  })
}

/** Lỗi ghép có thể qua khi chạy lại (ffmpeg / sidecar tạm hỏng) — còn lượt retry thì trả job về `queued` và ném. */
const CONCAT_RETRYABLE: ReadonlySet<VideoJobErrorCode> = new Set(['CONCAT_FAILED', 'STUDIO_UNAVAILABLE'])

/** Ném ra pg-boss để chạy lại lượt ghép (job đã về `queued`). */
export class ConcatRetry extends Error {
  readonly code: VideoJobErrorCode
  constructor(code: VideoJobErrorCode) {
    super(`concat_retry_${code}`)
    this.name = 'ConcatRetry'
    this.code = code
  }
}

/**
 * Một lượt `studio.concat` (Story 10.6). Lỗi nghiệp vụ chốt `failed` + mã; riêng lỗi ghép tạm (`CONCAT_FAILED`,
 * `STUDIO_UNAVAILABLE`) khi pg-boss còn lượt retry (`retryCount < retryLimit`) → job về `queued` rồi ném `ConcatRetry`.
 */
export async function handleConcatJob(
  deps: StudioJobDeps,
  job: { data: unknown; signal?: AbortSignal | undefined; retryCount?: number | undefined; retryLimit?: number | undefined },
): Promise<GenerateOutcome> {
  const { videoJobId } = JobData.parse(job.data)
  const now = () => deps.now?.() ?? new Date()
  const [row] = await deps.db
    .update(videoJobs)
    .set({ status: 'running', startedAt: now() })
    .where(and(eq(videoJobs.id, videoJobId), eq(videoJobs.status, 'queued'), eq(videoJobs.kind, 'montage')))
    .returning()
  if (!row) return 'skipped'

  const deadline = AbortSignal.timeout(CONCAT_DEADLINE_MS)
  const signal = job.signal ? AbortSignal.any([job.signal, deadline]) : deadline
  const uploaded: StoredStudioVideo[] = []
  const started = Date.now()
  let committed = false
  // Thử lại → giữ file ở sidecar: lượt sau gọi lại cùng `jobRef` dùng lại video đã ghép (vd server hết giờ chờ trong lúc
  // sidecar vẫn ghép xong).
  let keepSidecarFiles = false
  try {
    if (!deps.studio.configured) throw new GenerateFailure('STUDIO_NOT_CONFIGURED', 'studio_not_configured')
    if (!deps.media.configured) throw new GenerateFailure('MEDIA_NOT_CONFIGURED', 'media_not_configured')
    const urls = await montageClipUrls(deps.db, row)
    const size = MONTAGE_SIZE[row.aspect as VideoAspect] ?? MONTAGE_SIZE['9:16']
    const result = await deps.studio.concat({ jobRef: row.id, clips: urls.map((url) => ({ url })), ...size, signal })
    if (!result.ok) {
      // Clip nguồn không còn ở Cloudinary → tạo lại cảnh đó. Sidecar từ chối dữ liệu (host không cho phép, 422) → lỗi ghép,
      // không thử lại (chạy lại cũng vậy) và không bảo người dùng tạo lại cảnh.
      if (result.kind === 'CLIP_UNAVAILABLE') throw new GenerateFailure('CLIP_MISSING', 'concat_CLIP_UNAVAILABLE')
      if (result.kind === 'INVALID_REQUEST') throw new GenerateFailure('CONCAT_FAILED', 'concat_INVALID_REQUEST', false)
      throw new GenerateFailure(generateFailureCode(result.kind), `concat_${result.kind}`)
    }
    const file = result.files[0]!
    const fetched = await deps.studio.fetchFile(row.id, file.name, { maxBytes: VIDEO_MAX_BYTES, signal })
    if (!fetched.ok) throw new GenerateFailure(fetched.kind === 'TOO_LARGE' ? 'UPLOAD_FAILED' : generateFailureCode(fetched.kind), `fetch_${fetched.kind}`)
    const stored = await deps.media.publicStore.putVideo({ data: fetched.data, mime: 'video/mp4' })
    if (!stored.ok) throw new GenerateFailure(mediaFailureCode(stored.kind), `upload_${stored.kind}`)
    // Độ dài: ffprobe của sidecar (chính xác hơn số Cloudinary báo).
    uploaded.push({ ...storedVideoOf(stored), durationSec: Math.round(result.durationSec * 100) / 100 })
    const done = await deps.db
      .update(videoJobs)
      .set({ status: 'done', videos: uploaded, finishedAt: now() })
      .where(and(eq(videoJobs.id, row.id), eq(videoJobs.status, 'running')))
      .returning({ id: videoJobs.id })
    if (!done.length) {
      await discardUploaded(deps, uploaded, row.id)
      return 'skipped'
    }
    committed = true
    deps.log?.info({ videoJobId: row.id, clips: urls.length, ms: Date.now() - started }, 'studio: ghép video xong')
    return 'done'
  } catch (err) {
    if (committed) return 'done'
    const code: VideoJobErrorCode = err instanceof GenerateFailure ? err.code : signal.aborted ? 'CONCAT_FAILED' : 'VIDEO_FAILED'
    const retryable = CONCAT_RETRYABLE.has(code) && !(err instanceof GenerateFailure && !err.retryable)
    if (err instanceof GenerateFailure) deps.log?.warn({ videoJobId: row.id, code, reason: err.message, ms: Date.now() - started }, 'studio: ghép video lỗi')
    else if (signal.aborted) deps.log?.warn({ videoJobId: row.id, code, ms: Date.now() - started }, 'studio: ghép video quá giờ')
    else deps.log?.error({ videoJobId: row.id, errName: err instanceof Error ? err.name : typeof err }, 'studio: ghép video lỗi không lường trước')
    await discardUploaded(deps, uploaded, row.id)
    if (retryable && (job.retryCount ?? 0) < (job.retryLimit ?? 0)) {
      const requeued = await deps.db
        .update(videoJobs)
        .set({ status: 'queued', startedAt: null })
        .where(and(eq(videoJobs.id, row.id), eq(videoJobs.status, 'running')))
        .returning({ id: videoJobs.id })
      if (requeued.length) {
        keepSidecarFiles = true
        throw new ConcatRetry(code)
      }
    }
    await markFailed(deps.db, row.id, code, now())
    return 'failed'
  } finally {
    if (deps.studio.configured && !keepSidecarFiles) {
      const res = await deps.studio.deleteFiles(row.id).catch(() => null)
      if (res && !res.ok) deps.log?.debug({ videoJobId: row.id, kind: res.kind }, 'studio: chưa xoá được file ghép ở sidecar')
    }
  }
}

/** Cron `studio.sweep`: `running` quá `VIDEO_RUNNING_STALE_MS`, `queued` quá `VIDEO_QUEUED_STALE_MS` → `failed VIDEO_FAILED`. */
export async function sweepStaleVideoJobs(db: DbExecutor, now: Date = new Date()): Promise<number> {
  const runningBefore = new Date(now.getTime() - VIDEO_RUNNING_STALE_MS)
  const queuedBefore = new Date(now.getTime() - VIDEO_QUEUED_STALE_MS)
  const rows = await db
    .update(videoJobs)
    .set({ status: 'failed', errorCode: 'VIDEO_FAILED', finishedAt: now })
    .where(
      or(
        and(eq(videoJobs.status, 'running'), or(lt(videoJobs.startedAt, runningBefore), and(isNull(videoJobs.startedAt), lt(videoJobs.createdAt, runningBefore)))),
        and(eq(videoJobs.status, 'queued'), lt(videoJobs.createdAt, queuedBefore)),
      ),
    )
    .returning({ id: videoJobs.id })
  return rows.length
}

/**
 * Ảnh Xưởng video cron `content.media_gc` không được dọn (Story 10.4): hợp của ảnh tham khảo của video đang chờ / đang
 * tạo, `brief.references` của mọi dự án, ảnh nhân vật + bộ sản phẩm thư viện. Story 10.5: + khung đang chọn và phương án
 * của storyboard mọi dự án (khung bị cắt khỏi dự án khi kịch bản bớt cảnh thì không giữ). Chỉ trả uuid hợp lệ (jsonb hỏng
 * → bỏ).
 */
export async function studioKeptImageIds(db: DbExecutor): Promise<string[]> {
  const jobs = await db
    .selectDistinct({ id: sql<string>`jsonb_array_elements_text(${videoJobs.referenceAssetIds})` })
    .from(videoJobs)
    .where(inArray(videoJobs.status, ['queued', 'running']))
  const briefs = await db
    .selectDistinct({ id: sql<string>`jsonb_array_elements(${videoProjects.brief} -> 'references') ->> 'assetId'` })
    .from(videoProjects)
    .where(sql`jsonb_typeof(${videoProjects.brief} -> 'references') = 'array'`)
  const boards = await db.select({ storyboard: videoProjects.storyboard }).from(videoProjects)
  const frames = boards.flatMap((b) => frameImageIds(framesOf(b.storyboard)))
  const ids = [...jobs.map((r) => r.id), ...briefs.map((r) => r.id), ...(await libraryImageIds(db)), ...frames]
  return [...new Set(ids.filter(isUuid))]
}
