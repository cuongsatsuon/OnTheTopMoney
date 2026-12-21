// Sinh ảnh AI cho bài (Story 6.3, AD-14, AD-7, AD-24). Chủ shop bấm "Tạo ảnh AI" → `requestImageGeneration` ghi 4 ô
// `media_assets(source=ai, status=pending)` + enqueue 4 job `content.image.generate` trong CÙNG transaction (AD-2).
// Mỗi job (`generateImageAsset`): gateway `ai.generateImage` (`feature=image_generate`, JPEG) → `MediaStore.put()` (JPEG
// sRGB, bỏ EXIF) → `UPDATE … WHERE status='pending'` sang `ready` + phát `media_asset.created`. Lỗi → `failed`
// (`IMAGE_REJECTED` khi OpenAI từ chối nội dung, còn lại `IMAGE_FAILED`) + phát `media_asset.failed`; caption không đổi.
// - Kích thước theo Cài đặt, riêng `1024x1536` (2:3, ngoài tỉ lệ ảnh feed Instagram) đổi sang `1024x1024`.
// - Chỉ lỗi tạm của OpenAI (`RATE_LIMITED`, 5xx) ném để retry; lần thử cuối ghi `failed`.
// - Kho lỗi sau khi đã có ảnh → `failed` luôn: thử lại là gọi OpenAI (tính tiền) thêm lần nữa.
// - `job.signal` (pg-boss huỷ khi job quá hạn) đi xuống gateway: huỷ thì ném lại, không ghi — lượt thử sau làm tiếp.
// - Story 7.2: ô gắn sẵn vào slot chiến dịch → tính chi phí `campaign_generate` theo trang của slot; xong / lỗi thì đẩy slot
//   `planned` sang `pending_approval` cùng transaction (`slots.settleSlotImage`).
// - Story 7.4: payload `autoApprove` ("Tự đăng") → ảnh xong thì slot duyệt luôn (`scheduled`); ảnh lỗi vẫn về "Chờ duyệt".
//   Cron `campaigns.generate_window` gọi `failStuckSlotImages`: ô gắn slot chờ quá `IMAGE_PENDING_MS` (job mất) → `failed
//   IMAGE_FAILED` qua đúng đường lỗi của job (slot về "Chờ duyệt"); job tới muộn thấy ô không còn `pending` thì bỏ qua.
// - Story 6.6: `referenceId` → 4 ô trỏ `reference_asset_id` tới ảnh tham khảo (phải `ready`, khoá `FOR KEY SHARE` lúc ghi).
//   Job tải bản thu nhỏ của ảnh tham khảo (lỗi kho tạm → retry, chưa tốn tiền) rồi gọi gateway `references` (Images API
//   edits). Lỗi gateway có thể đã tính tiền (`maybeBilled`, hết giờ sau khi gửi) → `failed` ngay, không retry (áp dụng cả
//   ảnh từ chữ — mỗi lượt thử lại là một lần trả tiền).
// - Story 6.7: prompt dựng lúc bấm (lưu ở `media_assets.prompt`): mô tả + mục đích (`goal`) + phong cách + tông màu của
//   hồ sơ thương hiệu chung của `pageIds` (không chung → bỏ màu).
// - Story 6.8: prompt là brief ý tưởng bài — mô tả + ý tưởng (`topic`) + tóm ý caption, theo kiểu ảnh (`imageMode`, mặc
//   định `ad`: ảnh quảng cáo được có chữ tiếng Việt ngắn; `clean`: ảnh chụp sạch). Luồng job / giá không đổi.
// - Story 10.4: `requestPromptImages` — ô ảnh từ prompt dựng sẵn của module khác (Xưởng video: chân dung / góc nhân vật),
//   cùng kiểm trước + cùng transaction ghi ô + enqueue như trên; payload job thêm `size` (có thì dùng, không thì như cũ).
//   Bên gọi ghi thêm dữ liệu của mình trong CÙNG transaction qua `onWrite` (lỗi → không ô nào, không job nào).
// - Story 10.5: ô ảnh AI nhận tối đa `PROMPT_IMAGE_REFS_MAX` ảnh tham khảo (`referenceIds`: ảnh 1 → `reference_asset_id`,
//   còn lại → `extra_reference_ids`). Job tải mọi ảnh theo thứ tự rồi gửi gateway `references`; một ảnh không còn → ô
//   `failed IMAGE_FAILED` như ảnh tham khảo chính.
// `ai` không chạm `media_assets` (gateway chỉ trả bytes + ghi `ai_usage`). Không log prompt / mô tả.
import {
  IMAGE_GENERATE_COUNT,
  IMAGE_PENDING_MS,
  ImageSize,
  type ErrorCode,
  type GeneratedImageDto,
  type ImageErrorCode,
  type ParsedGenerateImagesRequest,
} from '@ottm/shared'
import { and, eq, inArray, lt } from 'drizzle-orm'
import type { MediaStores } from '../../adapters/media/index.ts'
import { bossDbFor, type Db, type DbExecutor, type Tx } from '../../platform/db/index.ts'
import { AppError } from '../../platform/errors/index.ts'
import type { JobSender } from '../../platform/jobs/index.ts'
import {
  buildImagePrompt,
  buildReferenceImagePrompt,
  generateImage,
  getBudgetSummary,
  getUsableOpenAiKey,
  isMaybeBilled,
  type AiDeps,
  type AiInputImage,
} from '../ai/index.ts'
import { detectImageMime } from '../profiles/index.ts'
import { getOpenAiPrefs } from '../settings/index.ts'
import { commonBrandProfile } from './image-prompt.ts'
import { isRetryableInputImageFailure, loadInputImage } from './input-images.ts'
import { toGeneratedImageDto } from './media.ts'
import { mediaAssets, postTargetMedia, postTargets } from './schema.ts'
import { settleSlotImage, slotOfAsset } from './slots.ts'

