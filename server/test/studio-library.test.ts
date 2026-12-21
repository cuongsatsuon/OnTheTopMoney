// Ma trận Story 10.4 — Thư viện Xưởng video: nhân vật (5 góc, phương án chân dung AI, ảnh người thật cần xác nhận đồng ý)
// + bộ ảnh sản phẩm thật. Qua app thật (buildApp) + Postgres nhúng + pg-boss + OpenAI giả + Cloudinary giả (không gọi mạng,
// không gọi Muse). Phủ: CRUD + lưu tự động + 409, trần 50, đồng ý ảnh thật, ảnh không còn / chưa xong / AI lạ, "AI tạo 4
// chân dung" (4 ô + 4 job `1024x1024` cùng transaction, giữ 8 phương án, mô tả trống → 400), "Tạo cả 4 góc" (cần chân dung
// chính, ảnh tham khảo = chân dung, `body` 1024x1536), bộ sản phẩm chỉ nhận ảnh tải lên, jsonb hỏng / ảnh mất / ô kẹt,
// route ảnh AI không có khi thiếu `jobs`, 401.
import { randomBytes } from 'node:crypto'
import {
  ErrorResponse,
  IMAGE_PENDING_MS,
  MediaAssetDto,
  StudioCharacterDto,
  StudioCharactersResponse,
  StudioProductSetDto,
  StudioProductSetsResponse,
  VIDEO_CONSENT_TEXT,
  VIDEO_PORTRAIT_KEEP,
} from '@ottm/shared'
import type { FastifyInstance } from 'fastify'
import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import { createSecretCipher } from '../src/adapters/crypto/index.ts'
import { FAKE_PNG, createFakeCloudinary, type FakeCloudinary } from '../src/adapters/media/fake.ts'
import { createMediaStores, type MediaStores } from '../src/adapters/media/index.ts'
import { createFakeOpenAiAdapter, type FakeOpenAiAdapter } from '../src/adapters/openai/fake.ts'
import { buildApp } from '../src/app/app.ts'
import { SESSION_COOKIE } from '../src/app/auth/index.ts'
import { setOpenAiKey } from '../src/modules/ai/index.ts'
import { generateImageAsset, handleImageGenerateJob } from '../src/modules/content/index.ts'
import { createSession } from '../src/modules/settings/index.ts'
import { createDb, type DbHandle } from '../src/platform/db/index.ts'
import { createEventPublisher, type EventPublisher } from '../src/platform/events/index.ts'
import { createBoss, createJobSender, ensureQueues, type JobSender } from '../src/platform/jobs/index.ts'
import { createLogger } from '../src/platform/log/index.ts'

const ORIGIN = 'http://localhost:5173'
const GOOD = 'sk-proj-LIBRARY-key-aaaa1111'
const CREDS = { cloudName: 'demo-cloud', apiKey: '123456789012345', apiSecret: 'S3cr3t-LIBRARY' }
const LOOK = 'Cô gái 25 tuổi, tóc đen ngang vai, áo len trắng'
const MISSING = '0190a0a0-0000-7000-8000-000000000000'
const cipher = createSecretCipher({ keys: new Map([['k1', randomBytes(32)]]), activeKeyId: 'k1' })
const log = createLogger({ level: 'silent' })

let handle: DbHandle
let boss: PgBoss
let events: EventPublisher
let jobs: JobSender
let openai: FakeOpenAiAdapter
let cloud: FakeCloudinary
let media: MediaStores
let app: FastifyInstance
let cookie: string

async function cleanup() {
  await handle.sql`delete from video_projects`
  await handle.sql`delete from studio_characters`
  await handle.sql`delete from studio_product_sets`
  await handle.sql`delete from media_assets`
  await handle.sql`delete from ai_usage`
  await handle.sql`delete from ai_reservations`
  await handle.sql`delete from ai_budget_months`
  await handle.sql`delete from secrets where name = 'openai_api_key'`
  await handle.sql`delete from sessions`
  await handle.sql`delete from pgboss.job where name = 'content.image.generate'`
}

