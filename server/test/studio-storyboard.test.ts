// Ma trận Story 10.5 — Storyboard của dự án video (bước 4). Qua app thật (buildApp) + Postgres nhúng + pg-boss + OpenAI giả +
// Cloudinary giả (không gọi mạng, không gọi Muse). Phủ: cần kịch bản + nhân vật đã duyệt, "Tạo khung" (1 ô ảnh AI / cảnh,
// cỡ theo khung hình, ảnh tham khảo sản phẩm → người nói → cận nhãn), Tạo lại giữ 4 phương án mới nhất, Sửa khung (ảnh 1 =
// khung đang chọn), chọn phương án, 409, cảnh ngoài khoảng, khung "cũ" theo mô tả cảnh (không theo lời), Giữ nguyên, duyệt
// (thiếu / cũ → 400 theo cảnh), khung cảnh 1 thành ảnh số 1 gửi Muse, kịch bản bớt cảnh → cắt khung, ảnh khung giữ khỏi cron
// dọn, dự án có ảnh sản phẩm mà ảnh không còn → 400, route AI không có khi thiếu `jobs`.
import { randomBytes } from 'node:crypto'
import {
  ErrorResponse,
  MediaAssetDto,
  OPENING_FRAME_LABEL,
  StudioCharacterDto,
  StudioProductSetDto,
  VIDEO_FRAME_CANDIDATES,
  VideoProjectDto,
  VideoProjectsResponse,
  type VideoBriefInput,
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
import { FRAME_NO_TEXT, setOpenAiKey } from '../src/modules/ai/index.ts'
import { handleImageGenerateJob } from '../src/modules/content/index.ts'
import { createSession } from '../src/modules/settings/index.ts'
import { studioKeptImageIds } from '../src/modules/studio/index.ts'
import { createDb, type DbHandle } from '../src/platform/db/index.ts'
import { createEventPublisher, type EventPublisher } from '../src/platform/events/index.ts'
import { createBoss, createJobSender, ensureQueues, type JobSender } from '../src/platform/jobs/index.ts'
import { createLogger } from '../src/platform/log/index.ts'

const ORIGIN = 'http://localhost:5173'
const GOOD = 'sk-proj-STORYBOARD-key-aaaa1111'
const CREDS = { cloudName: 'demo-cloud', apiKey: '123456789012345', apiSecret: 'S3cr3t-STORYBOARD' }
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
  await handle.sql`delete from video_jobs`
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
  boss = createBoss(inject('databaseUrl'), 'ottm-test-studio-storyboard', { background: false })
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

function api(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown, opts: { on?: FastifyInstance } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, cookie }
  if (body !== undefined) headers['content-type'] = 'application/json'
  return (opts.on ?? app).inject({ method, url, headers, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) })
}
const errorOf = (res: { json(): unknown }) => ErrorResponse.parse(res.json()).error
const detailsOf = (res: { json(): unknown }) =>
  ((errorOf(res).details as { path: (string | number)[]; message: string }[] | undefined) ?? []).map((d) => [d.path, d.message])
const pathOf = (res: { json(): unknown }) => detailsOf(res)[0]?.[0]
async function upload(): Promise<MediaAssetDto> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/media-assets', headers: { cookie, origin: ORIGIN, 'content-type': 'image/png' }, payload: FAKE_PNG })
  expect(res.statusCode, res.body).toBe(201)
  return MediaAssetDto.parse(res.json())
}
const imageDeps = () => ({ db: handle.db, events, cipher, openai, media, log })
/** Chạy hết job `content.image.generate` đang chờ (như worker) rồi xoá job. */
async function runImageJobs(): Promise<{ mediaAssetId: string; size?: string }[]> {
  const rows = await handle.sql<{ data: { mediaAssetId: string; size?: string } }[]>`
    select data from pgboss.job where name = 'content.image.generate' order by created_on, id`
  for (const r of rows) await handleImageGenerateJob(imageDeps(), { data: r.data, retryCount: 0, retryLimit: 2 })
  await handle.sql`delete from pgboss.job where name = 'content.image.generate'`
  return rows.map((r) => r.data)
}