export interface RequestImagesDeps {
  db: Db
  cipher: AiDeps['cipher']
  media: Pick<MediaStores, 'configured'>
  jobs: JobSender
  now?: () => Date
}

/** `jobs` (Story 7.4): cần để duyệt luôn slot "Tự đăng" (enqueue `publish.target`); thiếu thì slot chờ lượt duyệt sau. */
export type ImageGenerateDeps = Pick<AiDeps, 'db' | 'events' | 'cipher' | 'openai' | 'log' | 'now'> & { media: MediaStores; jobs?: JobSender | undefined }

export type ImageGenerateOutcome = 'ready' | 'failed' | 'skipped'

/** Lỗi tạm của OpenAI ở lượt chưa phải cuối — ném để pg-boss thử lại (ô vẫn `pending`). */
export class ImageGenerateRetryableError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode) {
    super(`content.image.generate: ${code}`)
    this.name = 'ImageGenerateRetryableError'
    this.code = code
  }
}

/** Câu lỗi dưới ô ảnh tham khảo (`VALIDATION_FAILED` path `referenceId`). */
export const REFERENCE_VALIDATION = {
  missing: 'Ảnh tham khảo không còn — tải ảnh lên lại',
  notReady: 'Ảnh tham khảo chưa sẵn sàng',
} as const

/** Kiểm trước khi ghi ô ảnh AI: kho media, khoá OpenAI, hạn mức (dùng chung cho mọi lối tạo ảnh). */
async function assertCanGenerate(deps: RequestImagesDeps): Promise<void> {
  if (!deps.media.configured) throw new AppError('MEDIA_NOT_CONFIGURED', 500, { message: 'CLOUDINARY_URL chưa đặt' })
  await getUsableOpenAiKey(deps)
  const budget = await getBudgetSummary({ db: deps.db, ...(deps.now ? { now: deps.now } : {}) })
  if (budget.state === 'blocked') {
    throw new AppError('AI_BUDGET_EXCEEDED', 402, { details: { month: budget.month, limitVnd: budget.limitVnd, spentVnd: budget.spentVnd, remainingVnd: 0 } })
  }
}