function build(opts: { jobs?: boolean } = {}) {
  return buildApp({
    sql: handle.sql,
    db: handle.db,
    logger: log,
    http: { allowedOrigins: [ORIGIN] },
    events,
    ...(opts.jobs === false ? {} : { jobs }),
    media,
    ai: { cipher, openai },
  })
}

beforeAll(async () => {
  handle = createDb(inject('databaseUrl'), { max: 6 })
  boss = createBoss(inject('databaseUrl'), 'ottm-test-studio-library', { background: false })
  boss.on('error', () => {})
  await boss.start()
  await ensureQueues(boss)
  events = createEventPublisher(boss)
  jobs = createJobSender(boss)
})
afterAll(async () => {
  await cleanup()
  await boss.stop({ graceful: false })
  await handle.close()
})
beforeEach(async () => {
  await cleanup()
  openai = createFakeOpenAiAdapter()
  openai.set(GOOD, { ok: true })
  await setOpenAiKey({ db: handle.db, events, cipher, openai }, GOOD)
  cloud = createFakeCloudinary(CREDS)
  media = createMediaStores({ CLOUDINARY_URL: CREDS, CLOUDINARY_FOLDER: 'ottm-test' }, { fetch: cloud.fetch })
  app = build()
  cookie = `${SESSION_COOKIE}=${(await createSession(handle.db)).token}`
  return async () => {
    await app.close()
  }
})

/* ---------- Helper ---------- */

function api(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown, opts: { auth?: boolean; on?: FastifyInstance } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (opts.auth !== false) headers.cookie = cookie
  return (opts.on ?? app).inject({ method, url, headers, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) })
}
const errorOf = (res: { json(): unknown }) => ErrorResponse.parse(res.json()).error
const detailsOf = (res: { json(): unknown }) =>
  ((errorOf(res).details as { path: (string | number)[]; message: string }[] | undefined) ?? []).map((d) => [d.path, d.message])
async function upload(): Promise<MediaAssetDto> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/media-assets', headers: { cookie, origin: ORIGIN, 'content-type': 'image/png' }, payload: FAKE_PNG })
  expect(res.statusCode, res.body).toBe(201)
  return MediaAssetDto.parse(res.json())
}
const imageDeps = () => ({ db: handle.db, events, cipher, openai, media, log })
/** Ảnh AI đã `ready` không thuộc nhân vật nào (sinh qua job thật với OpenAI giả). */
async function aiImage(): Promise<string> {
  const [row] = await handle.sql<{ id: string }[]>`insert into media_assets (source, status, prompt) values ('ai', 'pending', 'A bottle') returning id`
  expect(await generateImageAsset(imageDeps(), row!.id, { finalAttempt: true })).toBe('ready')
  return row!.id
}
/** Chạy hết job `content.image.generate` đang chờ (như worker) rồi xoá job. */
async function runImageJobs(): Promise<{ mediaAssetId: string; size?: string }[]> {
  const rows = await handle.sql<{ id: string; data: { mediaAssetId: string; size?: string } }[]>`
    select id, data from pgboss.job where name = 'content.image.generate' order by created_on, id`
  for (const r of rows) await handleImageGenerateJob(imageDeps(), { data: r.data, retryCount: 0, retryLimit: 2 })
  await handle.sql`delete from pgboss.job where name = 'content.image.generate'`
  return rows.map((r) => r.data)
}
const counts = async () => {
  const [row] = await handle.sql<{ assets: number; jobs: number }[]>`
    select (select count(*)::int from media_assets) as assets,
           (select count(*)::int from pgboss.job where name = 'content.image.generate') as jobs`
  return row!
}

const C = (id = '') => `/api/v1/studio/characters${id ? `/${id}` : ''}`
const PS = (id = '') => `/api/v1/studio/product-sets${id ? `/${id}` : ''}`
async function character(res: { statusCode: number; body: string; json(): unknown }, status = 200): Promise<StudioCharacterDto> {
  expect(res.statusCode, res.body).toBe(status)
  return StudioCharacterDto.parse(res.json())
}
async function newCharacter(body: Record<string, unknown> = {}) {
  return character(await api('POST', C(), { name: 'Lan', look: LOOK, ...body }), 201)
}
async function patchCharacter(c: StudioCharacterDto, body: Record<string, unknown>) {
  return api('PATCH', C(c.id), { revision: c.revision, ...body })
}
async function productSet(res: { statusCode: number; body: string; json(): unknown }, status = 200): Promise<StudioProductSetDto> {
  expect(res.statusCode, res.body).toBe(status)
  return StudioProductSetDto.parse(res.json())
}