const BRIEF: VideoBriefInput = {
  productName: 'Serum B5',
  idea: 'Da khô sau đêm điều hoà, serum làm dịu ngay',
  format: 'ugc_review',
  description: 'Chai 30 ml, chiết xuất rau má',
  voice: 'dialogue',
  character: 'Cô gái 25 tuổi, áo len trắng',
  offer: 'Giảm 20% tuần này',
  aspect: '9:16',
  durationSec: 30,
}
const STORY_OUT = {
  title: 'Lan và đêm điều hoà',
  logline: 'Lan da khô sau đêm điều hoà, thử serum và thấy dịu ngay',
  beats: ['Lan sờ má khô căng', 'Lan thoa serum, da dịu', 'Lan rủ bạn nhắn shop'],
  cast: [{ key: 'c1', name: 'Lan', role: 'khách hàng', look: 'Cô gái 25 tuổi, tóc ngang vai', voice: 'nữ, giọng miền Nam' }],
}
const SCRIPT_OUT = {
  title: 'Serum cứu da khô',
  hookOptions: [0, 1, 2].map((i) => ({ startSec: 0, endSec: 3, shot: `Mở ${i}`, line: 'Da khô căng ai hiểu không?', speaker: 'c1', onScreen: [] })),
  scenes: [
    { startSec: 0, endSec: 3, shot: 'Mở 0', line: 'Da khô căng ai hiểu không?', speaker: 'c1', onScreen: [] },
    { startSec: 3, endSec: 10, shot: 'Lan cầm chai serum', line: 'Chai ba mươi mi li lít', speaker: 'c1', onScreen: ['c1'] },
    { startSec: 10, endSec: 17, shot: 'Cận tay thoa serum', line: '', speaker: '', onScreen: [] },
    { startSec: 17, endSec: 23, shot: 'Lan cười, da căng mịn', line: 'Thấm liền, không bết', speaker: 'c1', onScreen: ['c1'] },
    { startSec: 23, endSec: 30, shot: 'Lan chỉ vào máy', line: 'Nhắn shop nha', speaker: 'c1', onScreen: ['c1'] },
  ],
}
const aiJson = (value: unknown) =>
  openai.onResponse(() => ({ ok: true, id: 'r', text: JSON.stringify(value), usage: { inputTokens: 800, cachedInputTokens: 0, outputTokens: 400 }, incomplete: null }))

async function project(res: { statusCode: number; body: string; json(): unknown }, status = 200): Promise<VideoProjectDto> {
  expect(res.statusCode, res.body).toBe(status)
  return VideoProjectDto.parse(res.json())
}
const P = (id: string, path = '') => `/api/v1/studio/projects/${id}${path}`
const call = (p: VideoProjectDto, path: string, body: Record<string, unknown> = {}, on?: FastifyInstance) =>
  api('POST', P(p.id, path), { revision: p.revision, ...body }, on ? { on } : {})
const patch = async (p: VideoProjectDto, body: Record<string, unknown>) => project(await api('PATCH', P(p.id), { revision: p.revision, ...body }))
const reload = async (p: VideoProjectDto) => project(await api('GET', P(p.id)))

async function productSet(images: Record<string, string>) {
  const res = await api('POST', '/api/v1/studio/product-sets', { name: 'Serum B5 chai 30 ml', images })
  expect(res.statusCode, res.body).toBe(201)
  return StudioProductSetDto.parse(res.json())
}
async function readyCharacter(): Promise<StudioCharacterDto> {
  const res = await api('POST', '/api/v1/studio/characters', { name: 'Lan thư viện', look: 'Cô gái mặc áo dài đỏ, tóc dài', voice: 'nữ' })
  expect(res.statusCode, res.body).toBe(201)
  const created = StudioCharacterDto.parse(res.json())
  const img = await upload()
  const ready = await api('PATCH', `/api/v1/studio/characters/${created.id}`, { revision: created.revision, consent: true, angles: { front: img.id } })
  expect(ready.statusCode, ready.body).toBe(200)
  return StudioCharacterDto.parse(ready.json())
}