/**
 * Khoá dòng ảnh tham khảo tới hết transaction (cron dọn / xoá theo yêu cầu không xoá chen giữa lúc kiểm và lúc ghi ô).
 * Ảnh không còn / chưa `ready` → 400 `VALIDATION_FAILED` tại `path`.
 */
async function lockReference(tx: DbExecutor, referenceId: string, path: (string | number)[] = ['referenceId']): Promise<void> {
  const [ref] = await tx.select({ status: mediaAssets.status }).from(mediaAssets).where(eq(mediaAssets.id, referenceId)).for('key share')
  if (!ref || ref.status !== 'ready') {
    const message = ref ? REFERENCE_VALIDATION.notReady : REFERENCE_VALIDATION.missing
    throw new AppError('VALIDATION_FAILED', 400, { message, details: [{ path, message }] })
  }
}

/** Story 10.5: số ảnh tham khảo tối đa của một ô ảnh AI (trần ảnh vào của Images API edits). */
export const PROMPT_IMAGE_REFS_MAX = 4

/** Ô ảnh từ prompt dựng sẵn (Story 10.4). */
export interface PromptImagesInput {
  /** Prompt hoàn chỉnh (tiếng Anh) — lưu ở `media_assets.prompt`. */
  prompt: string
  /**
   * Story 10.5: ảnh tham khảo theo thứ tự gửi Images API edits (0–`PROMPT_IMAGE_REFS_MAX`, trùng thì bỏ); mọi ảnh phải
   * `ready`. Ảnh 1 → `reference_asset_id`, còn lại → `extra_reference_ids`.
   */
  referenceIds?: readonly string[] | undefined
  count: number
  /** Kích thước ảnh — đi theo payload job (không theo Cài đặt). */
  size: ImageSize
}

/**
 * Story 10.4: ghi `count` ô `media_assets(source=ai, status=pending, prompt, reference_asset_id, extra_reference_ids)` +
 * enqueue `content.image.generate {mediaAssetId, size}` trong CÙNG transaction; `onWrite(tx, ids)` cho bên gọi ghi dữ liệu
 * của mình trong transaction đó (ném → không ô nào, không job nào). Kiểm trước như `requestImageGeneration`; ảnh tham khảo
 * khoá `FOR KEY SHARE`, lỗi → 400 path `referenceIds.<i>`. Chi phí tính `image_generate`. Trả id các ô theo thứ tự.
 */
export async function requestPromptImages(
  deps: RequestImagesDeps,
  input: PromptImagesInput,
  onWrite?: (tx: Tx, ids: string[]) => Promise<void>,
): Promise<string[]> {
  const refs = [...new Set(input.referenceIds ?? [])]
  if (refs.length > PROMPT_IMAGE_REFS_MAX) {
    const message = `Tối đa ${PROMPT_IMAGE_REFS_MAX} ảnh tham khảo`
    throw new AppError('VALIDATION_FAILED', 400, { message, details: [{ path: ['referenceIds'], message }] })
  }
  await assertCanGenerate(deps)
  const referenceId = refs[0] ?? null
  const extraReferenceIds = refs.slice(1)
  return deps.db.transaction(async (tx) => {
    for (const [i, id] of refs.entries()) await lockReference(tx, id, ['referenceIds', i])
    const rows = await tx
      .insert(mediaAssets)
      .values(
        Array.from({ length: input.count }, () => ({ source: 'ai', status: 'pending', prompt: input.prompt, referenceAssetId: referenceId, extraReferenceIds })),
      )
      .returning({ id: mediaAssets.id })
    for (const row of rows) await deps.jobs.send('content.image.generate', { mediaAssetId: row.id, size: input.size }, { db: bossDbFor(tx) })
    const ids = rows.map((r) => r.id)
    await onWrite?.(tx, ids)
    return ids
  })
}