/* ---------- Nhân vật ---------- */

describe('Nhân vật: CRUD, lưu tự động, trần 50', () => {
  it('tạo (tên được trim, chưa ảnh) → danh sách → lưu tự động → revision lệch 409 → xoá 204 / 404', async () => {
    const c = await newCharacter({ name: '  Lan  ', voice: 'nữ, giọng miền Nam' })
    expect(c).toMatchObject({ name: 'Lan', look: LOOK, voice: 'nữ, giọng miền Nam', consent: false, revision: 0, candidates: [], ready: false, usedBy: 0 })
    expect(c.angles).toEqual({ front: null, left: null, right: null, profile: null, body: null })
    const list = StudioCharactersResponse.parse((await api('GET', C())).json()).characters
    expect(list.map((x) => x.id)).toEqual([c.id])
    const saved = await character(await patchCharacter(c, { name: 'Lan Anh', look: 'Tóc ngắn', voice: '' }))
    expect([saved.name, saved.look, saved.voice, saved.revision]).toEqual(['Lan Anh', 'Tóc ngắn', '', 1])
    const stale = await patchCharacter(c, { name: 'X' })
    expect([stale.statusCode, errorOf(stale).code]).toEqual([409, 'VERSION_CONFLICT'])
    expect((await patchCharacter(saved, { unknown: 1 })).statusCode).toBe(400)
    expect((await api('POST', C(), { name: '   ', look: '' })).statusCode).toBe(400)
    expect((await api('GET', C(MISSING))).statusCode).toBe(404)
    expect((await api('DELETE', C(c.id))).statusCode).toBe(204)
    expect((await api('DELETE', C(c.id))).statusCode).toBe(404)
  })

  it('đã có 50 nhân vật → 400 path "" "Tối đa 50 nhân vật — xoá bớt"', async () => {
    await handle.sql`insert into studio_characters (name, look) select 'NV ' || g, '' from generate_series(1, 50) g`
    const res = await api('POST', C(), { name: 'Thứ 51', look: '' })
    expect([res.statusCode, detailsOf(res)]).toEqual([400, [[[], 'Tối đa 50 nhân vật — xoá bớt']]])
  })
})

describe('Nhân vật: ảnh người thật + gắn ảnh vào góc', () => {
  it('ảnh tải lên chưa xác nhận đồng ý → 400 path consent; consent:true cùng lượt → gắn được; góc sau không cần gửi lại', async () => {
    expect(VIDEO_CONSENT_TEXT.length).toBeGreaterThan(10)
    const c = await newCharacter()
    const [face, side] = [await upload(), await upload()]
    const noConsent = await patchCharacter(c, { angles: { front: face.id } })
    expect([noConsent.statusCode, detailsOf(noConsent)]).toEqual([400, [[['consent'], 'Xác nhận đã có đồng ý của người trong ảnh']]])
    const ok = await character(await patchCharacter(c, { consent: true, angles: { front: face.id } }))
    expect([ok.consent, ok.ready, ok.angles.front]).toEqual([true, true, { assetId: face.id, url: face.url, status: 'ready', errorCode: null }])
    const more = await character(await patchCharacter(ok, { angles: { left: side.id } }))
    expect(more.angles.left?.assetId).toBe(side.id)
    // Gửi lại đúng giá trị đang có (kể cả consent:true lần nữa) không lỗi; Bỏ (null) → góc trống.
    const same = await character(await patchCharacter(more, { consent: true, angles: { front: face.id, left: null } }))
    expect([same.angles.front?.assetId, same.angles.left]).toEqual([face.id, null])
  })

  it('ảnh không còn / chưa xong / ảnh AI không phải phương án của nhân vật → 400 path angles.<góc>', async () => {
    const c = await newCharacter({ consent: true })
    expect(c.consent).toBe(true)
    const missing = await patchCharacter(c, { angles: { front: MISSING } })
    expect([missing.statusCode, detailsOf(missing)[0]?.[0]]).toEqual([400, ['angles', 'front']])
    const [pending] = await handle.sql<{ id: string }[]>`insert into media_assets (source, status, prompt) values ('ai', 'pending', 'x') returning id`
    const notReady = await patchCharacter(c, { angles: { left: pending!.id } })
    expect([notReady.statusCode, detailsOf(notReady)[0]?.[0]]).toEqual([400, ['angles', 'left']])
    const stranger = await aiImage()
    const foreign = await patchCharacter(c, { angles: { front: stranger } })
    expect([foreign.statusCode, detailsOf(foreign)[0]?.[0]]).toEqual([400, ['angles', 'front']])
    const foreignAngle = await patchCharacter(c, { angles: { body: stranger } })
    expect([foreignAngle.statusCode, detailsOf(foreignAngle)[0]?.[0]]).toEqual([400, ['angles', 'body']])
    expect((await patchCharacter(c, { angles: { back: stranger } })).statusCode).toBe(400)
    expect((await api('GET', C(c.id))).json()).toMatchObject({ revision: 0 })
  })
})