/** Dự án đã duyệt brief + cốt truyện + kịch bản (AI giả), chưa gắn nhân vật. */
async function scriptApproved(brief: VideoBriefInput) {
  const created = await project(await api('POST', '/api/v1/studio/projects', {}), 201)
  let p = await patch(created, { brief })
  p = await project(await call(p, '/approve', { step: 'brief' }))
  aiJson(STORY_OUT)
  p = await project(await call(p, '/story'))
  p = await project(await call(p, '/approve', { step: 'story' }))
  aiJson(SCRIPT_OUT)
  p = await project(await call(p, '/script'))
  return project(await call(p, '/approve', { step: 'script' }))
}

/** Bộ ảnh sản phẩm (mặt trước + cận nhãn) + Lan đã gắn và duyệt. */
async function ready() {
  const [front, label] = [await upload(), await upload()]
  const set = await productSet({ front: front.id, label: label.id })
  const lan = await readyCharacter()
  const scripted = await scriptApproved({ ...BRIEF, productSetId: set.id })
  const linked = await patch(scripted, { characterLinks: { c1: lan.id } })
  const p = await project(await call(linked, '/approve', { step: 'characters' }))
  return { p, front, label, lan, portrait: lan.angles.front!.assetId }
}

const generate = async (p: VideoProjectDto, scenes: number[]) => project(await call(p, '/storyboard/frames', { scenes }))
/** Tạo khung cho mọi cảnh rồi chạy job ảnh. */
async function allFrames(p: VideoProjectDto) {
  await generate(p, p.storyboard.frames.map((f) => f.index))
  await runImageJobs()
  return reload(p)
}

/* ---------- Tạo / tạo lại / sửa / chọn ---------- */

