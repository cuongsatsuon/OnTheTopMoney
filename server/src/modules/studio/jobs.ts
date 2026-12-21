// Xưởng video — phần chạy ở worker (Story 10.1, AD-25, AD-24):
// - `studio.generate`: nhận job `queued` → `running`, tải ảnh tham khảo (bản thu nhỏ) từ kho công khai, gọi sidecar tạo
//   video trên Muse, lấy từng file về và upload Cloudinary (`resource_type: video`), ghi `done`; lỗi nào cũng chốt
//   `failed` + mã (KHÔNG retry — Muse có thể đã trừ lượt). Xong / lỗi đều xoá file tạm ở sidecar.
// - `studio.sweep`: chốt job kẹt (worker chết / job hết hạn).
// - `studioKeptImageIds` (Story 10.4, trước là `studioReferenceImageIds`): ảnh Xưởng video `content.media_gc` phải giữ — ảnh
//   tham khảo của job đang chờ / đang tạo, ảnh brief của MỌI dự án (sửa lỗi 10.3: ảnh dự án làm dở quá 7 ngày bị dọn),
//   mọi ảnh của nhân vật (góc + phương án) và bộ sản phẩm thư viện.
// Không log prompt, URL ảnh, tên file của Muse.
import { z } from 'zod'
import type { VideoJobErrorCode } from '@ottm/shared'
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { VIDEO_MAX_BYTES, type MediaErrorKind, type MediaStores, type PublicVideoMime } from '../../adapters/media/index.ts'
import type { StudioErrorKind, StudioImage, VideoStudioClient } from '../../adapters/video-studio/index.ts'
import type { Db, DbExecutor } from '../../platform/db/index.ts'
import type { Logger } from '../../platform/log/index.ts'
import { buildMuseVideoPrompt } from '../ai/index.ts'
import { uploadedImagesById } from '../content/index.ts'
import { detectImageMime } from '../profiles/index.ts'
import { frameImageIds, framesOf } from './frames.ts'
import { isUuid, libraryImageIds } from './library.ts'
import { videoJobs, videoProjects, type StoredStudioVideo } from './schema.ts'
import { VIDEO_QUEUED_STALE_MS, VIDEO_RUNNING_STALE_MS } from './service.ts'

/** Giây chờ Muse trả video (sidecar `timeoutSec`). */
export const MUSE_WAIT_SEC = 540
/** Hạn chót cả lượt (chờ Muse + tải về + upload) — dưới hạn job `studio.generate` (900 giây). */
export const GENERATE_DEADLINE_MS = 870_000
/** Cạnh dài tối đa của ảnh tham khảo gửi Muse (bản thu nhỏ `c_limit` của Cloudinary). */
export const REFERENCE_MAX_SIDE = 2048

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
    default:
      return 'STUDIO_UNAVAILABLE'
  }
}

const mediaFailureCode = (kind: MediaErrorKind): VideoJobErrorCode => (kind === 'MEDIA_NOT_CONFIGURED' ? 'MEDIA_NOT_CONFIGURED' : 'UPLOAD_FAILED')

class GenerateFailure extends Error {
  readonly code: VideoJobErrorCode
  constructor(code: VideoJobErrorCode, reason: string) {
    super(reason)
    this.name = 'GenerateFailure'
    this.code = code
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

/** Một lượt `studio.generate`. Không ném (trừ lỗi DB): mọi lỗi nghiệp vụ chốt `failed` + mã. */
export async function handleGenerateJob(deps: StudioJobDeps, job: { data: unknown; signal?: AbortSignal | undefined }): Promise<GenerateOutcome> {
  const { videoJobId } = JobData.parse(job.data)
  const now = () => deps.now?.() ?? new Date()
  const [row] = await deps.db
    .update(videoJobs)
    .set({ status: 'running', startedAt: now() })
    .where(and(eq(videoJobs.id, videoJobId), eq(videoJobs.status, 'queued')))
    .returning()
  // Đã xoá / đã chạy / đã bị chốt kẹt → bỏ qua.
  if (!row) return 'skipped'

  const deadline = AbortSignal.timeout(GENERATE_DEADLINE_MS)
  const signal = job.signal ? AbortSignal.any([job.signal, deadline]) : deadline
  const uploaded: StoredStudioVideo[] = []
  const started = Date.now()
  try {
    if (!deps.studio.configured) throw new GenerateFailure('STUDIO_NOT_CONFIGURED', 'studio_not_configured')
    if (!deps.media.configured) throw new GenerateFailure('MEDIA_NOT_CONFIGURED', 'media_not_configured')
    const images = await loadReferences(deps, row.referenceAssetIds, signal)
    const prompt = buildMuseVideoPrompt({
      prompt: row.prompt,
      aspect: row.aspect as Parameters<typeof buildMuseVideoPrompt>[0]['aspect'],
      durationSec: row.durationSec as Parameters<typeof buildMuseVideoPrompt>[0]['durationSec'],
      hasReference: images.length > 0,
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
      uploaded.push({ publicId: stored.publicId, url: stored.url, bytes: stored.bytes, format: stored.format })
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
    deps.log?.info({ videoJobId: row.id, videos: uploaded.length, reused: generated.reused, downloadErrors: generated.downloadErrors, ms: Date.now() - started }, 'studio: tạo video xong')
    return 'done'
  } catch (err) {
    const code: VideoJobErrorCode = err instanceof GenerateFailure ? err.code : signal.aborted ? 'MUSE_TIMEOUT' : 'VIDEO_FAILED'
    if (err instanceof GenerateFailure) deps.log?.warn({ videoJobId: row.id, code, reason: err.message, ms: Date.now() - started }, 'studio: tạo video lỗi')
    else if (signal.aborted) deps.log?.warn({ videoJobId: row.id, code, ms: Date.now() - started }, 'studio: tạo video quá giờ')
    else deps.log?.error({ videoJobId: row.id, errName: err instanceof Error ? err.name : typeof err }, 'studio: tạo video lỗi không lường trước')
    await discardUploaded(deps, uploaded, row.id)
    await markFailed(deps.db, row.id, code, now())
    return 'failed'
  } finally {
    if (deps.studio.configured) {
      const res = await deps.studio.deleteFiles(row.id).catch(() => null)
      if (res && !res.ok) deps.log?.debug({ videoJobId: row.id, kind: res.kind }, 'studio: chưa xoá được file ở sidecar')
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