/**
 * Yêu cầu một bộ `IMAGE_GENERATE_COUNT` ảnh. Chặn trước khi ghi (không ô nào, không job nào): kho media chưa cấu hình
 * (ảnh sinh ra không có chỗ lưu) → `MEDIA_NOT_CONFIGURED`; khoá OpenAI thiếu / hỏng → mã khoá; hạn mức đã hết →
 * `AI_BUDGET_EXCEEDED`; ảnh tham khảo (Story 6.6) không có / chưa `ready` → `VALIDATION_FAILED` path `referenceId`.
 * Hạn mức còn nhưng không đủ cả 4 ảnh → các job sau tự `failed IMAGE_FAILED`.
 */
export async function requestImageGeneration(deps: RequestImagesDeps, input: ParsedGenerateImagesRequest): Promise<GeneratedImageDto[]> {
  await assertCanGenerate(deps)
  const referenceId = input.referenceId ?? null
  // Story 6.7: mục đích theo mục tiêu bài + tông màu của hồ sơ thương hiệu chung (nếu các trang đích cùng một hồ sơ).
  const brandColors = (await commonBrandProfile(deps.db, input.pageIds))?.colors
  const brief = { mode: input.imageMode, topic: input.topic, caption: input.caption, goal: input.goal, brandColors }
  const prompt = referenceId
    ? buildReferenceImagePrompt({ request: input.prompt, ...brief })
    : buildImagePrompt({ description: input.prompt, style: input.style, ...brief })
  const now = deps.now?.() ?? new Date()
  return deps.db.transaction(async (tx) => {
    if (referenceId) await lockReference(tx, referenceId)
    const rows = await tx
      .insert(mediaAssets)
      .values(Array.from({ length: IMAGE_GENERATE_COUNT }, () => ({ source: 'ai', status: 'pending', prompt, referenceAssetId: referenceId })))
      .returning()
    for (const row of rows) await deps.jobs.send('content.image.generate', { mediaAssetId: row.id }, { db: bossDbFor(tx) })
    return rows.map((r) => toGeneratedImageDto(r, now))
  })
}

/** Trạng thái các ô theo đúng thứ tự `ids` (bỏ id không có — đã bị dọn). */
export async function listGeneratedImages(db: DbExecutor, ids: readonly string[], now: Date = new Date()): Promise<GeneratedImageDto[]> {
  if (!ids.length) return []
  const rows = await db.select().from(mediaAssets).where(inArray(mediaAssets.id, [...ids]))
  const byId = new Map(rows.map((r) => [r.id, r]))
  return ids.flatMap((id) => {
    const row = byId.get(id)
    return row ? [toGeneratedImageDto(row, now)] : []
  })
}

/**
 * Kích thước ảnh bài: theo Cài đặt, trừ `1024x1536` (2:3) — ngoài khoảng tỉ lệ ảnh feed Instagram (4:5 – 1,91:1) nên
 * đăng IG sẽ bị từ chối → sinh ảnh vuông. `1536x1024` (3:2) vẫn hợp lệ.
 */
export function postImageSize(size: ImageSize): ImageSize {
  return size === '1024x1536' ? '1024x1024' : size
}

/**
 * Lỗi gateway đáng thử lại: chặn tần suất, OpenAI lỗi tạm (5xx). Story 6.6: trừ lỗi có thể đã tính tiền (`maybeBilled` —
 * hết giờ / đứt kết nối sau khi gửi): thử lại là trả tiền lần nữa cho cùng một ô.
 */
const retryable = (err: AppError) => !isMaybeBilled(err) && (err.code === 'RATE_LIMITED' || (err.code === 'AI_PROVIDER_ERROR' && err.statusCode >= 500))

