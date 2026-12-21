// Thư viện Xưởng video (Story 10.4, AD-25): nhân vật + bộ ảnh sản phẩm thật, dùng lại cho mọi dự án video.
// - Nhân vật: tên, mô tả nhận dạng cố định, giọng, 5 góc ảnh. Chân dung chính = 1 trong `VIDEO_PORTRAIT_CANDIDATES`
//   phương án AI (giữ `VIDEO_PORTRAIT_KEEP` phương án gần nhất) hoặc ảnh người thật (bắt buộc xác nhận đồng ý — `consent_at`).
//   Bốn góc phụ AI tạo TỪ chân dung đã chọn (ảnh tham khảo = `angles.front`, Images API edits) hoặc tải lên.
// - Bộ sản phẩm: tên + 3 ảnh CHỤP THẬT (`source='upload'`; trước bắt buộc, bên / cận nhãn tuỳ chọn). Không cho AI vẽ lại.
// - Ảnh AI dùng lại hạ tầng `content.image.generate` (`content.requestPromptImages`): ô `media_assets` pending + job cùng
//   transaction với lượt ghi nhân vật (`UPDATE … WHERE revision`) — lệch revision → 409, không ô nào, không job nào.
// - Ảnh lưu là id `media_assets` trong jsonb (không FK): đọc trạng thái qua `content.listGeneratedImages`; ô không còn →
//   `failed`; jsonb sai shape → bỏ phần hỏng (không 500). Không log mô tả / prompt.
import {
  VIDEO_CHARACTER_ANGLES,
  VIDEO_CHARACTERS_MAX,
  VIDEO_PORTRAIT_CANDIDATES,
  VIDEO_PORTRAIT_KEEP,
  VIDEO_PRODUCT_ANGLES,
  VIDEO_PRODUCT_SETS_MAX,
  type CreateStudioCharacterRequest,
  type CreateStudioProductSetRequest,
  type GenerateAnglesRequest,
  type GeneratedImageDto,
  type PatchStudioCharacterRequest,
  type PatchStudioProductSetRequest,
  type StudioCharacterDto,
  type StudioImage,
  type StudioProductSetDto,
  type VideoCharacterAngle,
  type VideoProductAngle,
} from '@ottm/shared'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db, DbExecutor, Tx } from '../../platform/db/index.ts'
import { AppError } from '../../platform/errors/index.ts'
import { CHARACTER_IMAGE_SIZE, buildCharacterAnglePrompt, buildCharacterPortraitPrompt } from '../ai/index.ts'
import { listGeneratedImages, lockUploadedImage, requestPromptImages, type RequestImagesDeps } from '../content/index.ts'
import { studioCharacters, studioProductSets, videoProjects, type StudioCharacterRow, type StudioProductSetRow } from './schema.ts'

/* ---------- Đọc jsonb ---------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Chuỗi là uuid (id `media_assets` / nhân vật) — chuỗi lạ không được lọt vào truy vấn cột uuid. */
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/** jsonb góc → id: chỉ giữ khoá đúng góc + giá trị là uuid (phần hỏng bị bỏ). */
export function idsByKey<K extends string>(value: unknown, keys: readonly K[]): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  const v = value as Record<string, unknown>
  for (const k of keys) if (isUuid(v[k])) out[k] = v[k]
  return out
}

/** jsonb phương án chân dung → id hợp lệ, không trùng, ≤ `VIDEO_PORTRAIT_KEEP`. */
export function candidatesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter(isUuid))].slice(0, VIDEO_PORTRAIT_KEEP)
}

export const characterAnglesOf = (row: Pick<StudioCharacterRow, 'angles'>) => idsByKey(row.angles, VIDEO_CHARACTER_ANGLES)
export const productImagesOf = (row: Pick<StudioProductSetRow, 'images'>) => idsByKey(row.images, VIDEO_PRODUCT_ANGLES)

/* ---------- Ô ảnh ---------- */