describe('Nhân vật: AI tạo 4 chân dung', () => {
  it('mô tả trống → 400 path look, không ô nào; có mô tả → 4 ô pending đầu danh sách + 4 job 1024x1024 → chạy job → chọn làm chân dung chính (không cần đồng ý)', async () => {
    const bare = await newCharacter({ look: '  ' })
    const before = await counts()
    const empty = await api('POST', C(bare.id) + '/portraits', { revision: bare.revision })
    expect([empty.statusCode, detailsOf(empty)[0]?.[0]]).toEqual([400, ['look']])
    expect(await counts()).toEqual(before)

    const c = await newCharacter()
    const res = await character(await api('POST', C(c.id) + '/portraits', { revision: c.revision }))
    expect(res.revision).toBe(1)
    expect(res.candidates).toHaveLength(4)
    expect(res.candidates.every((x) => x.status === 'pending' && x.url === null)).toBe(true)
    const ran = await runImageJobs()
    expect(ran.map((j) => j.size)).toEqual(Array(4).fill('1024x1024'))
    expect(new Set(ran.map((j) => j.mediaAssetId))).toEqual(new Set(res.candidates.map((x) => x.assetId)))
    expect(openai.imageRequests.map((r) => r.size)).toEqual(Array(4).fill('1024x1024'))
    expect(openai.imageRequests[0]!.prompt).toContain(`«${LOOK}»`)
    const ready = await character(await api('GET', C(c.id)))
    expect(ready.candidates.every((x) => x.status === 'ready' && x.url)).toBe(true)
    const chosen = await character(await patchCharacter(ready, { angles: { front: ready.candidates[2]!.assetId } }))
    expect([chosen.consent, chosen.ready, chosen.angles.front?.assetId]).toEqual([false, true, ready.candidates[2]!.assetId])
  })

  it('bấm 3 lần → giữ 8 phương án mới nhất (lô mới đứng đầu); revision lệch → 409, không ô / job nào', async () => {
    let c = await newCharacter()
    const batches: string[][] = []
    for (let i = 0; i < 3; i++) {
      c = await character(await api('POST', C(c.id) + '/portraits', { revision: c.revision }))
      batches.push(c.candidates.slice(0, 4).map((x) => x.assetId))
    }
    expect(c.candidates.map((x) => x.assetId)).toEqual([...batches[2]!, ...batches[1]!])
    expect(c.candidates).toHaveLength(VIDEO_PORTRAIT_KEEP)
    const before = await counts()
    const stale = await api('POST', C(c.id) + '/portraits', { revision: c.revision - 1 })
    expect([stale.statusCode, errorOf(stale).code]).toEqual([409, 'VERSION_CONFLICT'])
    expect(await counts()).toEqual(before)
  })
})