describe('Story 10.5: tạo khung, tạo lại, sửa, chọn phương án', () => {
  it('cần kịch bản + nhân vật đã duyệt; 1 ô ảnh AI / cảnh, cỡ theo khung hình, ảnh tham khảo theo cảnh; cảnh ngoài khoảng → 400; 409', async () => {
    const { p, front, label, portrait } = await ready()
    // Chưa duyệt nhân vật → 400 path storyboard, không ghi gì.
    const early = await call(await scriptApproved(BRIEF), '/storyboard/frames', { scenes: [0] })
    expect([early.statusCode, detailsOf(early)]).toEqual([400, [[['storyboard'], 'Duyệt kịch bản và nhân vật trước']]])
    expect(p.storyboard.frames.map((f) => [f.index, f.image, f.candidates, f.stale])).toEqual([0, 1, 2, 3, 4].map((i) => [i, null, [], false]))
    expect(p.storyboard.frames[0]!.refs.map((r) => [r.assetId, r.label])).toEqual([
      [front.id, 'Sản phẩm — mặt trước'],
      [portrait, 'Lan — chân dung'],
      [label.id, 'Sản phẩm — cận nhãn'],
    ])
    expect(p.storyboard.frames[2]!.refs.map((r) => r.assetId)).toEqual([front.id, label.id])
    expect([p.approved.storyboard, p.stale.storyboard]).toEqual([false, false])

    const out = await generate(p, [0, 2])
    expect(out.revision).toBe(p.revision + 2)
    expect(out.storyboard.frames.map((f) => f.image?.status ?? null)).toEqual(['pending', null, 'pending', null, null])
    expect(out.storyboard.frames[0]!.candidates.map((c) => c.assetId)).toEqual([out.storyboard.frames[0]!.image!.assetId])
    const jobs = await runImageJobs()
    expect(jobs.map((j) => j.size)).toEqual(['1024x1536', '1024x1536'])
    expect(openai.editRequests.map((r) => r.images.length)).toEqual([3, 2])
    const [first, third] = openai.editRequests.map((r) => r.prompt)
    expect(first).toContain('scene 1 of 5')
    expect(first).toContain('Scene: «Mở 0»')
    expect(first).toContain('Image 2 is «Lan» — use exactly this face, hairstyle and outfit. Appearance: «Cô gái mặc áo dài đỏ, tóc dài».')
    expect(first).toContain('Speaking in this scene: «Lan».')
    expect(first!.endsWith(FRAME_NO_TEXT)).toBe(true)
    expect(third).toContain('No people in this shot.')
    expect(third).not.toContain('«Lan»')
    const done = await reload(p)
    expect(done.storyboard.frames.map((f) => f.image?.status ?? null)).toEqual(['ready', null, 'ready', null, null])

    // Cảnh ngoài khoảng → 400 path scenes; revision cũ → 409; body sai → 400.
    const outside = await call(done, '/storyboard/frames', { scenes: [5] })
    expect([outside.statusCode, pathOf(outside)]).toEqual([400, ['scenes']])
    const stale = await call(p, '/storyboard/frames', { scenes: [1] })
    expect([stale.statusCode, errorOf(stale).code]).toEqual([409, 'VERSION_CONFLICT'])
    expect((await call(done, '/storyboard/frames', { scenes: [] })).statusCode).toBe(400)
    expect((await call(done, '/storyboard/frames', { scenes: [1, 1] })).statusCode).toBe(400)
    expect((await api('POST', P(done.id, '/storyboard/frames/8/pick'), { revision: done.revision, assetId: front.id })).statusCode).toBe(400)
  })

  it(`Tạo lại giữ ${VIDEO_FRAME_CANDIDATES} phương án mới nhất (mới lên đầu, thành khung); Sửa khung (ảnh 1 = khung đang chọn); chọn phương án`, async () => {
    const { p, front, portrait } = await ready()
    // Sửa khi chưa có khung → 400.
    const noFrame = await call(p, '/storyboard/frames/0/edit', { instruction: 'cho Lan cười' })
    expect(detailsOf(noFrame)).toEqual([[['storyboard', 'frames', 0], 'Tạo khung trước khi sửa']])
    let cur = p
    const made: string[] = []
    for (let i = 0; i < VIDEO_FRAME_CANDIDATES + 1; i++) {
      cur = await generate(cur, [0])
      made.unshift(cur.storyboard.frames[0]!.image!.assetId)
    }
    await runImageJobs()
    cur = await reload(cur)
    const f0 = cur.storyboard.frames[0]!
    expect(f0.candidates.map((c) => c.assetId)).toEqual(made.slice(0, VIDEO_FRAME_CANDIDATES))
    expect(f0.image!.assetId).toBe(made[0])

    // Sửa khung: ảnh 1 = khung đang chọn, rồi SP mặt trước + chân dung người nói; ô mới thành khung.
    const instruction = 'cho Lan cầm chai bằng tay phải'
    const edited = await project(await call(cur, '/storyboard/frames/0/edit', { instruction }))
    const editCell = edited.storyboard.frames[0]!.image!.assetId
    expect(edited.storyboard.frames[0]!.candidates.map((c) => c.assetId)).toEqual([editCell, ...made.slice(0, VIDEO_FRAME_CANDIDATES - 1)])
    const [row] = await handle.sql<{ reference_asset_id: string; extra_reference_ids: string[]; prompt: string }[]>`
      select reference_asset_id, extra_reference_ids, prompt from media_assets where id = ${editCell}`
    expect([row!.reference_asset_id, row!.extra_reference_ids]).toEqual([made[0], [front.id, portrait]])
    expect(row!.prompt).toMatch(/^Edit image 1, a storyboard frame\. Change only this: «cho Lan cầm chai bằng tay phải»/)
    expect(row!.prompt).toContain('Image 2 is the product «Serum B5»')
    expect((await call(edited, '/storyboard/frames/0/edit', { instruction: '   ' })).statusCode).toBe(400)
    // Khung đang chọn chưa xong → không sửa được.
    const busy = await call(edited, '/storyboard/frames/0/edit', { instruction })
    expect(pathOf(busy)).toEqual(['storyboard', 'frames', 0])

    // Chọn phương án: phải thuộc cảnh và sẵn sàng.
    const pendingPick = await call(edited, '/storyboard/frames/0/pick', { assetId: editCell })
    expect(detailsOf(pendingPick)).toEqual([[['assetId'], 'Phương án chưa sẵn sàng']])
    const foreign = await call(edited, '/storyboard/frames/0/pick', { assetId: made[VIDEO_FRAME_CANDIDATES]! })
    expect(detailsOf(foreign)).toEqual([[['assetId'], 'Phương án không thuộc cảnh này']])
    const picked = await project(await call(edited, '/storyboard/frames/0/pick', { assetId: made[2]! }))
    expect([picked.storyboard.frames[0]!.image!.assetId, picked.storyboard.frames[0]!.stale, picked.revision]).toEqual([made[2], false, edited.revision + 1])
    const old = await call(edited, '/storyboard/frames/0/pick', { assetId: made[1]! })
    expect(old.statusCode).toBe(409)
  })
})