/** Ô `media_assets` → `StudioImage`; không còn trong DB → `failed` không URL. */
function toStudioImage(assetId: string, g: GeneratedImageDto | undefined): StudioImage {
  if (!g) return { assetId, url: null, status: 'failed', errorCode: 'IMAGE_FAILED' }
  if (g.status === 'ready' && g.asset) return { assetId, url: g.asset.url, status: 'ready', errorCode: null }
  if (g.status === 'pending') return { assetId, url: null, status: 'pending', errorCode: null }
  return { assetId, url: null, status: 'failed', errorCode: g.errorCode ?? 'IMAGE_FAILED' }
}

/** Trạng thái các ô theo id (một truy vấn). */
export async function studioImagesById(db: DbExecutor, ids: readonly string[], now: Date): Promise<Map<string, StudioImage>> {
  const unique = [...new Set(ids.filter(isUuid))]
  const rows = new Map((await listGeneratedImages(db, unique, now)).map((g) => [g.id, g]))
  return new Map(unique.map((id) => [id, toStudioImage(id, rows.get(id))]))
}

/* ---------- Lỗi ---------- */

const characterGone = () => new AppError('NOT_FOUND', 404, { message: 'Nhân vật không còn' })
const productSetGone = () => new AppError('NOT_FOUND', 404, { message: 'Bộ ảnh sản phẩm không còn' })
const conflict = () => new AppError('VERSION_CONFLICT', 409, { message: 'Vừa đổi ở nơi khác — tải lại' })
const invalid = (path: (string | number)[], message: string) => new AppError('VALIDATION_FAILED', 400, { message, details: [{ path, message }] })

export const CONSENT_REQUIRED = 'Xác nhận đã có đồng ý của người trong ảnh'
export const PRODUCT_PHOTO_REQUIRED = 'Dùng ảnh chụp thật của sản phẩm'
const IMAGE_MISSING = 'Ảnh không còn — tải ảnh lên lại'
const IMAGE_NOT_READY = 'Ảnh chưa sẵn sàng'

export interface LibraryDeps {
  db: Db
  now?: (() => Date) | undefined
}
/** Tạo ảnh AI: thêm khoá OpenAI (`cipher`), kho media, `jobs` (enqueue `content.image.generate`). */
export type LibraryImageDeps = RequestImagesDeps

const nowOf = (deps: { now?: (() => Date) | undefined }) => deps.now?.() ?? new Date()

/* ---------- Đếm dự án đang dùng ---------- */

/** Số dự án gắn từng nhân vật (một dự án gắn nhiều vai cùng nhân vật tính 1). */
async function characterUsage(db: DbExecutor, id?: string): Promise<Map<string, number>> {
  const rows = await db.execute<{ id: string; n: number }>(sql`
    select l.value as id, count(distinct p.id)::int as n
    from ${videoProjects} p,
      jsonb_each_text(case when jsonb_typeof(p.character_links) = 'object' then p.character_links else '{}'::jsonb end) l
    ${id ? sql`where l.value = ${id}` : sql``}
    group by l.value`)
  return new Map([...rows].map((r) => [r.id, Number(r.n)]))
}

/** Số dự án có brief chọn từng bộ sản phẩm. */
async function productSetUsage(db: DbExecutor, id?: string): Promise<Map<string, number>> {
  const rows = await db.execute<{ id: string; n: number }>(sql`
    select p.brief ->> 'productSetId' as id, count(*)::int as n
    from ${videoProjects} p
    where jsonb_typeof(p.brief) = 'object' and p.brief ->> 'productSetId' is not null
      ${id ? sql`and p.brief ->> 'productSetId' = ${id}` : sql``}
    group by 1`)
  return new Map([...rows].map((r) => [r.id, Number(r.n)]))
}

/* ---------- Nhân vật ---------- */

function characterImageIds(row: StudioCharacterRow): string[] {
  return [...Object.values(characterAnglesOf(row)), ...candidatesOf(row.candidates)]
}