/** `pending` → `failed` + sự kiện (chỉ khi ô còn chờ). `cause` = mã gốc, chỉ để log. */
async function markFailed(deps: Pick<ImageGenerateDeps, 'db' | 'events' | 'log'>, id: string, code: ImageErrorCode, cause: string): Promise<ImageGenerateOutcome> {
  const changed = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(mediaAssets)
      .set({ status: 'failed', errorCode: code })
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.status, 'pending')))
      .returning({ id: mediaAssets.id })
    if (row) {
      await deps.events.publishEvent(tx, 'media_asset.failed', { id, errorCode: code })
      await settleSlotImage(tx, deps, id, code)
    }
    return !!row
  })
  deps.log?.warn({ mediaAssetId: id, code, cause }, 'content: sinh ảnh AI lỗi')
  return changed ? 'failed' : 'skipped'
}

/**
 * Handler một ô ảnh. `finalAttempt`: lượt cuối → lỗi tạm thành `failed` thay vì ném. Ô không còn `pending` (đã xong,
 * đã lỗi, đã bị dọn) → `skipped`, không gọi OpenAI.
 */
export async function generateImageAsset(
  deps: ImageGenerateDeps,
  id: string,
  opts: { finalAttempt: boolean; signal?: AbortSignal | undefined; autoApprove?: boolean; size?: ImageSize | undefined },
): Promise<ImageGenerateOutcome> {
  const [row] = await deps.db
    .select({ status: mediaAssets.status, prompt: mediaAssets.prompt, referenceAssetId: mediaAssets.referenceAssetId, extraReferenceIds: mediaAssets.extraReferenceIds })
    .from(mediaAssets)
    .where(eq(mediaAssets.id, id))
  if (!row || row.status !== 'pending') return 'skipped'
  if (!row.prompt) return markFailed(deps, id, 'IMAGE_FAILED', 'PROMPT_MISSING')

  // Story 6.6: ảnh tham khảo — tải trước khi gọi OpenAI (lỗi kho tạm → thử lại, chưa tốn tiền). Story 10.5: ảnh chính rồi
  // các ảnh phụ, đúng thứ tự; một ảnh không còn → `failed`.
  const refIds = row.referenceAssetId ? [row.referenceAssetId, ...row.extraReferenceIds] : []
  let references: AiInputImage[] | undefined
  if (refIds.length) {
    const refRows = await deps.db.select({ id: mediaAssets.id, status: mediaAssets.status, url: mediaAssets.url }).from(mediaAssets).where(inArray(mediaAssets.id, refIds))
    const byId = new Map(refRows.map((r) => [r.id, r]))
    references = []
    for (const refId of refIds) {
      const ref = byId.get(refId)
      if (!ref || ref.status !== 'ready' || !ref.url) return markFailed(deps, id, 'IMAGE_FAILED', 'REFERENCE_MISSING')
      const loaded = await loadInputImage(deps.media, ref.url, opts.signal)
      if (opts.signal?.aborted) throw opts.signal.reason
      if (!loaded.ok) {
        if (isRetryableInputImageFailure(loaded.kind) && !opts.finalAttempt) throw new ImageGenerateRetryableError('UPLOAD_FAILED')
        return markFailed(deps, id, 'IMAGE_FAILED', `REFERENCE_${loaded.kind}`)
      }
      references.push(loaded.image)
    }
  }

  // Story 10.4: payload có `size` (ảnh nhân vật) → dùng đúng cỡ đó; không có → theo Cài đặt như ảnh bài.
  const size = opts.size ?? postImageSize((await getOpenAiPrefs(deps.db)).imageSize)
  const slot = await slotOfAsset(deps.db, id)
  let image: Buffer
  try {
    const res = await generateImage(deps, {
      feature: slot ? 'campaign_generate' : 'image_generate',
      ...(slot ? { pageId: slot.pageId } : {}),
      ref: id,
      prompt: row.prompt,
      n: 1,
      size,
      ...(references ? { references } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    image = res.images[0]!
  } catch (err) {
    if (opts.signal?.aborted) throw err
    if (err instanceof AppError) {
      if (retryable(err) && !opts.finalAttempt) throw new ImageGenerateRetryableError(err.code)
      return markFailed(deps, id, err.code === 'AI_POLICY_BLOCKED' ? 'IMAGE_REJECTED' : 'IMAGE_FAILED', err.code)
    }
    if (!opts.finalAttempt) throw err
    return markFailed(deps, id, 'IMAGE_FAILED', 'INTERNAL')
  }

  // Images API trả JPEG (`output_format: jpeg`); vẫn kiểm magic bytes trước khi đưa lên kho công khai.
  const mime = detectImageMime(image)
  if (!mime) return markFailed(deps, id, 'IMAGE_FAILED', 'NOT_IMAGE')
  const put = await deps.media.publicStore.put({ data: image, mime, asJpeg: true, stripMetadata: true, toSrgb: true })
  if (!put.ok) return markFailed(deps, id, 'IMAGE_FAILED', put.kind)

  let stored: boolean
  try {
    stored = await deps.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(mediaAssets)
        .set({ status: 'ready', publicId: put.publicId, url: put.url, width: put.width, height: put.height, bytes: put.bytes, format: put.format })
        .where(and(eq(mediaAssets.id, id), eq(mediaAssets.status, 'pending')))
        .returning({ id: mediaAssets.id })
      if (updated) {
        await deps.events.publishEvent(tx, 'media_asset.created', { id })
        await settleSlotImage(tx, deps, id, null, { autoApprove: opts.autoApprove ?? false })
      }
      return !!updated
    })
  } catch (err) {
    await deps.media.publicStore.delete(put.publicId).catch(() => {})
    throw err
  }
  if (!stored) {
    // Ô đã bị dọn / đã có kết quả từ lượt khác trong lúc sinh → không để lại file mồ côi.
    await deps.media.publicStore.delete(put.publicId).catch(() => {})
    return 'skipped'
  }
  return 'ready'
}

export function parseImageGenerateJobData(data: unknown): { mediaAssetId: string; autoApprove: boolean; size: ImageSize | undefined } {
  const d = data as { mediaAssetId?: unknown; autoApprove?: unknown; size?: unknown } | null
  const id = d?.mediaAssetId
  if (typeof id !== 'string' || id === '') throw new Error('content.image.generate: thiếu mediaAssetId')
  const size = ImageSize.safeParse(d?.size)
  return { mediaAssetId: id, autoApprove: d?.autoApprove === true, size: size.success ? size.data : undefined }
}

export async function handleImageGenerateJob(
  deps: ImageGenerateDeps,
  job: { data: unknown; retryCount: number; retryLimit: number; signal?: AbortSignal | undefined },
): Promise<ImageGenerateOutcome> {
  const { mediaAssetId, autoApprove, size } = parseImageGenerateJobData(job.data)
  return generateImageAsset(deps, mediaAssetId, { finalAttempt: job.retryCount >= job.retryLimit, signal: job.signal, autoApprove, size })
}

/**
 * Ô ảnh gắn slot `planned` còn `pending` quá `IMAGE_PENDING_MS` (job mất / worker chết) → `failed IMAGE_FAILED`, slot về
 * `pending_approval IMAGE_FAILED` (Story 7.4, cron `campaigns.generate_window`). Trả số ô đã chốt.
 */
export async function failStuckSlotImages(deps: Pick<ImageGenerateDeps, 'db' | 'events' | 'log'>, now: Date): Promise<number> {
  const stuck = await deps.db
    .selectDistinct({ id: mediaAssets.id })
    .from(mediaAssets)
    .innerJoin(postTargetMedia, eq(postTargetMedia.mediaAssetId, mediaAssets.id))
    .innerJoin(postTargets, eq(postTargets.id, postTargetMedia.postTargetId))
    .where(and(eq(mediaAssets.status, 'pending'), lt(mediaAssets.createdAt, new Date(now.getTime() - IMAGE_PENDING_MS)), eq(postTargets.status, 'planned')))
  let failed = 0
  for (const a of stuck) if ((await markFailed(deps, a.id, 'IMAGE_FAILED', 'STUCK')) === 'failed') failed++
  return failed
}