describe('Nhân vật: tạo 4 góc từ chân dung chính', () => {
  it('chưa có chân dung chính → 400 path angles "Chọn chân dung chính trước"; có → mỗi góc 1 ô (ảnh tham khảo = chân dung, body 1024x1536)', async () => {
    const c = await newCharacter()
    const early = await api('POST', C(c.id) + '/angles', { revision: c.revision, angles: ['left'] })
    expect([early.statusCode, detailsOf(early)]).toEqual([400, [[['angles'], 'Chọn chân dung chính trước']]])
    const face = await upload()
    const withFace = await character(await patchCharacter(c, { consent: true, angles: { front: face.id } }))
    const res = await character(await api('POST', C(c.id) + '/angles', { revision: withFace.revision, angles: ['left', 'right', 'profile', 'body'] }))
    expect(res.revision).toBe(withFace.revision + 4)
    expect([res.angles.left?.status, res.angles.body?.status, res.angles.front?.assetId]).toEqual(['pending', 'pending', face.id])
    const refs = await handle.sql<{ reference_asset_id: string | null }[]>`
      select reference_asset_id from media_assets where id in ${handle.sql([res.angles.left!.assetId, res.angles.body!.assetId])}`
    expect(refs.map((r) => r.reference_asset_id)).toEqual([face.id, face.id])
    const ran = await runImageJobs()
    const sizeOf = (id: string) => ran.find((j) => j.mediaAssetId === id)?.size
    expect([sizeOf(res.angles.left!.assetId), sizeOf(res.angles.body!.assetId)]).toEqual(['1024x1024', '1024x1536'])
    expect(openai.editRequests).toHaveLength(4)
    expect(openai.editRequests.every((r) => r.prompt.startsWith('Same person as the reference image'))).toBe(true)
    const done = await character(await api('GET', C(c.id)))
    expect(Object.values(done.angles).every((a) => a?.status === 'ready')).toBe(true)
    // Ảnh AI của góc này gắn sang góc khác → 400; "Tạo lại" một góc → ô mới thay ô cũ.
    const swap = await patchCharacter(done, { angles: { right: done.angles.left!.assetId } })
    expect([swap.statusCode, detailsOf(swap)[0]?.[0]]).toEqual([400, ['angles', 'right']])
    const again = await character(await api('POST', C(c.id) + '/angles', { revision: done.revision, angles: ['left'] }))
    expect(again.angles.left?.assetId).not.toBe(done.angles.left!.assetId)
    expect(again.angles.left?.status).toBe('pending')
    // Gửi lại ô pending của chính góc đó (lưu tự động) không lỗi.
    expect((await patchCharacter(again, { name: 'Lan', angles: { left: again.angles.left!.assetId } })).statusCode).toBe(200)
    expect((await api('POST', C(c.id) + '/angles', { revision: again.revision, angles: ['front'] })).statusCode).toBe(400)
    expect((await api('POST', C(c.id) + '/angles', { revision: again.revision, angles: [] })).statusCode).toBe(400)
  })

  it('app không có jobs → route ảnh AI không đăng ký (404); CRUD vẫn chạy', async () => {
    const bare = build({ jobs: false })
    const c = await character(await api('POST', C(), { name: 'Lan', look: LOOK }, { on: bare }), 201)
    expect((await api('POST', C(c.id) + '/portraits', { revision: c.revision }, { on: bare })).statusCode).toBe(404)
    await bare.close()
  })
})

describe('Ảnh mất, ô kẹt, jsonb hỏng', () => {
  it('ảnh không còn → failed không URL; ô pending quá IMAGE_PENDING_MS → failed IMAGE_FAILED; jsonb sai shape → bỏ phần hỏng', async () => {
    const c = await newCharacter()
    const res = await character(await api('POST', C(c.id) + '/portraits', { revision: c.revision }))
    const [gone, stuck] = [res.candidates[0]!.assetId, res.candidates[1]!.assetId]
    await handle.sql`delete from media_assets where id = ${gone}`
    await handle.sql`update media_assets set created_at = now() - ${`${IMAGE_PENDING_MS + 60_000} milliseconds`}::interval where id = ${stuck}`
    const read = await character(await api('GET', C(c.id)))
    expect(read.candidates.slice(0, 2)).toEqual([
      { assetId: gone, url: null, status: 'failed', errorCode: 'IMAGE_FAILED' },
      { assetId: stuck, url: null, status: 'failed', errorCode: 'IMAGE_FAILED' },
    ])
    await handle.sql`update studio_characters set angles = '"x"'::jsonb, candidates = ${JSON.stringify([1, 'abc', gone])}::jsonb`
    const broken = await character(await api('GET', C(c.id)))
    expect([broken.angles.front, broken.candidates.map((x) => x.assetId)]).toEqual([null, [gone]])
    const front = await upload()
    const set = await productSet(await api('POST', PS(), { name: 'Serum', images: { front: front.id } }), 201)
    await handle.sql`update studio_product_sets set images = '[1, 2]'::jsonb`
    expect((await productSet(await api('GET', PS(set.id)))).images).toEqual({ front: null, side: null, label: null })
  })
})