function toCharacterDto(row: StudioCharacterRow, images: ReadonlyMap<string, StudioImage>, usedBy: number): StudioCharacterDto {
  const ids = characterAnglesOf(row)
  const image = (id: string | undefined) => (id ? (images.get(id) ?? null) : null)
  const angles = Object.fromEntries(VIDEO_CHARACTER_ANGLES.map((a) => [a, image(ids[a])])) as StudioCharacterDto['angles']
  return {
    id: row.id,
    name: row.name,
    look: row.look,
    voice: row.voice,
    consent: row.consentAt !== null,
    revision: row.revision,
    candidates: candidatesOf(row.candidates).map((id) => images.get(id)!),
    angles,
    ready: angles.front?.status === 'ready',
    usedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function characterDtos(db: DbExecutor, rows: readonly StudioCharacterRow[], now: Date, id?: string): Promise<StudioCharacterDto[]> {
  const images = await studioImagesById(db, rows.flatMap(characterImageIds), now)
  const usage = await characterUsage(db, id)
  return rows.map((r) => toCharacterDto(r, images, usage.get(r.id) ?? 0))
}

async function loadCharacter(db: DbExecutor, id: string): Promise<StudioCharacterRow> {
  const [row] = await db.select().from(studioCharacters).where(eq(studioCharacters.id, id))
  if (!row) throw characterGone()
  return row
}

/** Nhân vật mới sửa trước (≤ `VIDEO_CHARACTERS_MAX`). */
export async function listStudioCharacters(db: DbExecutor, now: Date = new Date()): Promise<StudioCharacterDto[]> {
  const rows = await db.select().from(studioCharacters).orderBy(desc(studioCharacters.updatedAt), desc(studioCharacters.id)).limit(VIDEO_CHARACTERS_MAX)
  return characterDtos(db, rows, now)
}

export async function getStudioCharacter(db: DbExecutor, id: string, now: Date = new Date()): Promise<StudioCharacterDto> {
  const [dto] = await characterDtos(db, [await loadCharacter(db, id)], now, id)
  return dto!
}

/** Tạo nhân vật (chưa có ảnh). Đã có `VIDEO_CHARACTERS_MAX` → 400 path `''`. */
export async function createStudioCharacter(deps: LibraryDeps, input: CreateStudioCharacterRequest): Promise<StudioCharacterDto> {
  const now = nowOf(deps)
  const row = await deps.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('studio:characters', 0))`)
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(studioCharacters)
    if (Number(n) >= VIDEO_CHARACTERS_MAX) throw invalid([], `Tối đa ${VIDEO_CHARACTERS_MAX} nhân vật — xoá bớt`)
    const [created] = await tx
      .insert(studioCharacters)
      .values({ name: input.name.trim(), look: input.look ?? '', voice: input.voice ?? '', consentAt: input.consent ? now : null, createdAt: now, updatedAt: now })
      .returning()
    return created!
  })
  return getStudioCharacter(deps.db, row.id, now)
}

/**
 * Kiểm một ảnh gắn vào góc (chỉ góc đổi giá trị): ảnh phải còn và `ready` (khoá `FOR KEY SHARE`); ảnh tải lên cần đã có
 * xác nhận đồng ý (`consent`); ảnh AI phải là một phương án chân dung (góc `front`) — ảnh AI của góc phụ chỉ do route
 * `angles` ghi thẳng.
 */
async function checkAngleImage(tx: Tx, angle: VideoCharacterAngle, assetId: string, ctx: { consent: boolean; candidates: readonly string[] }) {
  const problem = await lockUploadedImage(tx, assetId)
  if (problem === 'missing') throw invalid(['angles', angle], IMAGE_MISSING)
  if (problem === 'not_ready') throw invalid(['angles', angle], IMAGE_NOT_READY)
  if (problem === null) {
    if (!ctx.consent) throw invalid(['consent'], CONSENT_REQUIRED)
    return
  }
  if (angle !== 'front' || !ctx.candidates.includes(assetId)) throw invalid(['angles', angle], 'Ảnh này không thuộc nhân vật — tạo lại hoặc tải ảnh lên')
}

/**
 * Lưu tự động + gắn / bỏ ảnh từng góc. `revision` lệch → 409. Chỉ kiểm góc đổi giá trị (gửi lại ô đang `pending` của
 * chính nó không lỗi). `consent: true` → ghi `consent_at` (cùng lượt mới gắn được ảnh tải lên).
 */
export async function patchStudioCharacter(deps: LibraryDeps, id: string, input: PatchStudioCharacterRequest): Promise<StudioCharacterDto> {
  const now = nowOf(deps)
  await deps.db.transaction(async (tx) => {
    const row = await loadCharacter(tx, id)
    if (row.revision !== input.revision) throw conflict()
    const consent = row.consentAt !== null || input.consent === true
    const current = characterAnglesOf(row)
    const angles = { ...current }
    const candidates = candidatesOf(row.candidates)
    for (const angle of VIDEO_CHARACTER_ANGLES) {
      const next = input.angles?.[angle]
      if (next === undefined || next === (current[angle] ?? null)) continue
      if (next === null) delete angles[angle]
      else {
        await checkAngleImage(tx, angle, next, { consent, candidates })
        angles[angle] = next
      }
    }
    const [updated] = await tx
      .update(studioCharacters)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.look !== undefined ? { look: input.look } : {}),
        ...(input.voice !== undefined ? { voice: input.voice } : {}),
        ...(input.consent && row.consentAt === null ? { consentAt: now } : {}),
        angles,
        revision: row.revision + 1,
        updatedAt: now,
      })
      .where(and(eq(studioCharacters.id, id), eq(studioCharacters.revision, row.revision)))
      .returning({ id: studioCharacters.id })
    if (!updated) throw conflict()
  })
  return getStudioCharacter(deps.db, id, now)
}

/**
 * "AI tạo 4 chân dung": cần mô tả nhận dạng (trống → 400 path `look`). 4 ô `pending` đưa lên đầu `candidates` (cắt còn
 * `VIDEO_PORTRAIT_KEEP`), 4 job `content.image.generate` (`1024x1024`) — cùng transaction với lượt ghi nhân vật.
 */
export async function generateCharacterPortraits(deps: LibraryImageDeps, id: string, revision: number): Promise<StudioCharacterDto> {
  const now = nowOf(deps)
  const row = await loadCharacter(deps.db, id)
  if (row.revision !== revision) throw conflict()
  if (!row.look.trim()) throw invalid(['look'], 'Nhập mô tả nhận dạng trước khi tạo chân dung')
  await requestPromptImages(
    deps,
    { prompt: buildCharacterPortraitPrompt(row.look), count: VIDEO_PORTRAIT_CANDIDATES, size: CHARACTER_IMAGE_SIZE.front },
    async (tx, ids) => {
      const [updated] = await tx
        .update(studioCharacters)
        .set({ candidates: [...ids, ...candidatesOf(row.candidates)].slice(0, VIDEO_PORTRAIT_KEEP), revision: row.revision + 1, updatedAt: now })
        .where(and(eq(studioCharacters.id, id), eq(studioCharacters.revision, row.revision)))
        .returning({ id: studioCharacters.id })
      if (!updated) throw conflict()
    },
  )
  return getStudioCharacter(deps.db, id, now)
}

/**
 * "Tạo bằng AI" / "Tạo lại" / "Tạo cả 4 góc": cần chân dung chính đang `ready` (không → 400 path `angles`). Mỗi góc một ô
 * (ảnh tham khảo = chân dung chính; `body` 1024x1536, còn lại 1024x1024) ghi đè góc đó — mỗi góc một transaction (ô + job +
 * góc), `revision` tăng theo từng góc; có lượt ghi khác xen giữa → 409 (các góc đã ghi trước đó vẫn giữ).
 */
export async function generateCharacterAngles(deps: LibraryImageDeps, id: string, input: GenerateAnglesRequest): Promise<StudioCharacterDto> {
  const now = nowOf(deps)
  const row = await loadCharacter(deps.db, id)
  if (row.revision !== input.revision) throw conflict()
  const front = characterAnglesOf(row).front
  const frontImage = front ? (await studioImagesById(deps.db, [front], now)).get(front) : undefined
  if (!front || frontImage?.status !== 'ready') throw invalid(['angles'], 'Chọn chân dung chính trước')
  let revision = row.revision
  for (const angle of input.angles) {
    await requestPromptImages(
      deps,
      { prompt: buildCharacterAnglePrompt(row.look, angle), referenceIds: [front], count: 1, size: CHARACTER_IMAGE_SIZE[angle] },
      async (tx, [cell]) => {
        const [cur] = await tx
          .select({ angles: studioCharacters.angles })
          .from(studioCharacters)
          .where(and(eq(studioCharacters.id, id), eq(studioCharacters.revision, revision)))
          .for('update')
        if (!cur) throw conflict()
        await tx
          .update(studioCharacters)
          .set({ angles: { ...characterAnglesOf(cur), [angle]: cell! }, revision: revision + 1, updatedAt: now })
          .where(eq(studioCharacters.id, id))
      },
    )
    revision++
  }
  return getStudioCharacter(deps.db, id, now)
}

/** Xoá nhân vật. Dự án đang gắn giữ nguyên link (bước 3 báo "Nhân vật đã bị xoá", hết duyệt). Không có → 404. */
export async function deleteStudioCharacter(db: DbExecutor, id: string): Promise<void> {
  const deleted = await db.delete(studioCharacters).where(eq(studioCharacters.id, id)).returning({ id: studioCharacters.id })
  if (!deleted.length) throw characterGone()
}

/** Nhân vật đã gắn của một dự án: thông tin prompt + dấu (`revision`) + chân dung. */
export interface LinkedCharacter {
  id: string
  name: string
  look: string
  voice: string
  revision: number
  front: string | null
}

export async function charactersByIds(db: DbExecutor, ids: readonly string[]): Promise<Map<string, LinkedCharacter>> {
  const unique = [...new Set(ids.filter(isUuid))]
  if (!unique.length) return new Map()
  const rows = await db.select().from(studioCharacters).where(inArray(studioCharacters.id, unique))
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, look: r.look, voice: r.voice, revision: r.revision, front: characterAnglesOf(r).front ?? null }]))
}

/* ---------- Bộ ảnh sản phẩm ---------- */

function toProductSetDto(row: StudioProductSetRow, images: ReadonlyMap<string, StudioImage>, usedBy: number): StudioProductSetDto {
  const ids = productImagesOf(row)
  const image = (id: string | undefined) => (id ? (images.get(id) ?? null) : null)
  return {
    id: row.id,
    name: row.name,
    images: { front: image(ids.front), side: image(ids.side), label: image(ids.label) },
    revision: row.revision,
    usedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function productSetDtos(db: DbExecutor, rows: readonly StudioProductSetRow[], now: Date, id?: string): Promise<StudioProductSetDto[]> {
  const images = await studioImagesById(db, rows.flatMap((r) => Object.values(productImagesOf(r))), now)
  const usage = await productSetUsage(db, id)
  return rows.map((r) => toProductSetDto(r, images, usage.get(r.id) ?? 0))
}

async function loadProductSet(db: DbExecutor, id: string): Promise<StudioProductSetRow> {
  const [row] = await db.select().from(studioProductSets).where(eq(studioProductSets.id, id))
  if (!row) throw productSetGone()
  return row
}

export async function listStudioProductSets(db: DbExecutor, now: Date = new Date()): Promise<StudioProductSetDto[]> {
  const rows = await db.select().from(studioProductSets).orderBy(desc(studioProductSets.updatedAt), desc(studioProductSets.id)).limit(VIDEO_PRODUCT_SETS_MAX)
  return productSetDtos(db, rows, now)
}

export async function getStudioProductSet(db: DbExecutor, id: string, now: Date = new Date()): Promise<StudioProductSetDto> {
  const [dto] = await productSetDtos(db, [await loadProductSet(db, id)], now, id)
  return dto!
}

/** Ảnh của bộ phải là ảnh chụp thật (tải lên) còn và `ready` — khoá `FOR KEY SHARE` tới hết transaction. */
async function checkProductImage(tx: Tx, angle: VideoProductAngle, assetId: string) {
  const problem = await lockUploadedImage(tx, assetId)
  if (problem === 'missing') throw invalid(['images', angle], IMAGE_MISSING)
  if (problem === 'not_ready') throw invalid(['images', angle], IMAGE_NOT_READY)
  if (problem === 'not_upload') throw invalid(['images', angle], PRODUCT_PHOTO_REQUIRED)
}

/** Tạo bộ ảnh. Đã có `VIDEO_PRODUCT_SETS_MAX` → 400 path `''`. */
export async function createStudioProductSet(deps: LibraryDeps, input: CreateStudioProductSetRequest): Promise<StudioProductSetDto> {
  const now = nowOf(deps)
  const row = await deps.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('studio:product_sets', 0))`)
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(studioProductSets)
    if (Number(n) >= VIDEO_PRODUCT_SETS_MAX) throw invalid([], `Tối đa ${VIDEO_PRODUCT_SETS_MAX} bộ ảnh sản phẩm — xoá bớt`)
    const images: Partial<Record<VideoProductAngle, string>> = {}
    for (const angle of VIDEO_PRODUCT_ANGLES) {
      const assetId = input.images[angle]
      if (!assetId) continue
      await checkProductImage(tx, angle, assetId)
      images[angle] = assetId
    }
    const [created] = await tx.insert(studioProductSets).values({ name: input.name.trim(), images, createdAt: now, updatedAt: now }).returning()
    return created!
  })
  return getStudioProductSet(deps.db, row.id, now)
}