/* ---------- Cũ / Giữ nguyên / duyệt / Muse ---------- */

describe('Story 10.5: khung cũ, Giữ nguyên, duyệt, khung mở đầu gửi Muse, bớt cảnh, cron dọn', () => {
  it('thiếu khung → 400 theo cảnh; duyệt → khung cảnh 1 là ảnh số 1 gửi Muse; đổi lời không làm khung cũ, đổi mô tả cảnh thì có; Giữ nguyên', async () => {
    const { p, front, portrait, label } = await ready()
    const missing = await call(p, '/approve', { step: 'storyboard' })
    expect([missing.statusCode, detailsOf(missing)]).toEqual([400, [0, 1, 2, 3, 4].map((i) => [['storyboard', 'frames', i], `Cảnh ${i + 1} chưa có khung`])])
    const filled = await allFrames(p)
    const approved = await project(await call(filled, '/approve', { step: 'storyboard' }))
    const opening = approved.storyboard.frames[0]!.image!
    expect([approved.approved.storyboard, approved.stale.storyboard]).toEqual([true, false])
    expect(approved.museImages).toEqual([
      { assetId: opening.assetId, url: opening.url, label: OPENING_FRAME_LABEL },
      { assetId: front.id, url: front.url, label: 'Sản phẩm — mặt trước' },
      { assetId: portrait, url: expect.any(String), label: 'Lan — chân dung' },
      { assetId: label.id, url: label.url, label: 'Sản phẩm — cận nhãn' },
    ])
    expect(VideoProjectsResponse.parse((await api('GET', '/api/v1/studio/projects')).json()).projects[0]!.step).toBe('storyboard')
    // Ghép prompt với AI giả → dòng khung mở đầu.
    aiJson({ look: 'Handheld footage.', characters: ['A Vietnamese woman'], scenes: SCRIPT_OUT.scenes.map((_, i) => `Shot ${i + 1}`) })
    const prompted = await project(await call(approved, '/prompt'))
    expect(prompted.prompt).toContain('Image 1 is the opening frame — start the video from exactly this shot (same framing, people and product), then continue the story.')

    // Đổi lời cảnh 2 → kịch bản hết duyệt, khung không cũ.
    const scenes = prompted.script!.scenes
    const relined = await patch(prompted, { script: { ...prompted.script, scenes: scenes.map((s, i) => (i === 1 ? { ...s, line: 'Chai nhỏ gọn lắm' } : s)) } })
    expect([relined.approved.script, relined.approved.storyboard, relined.stale.storyboard]).toEqual([false, false, false])
    expect(relined.museImages[0]!.assetId).toBe(front.id)
    expect(relined.stale.prompt).toBe(true)
    // Đổi mô tả cảnh 3 → khung cảnh 3 cũ.
    const reshot = await patch(relined, { script: { ...relined.script, scenes: relined.script!.scenes.map((s, i) => (i === 2 ? { ...s, shot: 'Cận chai trên bàn đá' } : s)) } })
    expect(reshot.storyboard.frames.map((f) => f.stale)).toEqual([false, false, true, false, false])
    expect(reshot.stale.storyboard).toBe(true)
    const reapproved = await project(await call(reshot, '/approve', { step: 'script' }))
    const old = await call(reapproved, '/approve', { step: 'storyboard' })
    expect(detailsOf(old)).toEqual([[['storyboard', 'frames', 2], 'Khung cảnh 3 đã cũ — tạo lại hoặc Giữ nguyên']])
    const kept = await project(await call(reapproved, '/keep', { step: 'storyboard' }))
    expect([kept.stale.storyboard, kept.storyboard.frames[2]!.stale]).toEqual([false, false])
    const again = await project(await call(kept, '/approve', { step: 'storyboard' }))
    expect(again.approved.storyboard).toBe(true)
    // Tạo lại một khung → dấu storyboard đổi → hết duyệt (khung mở đầu rời khỏi ảnh Muse).
    const regen = await generate(again, [0])
    expect([regen.approved.storyboard, regen.museImages[0]!.assetId]).toEqual([false, front.id])
  })

  it('kịch bản bớt cảnh → cắt khung; ảnh khung (đang chọn + phương án) giữ khỏi cron dọn; khung bị cắt thì không', async () => {
    const { p } = await ready()
    const filled = await allFrames(p)
    const ids = filled.storyboard.frames.map((f) => f.image!.assetId)
    const three = await patch(filled, { script: { ...filled.script, scenes: filled.script!.scenes.slice(0, 3).map((s, i) => (i === 2 ? { ...s, endSec: 30 } : s)) } })
    expect(three.storyboard.frames.map((f) => f.image!.assetId)).toEqual(ids.slice(0, 3))
    const [row] = await handle.sql<{ storyboard: { frames: unknown[] } }[]>`select storyboard from video_projects where id = ${p.id}`
    expect(row!.storyboard.frames).toHaveLength(3)
    const kept = new Set(await studioKeptImageIds(handle.db))
    for (const id of ids.slice(0, 3)) expect(kept.has(id)).toBe(true)
    for (const id of ids.slice(3)) expect(kept.has(id)).toBe(false)
    // jsonb hỏng → khung rỗng, không làm hỏng màn / lượt dọn.
    await handle.sql`update video_projects set storyboard = '{"frames": "x"}'::jsonb where id = ${p.id}`
    const broken = await reload(p)
    expect(broken.storyboard.frames.map((f) => f.image)).toEqual([null, null, null])
    expect(Array.isArray(await studioKeptImageIds(handle.db))).toBe(true)
  })

  it('dự án có ảnh sản phẩm mà ảnh không còn → 400 (không cho AI tự vẽ sản phẩm); không `jobs` → không có route tạo / sửa khung', async () => {
    const [prod] = [await upload()]
    const lan = await readyCharacter()
    const scripted = await scriptApproved({ ...BRIEF, references: [{ assetId: prod.id, role: 'product' }] })
    const p = await project(await call(await patch(scripted, { characterLinks: { c1: lan.id } }), '/approve', { step: 'characters' }))
    expect(p.storyboard.frames[0]!.refs.map((r) => r.label)).toEqual(['Sản phẩm', 'Lan — chân dung'])
    await handle.sql`delete from media_assets where id = ${prod.id}`
    const after = await reload(p)
    const res = await call(after, '/storyboard/frames', { scenes: [0] })
    expect(detailsOf(res)).toEqual([[['storyboard'], 'Ảnh sản phẩm không còn — chọn lại ở bước Brief']])
    expect(openai.editRequests).toHaveLength(0)

    const noJobs = build({ jobs: false })
    try {
      expect((await call(after, '/storyboard/frames', { scenes: [0] }, noJobs)).statusCode).toBe(404)
      expect((await call(after, '/storyboard/frames/0/edit', { instruction: 'x' }, noJobs)).statusCode).toBe(404)
      expect((await call(after, '/storyboard/frames/0/pick', { assetId: prod.id }, noJobs)).statusCode).toBe(400)
    } finally {
      await noJobs.close()
    }
  })
})