/* ---------- Bộ ảnh sản phẩm ---------- */

describe('Bộ ảnh sản phẩm', () => {
  it('tạo (mặt trước bắt buộc, chỉ ảnh tải lên) → sửa → 409 → xoá; ảnh AI → 400 "Dùng ảnh chụp thật của sản phẩm"', async () => {
    const [front, label, side] = [await upload(), await upload(), await upload()]
    expect((await api('POST', PS(), { name: 'Serum', images: {} })).statusCode).toBe(400)
    const ai = await aiImage()
    const fake = await api('POST', PS(), { name: 'Serum', images: { front: ai } })
    expect([fake.statusCode, detailsOf(fake)]).toEqual([400, [[['images', 'front'], 'Dùng ảnh chụp thật của sản phẩm']]])
    const missing = await api('POST', PS(), { name: 'Serum', images: { front: MISSING } })
    expect([missing.statusCode, detailsOf(missing)[0]?.[0]]).toEqual([400, ['images', 'front']])
    const set = await productSet(await api('POST', PS(), { name: '  Serum B5  ', images: { front: front.id, label: label.id } }), 201)
    expect(set).toMatchObject({ name: 'Serum B5', revision: 0, usedBy: 0 })
    expect(set.images).toEqual({
      front: { assetId: front.id, url: front.url, status: 'ready', errorCode: null },
      side: null,
      label: { assetId: label.id, url: label.url, status: 'ready', errorCode: null },
    })
    expect(StudioProductSetsResponse.parse((await api('GET', PS())).json()).productSets.map((x) => x.id)).toEqual([set.id])
    const edited = await productSet(await api('PATCH', PS(set.id), { revision: 0, name: 'Serum B5 30 ml', images: { side: side.id, label: null } }))
    expect([edited.name, edited.images.side?.assetId, edited.images.label, edited.revision]).toEqual(['Serum B5 30 ml', side.id, null, 1])
    expect((await api('PATCH', PS(set.id), { revision: 1, images: { front: null } })).statusCode).toBe(400)
    const aiSide = await api('PATCH', PS(set.id), { revision: 1, images: { side: ai } })
    expect(detailsOf(aiSide)).toEqual([[['images', 'side'], 'Dùng ảnh chụp thật của sản phẩm']])
    const stale = await api('PATCH', PS(set.id), { revision: 0, name: 'X' })
    expect([stale.statusCode, errorOf(stale).code]).toEqual([409, 'VERSION_CONFLICT'])
    expect((await api('DELETE', PS(set.id))).statusCode).toBe(204)
    expect((await api('GET', PS(set.id))).statusCode).toBe(404)
    expect((await api('DELETE', PS(set.id))).statusCode).toBe(404)
  })

  it('đã có 50 bộ → 400 path ""', async () => {
    const front = await upload()
    await handle.sql`insert into studio_product_sets (name, images) select 'Bộ ' || g, ${JSON.stringify({ front: front.id })}::jsonb from generate_series(1, 50) g`
    const res = await api('POST', PS(), { name: 'Bộ 51', images: { front: front.id } })
    expect([res.statusCode, detailsOf(res)]).toEqual([400, [[[], 'Tối đa 50 bộ ảnh sản phẩm — xoá bớt']]])
  })
})

it('401 khi chưa đăng nhập app', async () => {
  expect((await api('GET', C(), undefined, { auth: false })).statusCode).toBe(401)
  expect((await api('POST', C(), { name: 'Lan', look: '' }, { auth: false })).statusCode).toBe(401)
  expect((await api('GET', PS(), undefined, { auth: false })).statusCode).toBe(401)
})