/** Sửa tên / ảnh của bộ (`front` không bỏ được). `revision` lệch → 409. */
export async function patchStudioProductSet(deps: LibraryDeps, id: string, input: PatchStudioProductSetRequest): Promise<StudioProductSetDto> {
  const now = nowOf(deps)
  await deps.db.transaction(async (tx) => {
    const row = await loadProductSet(tx, id)
    if (row.revision !== input.revision) throw conflict()
    const current = productImagesOf(row)
    const images = { ...current }
    for (const angle of VIDEO_PRODUCT_ANGLES) {
      const next = input.images?.[angle]
      if (next === undefined || next === (current[angle] ?? null)) continue
      if (next === null) delete images[angle]
      else {
        await checkProductImage(tx, angle, next)
        images[angle] = next
      }
    }
    if (!images.front) throw invalid(['images', 'front'], 'Cần ảnh mặt trước')
    const [updated] = await tx
      .update(studioProductSets)
      .set({ ...(input.name !== undefined ? { name: input.name.trim() } : {}), images, revision: row.revision + 1, updatedAt: now })
      .where(and(eq(studioProductSets.id, id), eq(studioProductSets.revision, row.revision)))
      .returning({ id: studioProductSets.id })
    if (!updated) throw conflict()
  })
  return getStudioProductSet(deps.db, id, now)
}

/** Xoá bộ ảnh (brief đang dùng giữ id; bước 1 báo "Bộ ảnh sản phẩm đã bị xoá"). Không có → 404. */
export async function deleteStudioProductSet(db: DbExecutor, id: string): Promise<void> {
  const deleted = await db.delete(studioProductSets).where(eq(studioProductSets.id, id)).returning({ id: studioProductSets.id })
  if (!deleted.length) throw productSetGone()
}

/** Bộ ảnh của brief: tên + id ảnh theo góc; không có → null. */
export async function productSetInfo(db: DbExecutor, id: string | null): Promise<{ id: string; name: string; images: Partial<Record<VideoProductAngle, string>> } | null> {
  if (!id || !isUuid(id)) return null
  const [row] = await db.select().from(studioProductSets).where(eq(studioProductSets.id, id))
  return row ? { id: row.id, name: row.name, images: productImagesOf(row) } : null
}

/* ---------- Ảnh giữ khỏi cron dọn ---------- */

/** Mọi ảnh của nhân vật (góc + phương án) và bộ sản phẩm — `studioKeptImageIds` gộp vào. */
export async function libraryImageIds(db: DbExecutor): Promise<string[]> {
  const characters = await db.select({ angles: studioCharacters.angles, candidates: studioCharacters.candidates }).from(studioCharacters)
  const sets = await db.select({ images: studioProductSets.images }).from(studioProductSets)
  return [
    ...characters.flatMap((c) => [...Object.values(characterAnglesOf(c)), ...(Array.isArray(c.candidates) ? c.candidates.filter(isUuid) : [])]),
    ...sets.flatMap((s) => Object.values(productImagesOf(s))),
  ]
}
