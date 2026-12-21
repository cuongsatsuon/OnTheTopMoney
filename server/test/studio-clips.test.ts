// Ma trận Story 10.6 — video từng cảnh rồi ghép (bước 5 của dự án video). Qua app thật (buildApp) + Postgres nhúng + pg-boss +
// sidecar giả (`/generate`, `/concat`) + Cloudinary giả + OpenAI giả (không gọi mạng, không gọi Muse). Phủ: cần prompt đã
// ghép (400 path `clips`), tạo clip mọi cảnh (job `scene` + enqueue cùng transaction, giây theo cảnh, ảnh theo cảnh), bỏ
// qua cảnh đang chạy, 409, chưa đăng nhập Muse, prompt job `scene` không có thời lượng cả video, clip xong → bản chọn suy ra khi đọc (worker không ghi dự án), ≤ 3
// lượt (lượt đã chọn bị đẩy ra → bỏ chọn), chọn / sửa prompt / tick / "theo prompt cũ", Ghép lại bằng AI xoá bản sửa tay,
// ghép (thiếu clip → 400 theo cảnh; `studio.concat` → done + độ dài ffprobe; hiện ở Thư viện), `CLIP_MISSING`,
// `CONCAT_FAILED` thử lại 1 lần, sweep chốt job ghép kẹt, thư viện không có clip cảnh, clip cảnh không chiếm trần video thường, > 30 giây chặn Tạo
// nhanh, 12 cảnh, trần clip đang chạy, jsonb hỏng, bớt cảnh → cắt clip.
import { randomBytes } from 'node:crypto'
import {
  CLIPS_NEED_PROMPT,
  CLIPS_NEED_SCRIPT,
  ErrorResponse,
  MediaAssetDto,
  StudioCharacterDto,
  StudioProductSetDto,
  VIDEO_SCENE_JOBS_ACTIVE_MAX,
  VIDEO_SCENE_TAKES,
  VideoJobsResponse,
  VideoProjectDto,
  type VideoBriefInput,
  type VideoScene,
} from '@ottm/shared'
import type { FastifyInstance } from 'fastify'
import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import { createSecretCipher } from '../src/adapters/crypto/index.ts'
import { FAKE_PNG, createFakeCloudinary, type FakeCloudinary } from '../src/adapters/media/fake.ts'
import { createMediaStores, type MediaStores } from '../src/adapters/media/index.ts'
import { createFakeOpenAiAdapter, type FakeOpenAiAdapter } from '../src/adapters/openai/fake.ts'
import { FAKE_STUDIO_TOKEN, FAKE_STUDIO_URL, createFakeVideoStudio, type FakeVideoStudio } from '../src/adapters/video-studio/fake.ts'
import { createVideoStudioClient, type VideoStudioClient } from '../src/adapters/video-studio/index.ts'
import { buildApp } from '../src/app/app.ts'
import { SESSION_COOKIE } from '../src/app/auth/index.ts'
import { setOpenAiKey } from '../src/modules/ai/index.ts'
import { createSession } from '../src/modules/settings/index.ts'
import { ConcatRetry, GenerateRetry, handleConcatJob, handleGenerateJob, sweepStaleVideoJobs } from '../src/modules/studio/index.ts'
import { createDb, type DbHandle } from '../src/platform/db/index.ts'
import { createEventPublisher, type EventPublisher } from '../src/platform/events/index.ts'
import { createBoss, createJobSender, ensureQueues, type JobSender } from '../src/platform/jobs/index.ts'
import { createLogger } from '../src/platform/log/index.ts'

const ORIGIN = 'http://localhost:5173'
const GOOD = 'sk-proj-CLIPS-key-aaaa1111'
const CREDS = { cloudName: 'demo-cloud', apiKey: '123456789012345', apiSecret: 'S3cr3t-CLIPS' }
const cipher = createSecretCipher({ keys: new Map([['k1', randomBytes(32)]]), activeKeyId: 'k1' })
const log = createLogger({ level: 'silent' })

let handle: DbHandle
let boss: PgBoss
let events: EventPublisher
let jobs: JobSender
let openai: FakeOpenAiAdapter
let cloud: FakeCloudinary
let media: MediaStores
let sidecar: FakeVideoStudio
let studio: VideoStudioClient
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
  await handle.sql`delete from pgboss.job where name in ('studio.generate', 'studio.concat', 'content.image.generate')`
}

beforeAll(async () => {
  handle = createDb(inject('databaseUrl'), { max: 6 })
  boss = createBoss(inject('databaseUrl'), 'ottm-test-studio-clips', { background: false })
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
  sidecar = createFakeVideoStudio()
  sidecar.loggedIn = true
  studio = createVideoStudioClient({ VIDEO_STUDIO_URL: FAKE_STUDIO_URL, VIDEO_STUDIO_TOKEN: FAKE_STUDIO_TOKEN }, { fetch: sidecar.fetch })
  app = buildApp({ sql: handle.sql, db: handle.db, logger: log, http: { allowedOrigins: [ORIGIN] }, events, jobs, media, ai: { cipher, openai }, studio })
  cookie = `${SESSION_COOKIE}=${(await createSession(handle.db)).token}`
  return async () => {
    await app.close()
  }
})

/* ---------- Helper ---------- */

function api(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) {
  const headers: Record<string, string> = { origin: ORIGIN, cookie }
  if (body !== undefined) headers['content-type'] = 'application/json'
  return app.inject({ method, url, headers, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) })
}
const errorOf = (res: { json(): unknown }) => ErrorResponse.parse(res.json()).error
const detailsOf = (res: { json(): unknown }) =>
  ((errorOf(res).details as { path: (string | number)[]; message: string }[] | undefined) ?? []).map((d) => [d.path, d.message])
async function upload(): Promise<MediaAssetDto> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/media-assets', headers: { cookie, origin: ORIGIN, 'content-type': 'image/png' }, payload: FAKE_PNG })
  expect(res.statusCode, res.body).toBe(201)
  return MediaAssetDto.parse(res.json())
}
async function project(res: { statusCode: number; body: string; json(): unknown }, status = 200): Promise<VideoProjectDto> {
  expect(res.statusCode, res.body).toBe(status)
  return VideoProjectDto.parse(res.json())
}
const P = (id: string, path = '') => `/api/v1/studio/projects/${id}${path}`
const call = (p: VideoProjectDto, path: string, body: Record<string, unknown> = {}) => api('POST', P(p.id, path), { revision: p.revision, ...body })
const patch = async (p: VideoProjectDto, body: Record<string, unknown>) => project(await api('PATCH', P(p.id), { revision: p.revision, ...body }))
const reload = async (p: VideoProjectDto) => project(await api('GET', P(p.id)))
const aiJson = (value: unknown) =>
  openai.onResponse(() => ({ ok: true, id: 'r', text: JSON.stringify(value), usage: { inputTokens: 800, cachedInputTokens: 0, outputTokens: 400 }, incomplete: null }))

/** Chạy hết job `studio.generate` đang chờ (như worker) rồi xoá job pg-boss. */
async function runGenerate(): Promise<string[]> {
  const rows = await handle.sql<{ data: { videoJobId: string } }[]>`select data from pgboss.job where name = 'studio.generate' order by created_on, id`
  for (const r of rows) await handleGenerateJob({ db: handle.db, studio, media, log }, { data: r.data })
  await handle.sql`delete from pgboss.job where name = 'studio.generate'`
  return rows.map((r) => r.data.videoJobId)
}
async function concatJobIds(): Promise<string[]> {
  const rows = await handle.sql<{ data: { videoJobId: string } }[]>`select data from pgboss.job where name = 'studio.concat' order by created_on, id`
  return rows.map((r) => r.data.videoJobId)
}
const runConcat = (id: string, retry: { retryCount: number; retryLimit: number } = { retryCount: 0, retryLimit: 0 }) =>
  handleConcatJob({ db: handle.db, studio, media, log }, { data: { videoJobId: id }, ...retry })
async function jobRow(id: string) {
  const [r] = await handle.sql<{ kind: string; scene_index: number | null; duration_sec: number; status: string; error_code: string | null; reference_asset_ids: string[] }[]>`
    select kind, scene_index, duration_sec, status, error_code, reference_asset_ids from video_jobs where id = ${id}`
  return r!
}
async function library() {
  return VideoJobsResponse.parse((await api('GET', '/api/v1/studio/jobs')).json()).jobs
}

const BRIEF: VideoBriefInput = {
  productName: 'Serum B5',
  idea: 'Da khô sau đêm điều hoà, serum làm dịu ngay',
  format: 'ugc_review',
  description: 'Chai 30 ml, chiết xuất rau má',
  benefits: 'thấm nhanh, không bết',
  character: 'Cô gái 25 tuổi, áo len trắng',
  offer: 'Giảm 20% tuần này',
  voice: 'dialogue',
  aspect: '9:16',
  durationSec: 30,
}
const STORY_OUT = {
  title: 'Lan và đêm điều hoà',
  logline: 'Lan da khô sau đêm điều hoà, thử serum và thấy dịu ngay',
  beats: ['Lan sờ má khô căng', 'Lan thoa serum, da dịu', 'Lan rủ bạn nhắn shop'],
  cast: [{ key: 'c1', name: 'Lan', role: 'khách hàng', look: 'Cô gái 25 tuổi, tóc ngang vai', voice: 'nữ, giọng miền Nam' }],
}
const SCENES: VideoScene[] = [
  { startSec: 0, endSec: 3, shot: 'Mở 0', line: 'Da khô căng ai hiểu không?', speaker: 'c1', onScreen: [] },
  { startSec: 3, endSec: 10, shot: 'Lan cầm chai serum', line: 'Chai ba mươi mi li lít', speaker: 'c1', onScreen: ['c1'] },
  { startSec: 10, endSec: 17, shot: 'Cận tay thoa serum', line: '', speaker: '', onScreen: [] },
  { startSec: 17, endSec: 23, shot: 'Lan cười, da căng mịn', line: 'Thấm liền, không bết', speaker: 'c1', onScreen: ['c1'] },
  { startSec: 23, endSec: 30, shot: 'Lan chỉ vào máy', line: 'Nhắn shop nha', speaker: 'c1', onScreen: ['c1'] },
]
const scriptOut = (scenes: VideoScene[]) => ({ title: 'Serum cứu da khô', hookOptions: [0, 1, 2].map(() => ({ ...scenes[0]! })), scenes })
const partsFor = (n: number) => ({ look: 'Handheld smartphone footage.', characters: ['A Vietnamese woman in her mid-20s'], scenes: Array.from({ length: n }, (_, i) => `Shot ${i + 1}`) })

/** Dự án: bộ ảnh sản phẩm + Lan (thư viện) đã duyệt, kịch bản `scenes` đã duyệt; `prompt` → AI đã ghép prompt. */
async function ready(opts: { brief?: Partial<VideoBriefInput>; scenes?: VideoScene[]; prompt?: boolean } = {}) {
  const scenes = opts.scenes ?? SCENES
  const [front, label] = [await upload(), await upload()]
  const setRes = await api('POST', '/api/v1/studio/product-sets', { name: 'Serum B5 chai 30 ml', images: { front: front.id, label: label.id } })
  const set = StudioProductSetDto.parse(setRes.json())
  const charRes = await api('POST', '/api/v1/studio/characters', { name: 'Lan thư viện', look: 'Cô gái mặc áo dài đỏ, tóc dài', voice: 'nữ' })
  const created = StudioCharacterDto.parse(charRes.json())
  const img = await upload()
  const lanRes = await api('PATCH', `/api/v1/studio/characters/${created.id}`, { revision: created.revision, consent: true, angles: { front: img.id } })
  const lan = StudioCharacterDto.parse(lanRes.json())
  let p = await project(await api('POST', '/api/v1/studio/projects', {}), 201)
  p = await patch(p, { brief: { ...BRIEF, ...opts.brief, productSetId: set.id } })
  p = await project(await call(p, '/approve', { step: 'brief' }))
  aiJson(STORY_OUT)
  p = await project(await call(p, '/story'))
  p = await project(await call(p, '/approve', { step: 'story' }))
  aiJson(scriptOut(scenes))
  p = await project(await call(p, '/script'))
  p = await project(await call(p, '/approve', { step: 'script' }))
  p = await patch(p, { characterLinks: { c1: lan.id } })
  p = await project(await call(p, '/approve', { step: 'characters' }))
  if (opts.prompt !== false) {
    aiJson(partsFor(scenes.length))
    p = await project(await call(p, '/prompt'))
  }
  return { p, front, label, portrait: lan.angles.front!.assetId }
}

const clips = async (p: VideoProjectDto, scenes: number[]) => project(await call(p, '/clips', { scenes }))

/* ---------- Tạo clip cảnh ---------- */

describe('Story 10.6: tạo clip từng cảnh', () => {
  it('cần prompt đã ghép; mỗi cảnh 1 job `scene` (giây theo cảnh, ảnh theo cảnh) + enqueue cùng transaction; cảnh đang chạy bỏ qua; 409; ngoài khoảng', async () => {
    // Lý do theo thứ tự bước: chưa có kịch bản → duyệt kịch bản; đã duyệt nhân vật nhưng chưa ghép prompt → ghép prompt.
    const bare = await project(await api('POST', '/api/v1/studio/projects', {}), 201)
    expect(detailsOf(await call(bare, '/clips', { scenes: [0] }))).toEqual([[['clips'], CLIPS_NEED_SCRIPT]])
    const early = await ready({ prompt: false })
    const blocked = await call(early.p, '/clips', { scenes: [0] })
    expect([blocked.statusCode, detailsOf(blocked)]).toEqual([400, [[['clips'], CLIPS_NEED_PROMPT]]])
    expect(early.p.clips.scenes.map((c) => [c.index, c.prompt, c.takes, c.pick, c.ready])).toEqual([0, 1, 2, 3, 4].map((i) => [i, null, [], null, false]))
    await cleanup()
    await setOpenAiKey({ db: handle.db, events, cipher, openai }, GOOD)
    cookie = `${SESSION_COOKIE}=${(await createSession(handle.db)).token}`

    const { p, front, label, portrait } = await ready()
    const c1 = p.clips.scenes[1]!
    expect(c1.images.map((m) => [m.assetId, m.label])).toEqual([
      [front.id, 'Sản phẩm — mặt trước'],
      [portrait, 'Lan — chân dung'],
      [label.id, 'Sản phẩm — cận nhãn'],
    ])
    expect(c1.prompt).toContain('«Lan» says in Vietnamese: "Chai ba mươi mi li lít" Only «Lan» speaks.')
    // Kịch bản chuẩn hoá: cảnh 1 mượn giây cho đủ tối thiểu → 0–4, 4–10, 10–17, 17–23, 23–30.
    expect(p.script!.scenes.map((s) => [s.startSec, s.endSec])).toEqual([
      [0, 4],
      [4, 10],
      [10, 17],
      [17, 23],
      [23, 30],
    ])
    expect(c1.prompt).toContain('One continuous shot, about 6 seconds.')
    expect(c1.promptManual).toBe(false)

    const out = await clips(p, [0, 1, 2, 3, 4])
    expect(out.revision).toBe(p.revision + 1)
    expect(out.clips.scenes.map((c) => c.takes.map((t) => [t.kind, t.sceneIndex, t.status]))).toEqual([0, 1, 2, 3, 4].map((i) => [['scene', i, 'queued']]))
    const ids = out.clips.scenes.map((c) => c.takes[0]!.id)
    const rows = await Promise.all(ids.map(jobRow))
    expect(rows.map((r) => [r.kind, r.scene_index, r.duration_sec])).toEqual([
      ['scene', 0, 4],
      ['scene', 1, 6],
      ['scene', 2, 7],
      ['scene', 3, 6],
      ['scene', 4, 7],
    ])
    expect(rows[1]!.reference_asset_ids).toEqual([front.id, portrait, label.id])
    expect(await handle.sql`select 1 from pgboss.job where name = 'studio.generate'`).toHaveLength(5)
    // Thư viện không có clip cảnh.
    expect(await library()).toEqual([])

    // Bấm lại khi các cảnh còn đang chờ → bỏ qua, không ghi.
    const again = await clips(out, [0, 1])
    expect(again.revision).toBe(out.revision)
    expect(await handle.sql`select 1 from video_jobs`).toHaveLength(5)
    // Revision cũ → 409; cảnh ngoài khoảng → 400 path scenes; body sai → 400.
    expect((await call(p, '/clips', { scenes: [0] })).statusCode).toBe(409)
    const outside = await call(out, '/clips', { scenes: [5] })
    expect([outside.statusCode, detailsOf(outside)[0]?.[0]]).toEqual([400, ['scenes']])
    expect((await call(out, '/clips', { scenes: [] })).statusCode).toBe(400)
    expect((await call(out, '/clips', { scenes: [1, 1] })).statusCode).toBe(400)
  })

  it('chưa đăng nhập Muse → 409, không ghi; clip cảnh không chiếm trần video thường', async () => {
    const { p } = await ready()
    sidecar.loggedIn = false
    const res = await call(p, '/clips', { scenes: [0] })
    expect([res.statusCode, errorOf(res).code]).toEqual([409, 'MUSE_NOT_LOGGED_IN'])
    expect(await handle.sql`select 1 from video_jobs`).toHaveLength(0)
    sidecar.loggedIn = true
    await clips(p, [0, 1, 2, 3, 4])
    const manual = await api('POST', '/api/v1/studio/jobs', { prompt: 'Slow push-in on a serum bottle on marble.', aspect: '9:16', durationSec: 10 })
    expect(manual.statusCode, manual.body).toBe(202)
  })

  it('clip xong → bản chọn suy ra khi đọc (worker không ghi dự án); prompt gửi Muse không có thời lượng cả video; lượt 4 đẩy lượt đã chọn ra → về bản tự chọn', async () => {
    const { p } = await ready()
    let cur = await clips(p, [1])
    await runGenerate()
    const sent = sidecar.requests.filter((r) => r.path === '/generate').map((r) => (r.body as { prompt: string }).prompt)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('One continuous shot, about 6 seconds.')
    expect(sent[0]).toContain('Format: vertical 9:16 video.')
    expect(sent[0]).not.toContain('seconds long')
    cur = await reload(cur)
    const first = cur.clips.scenes[1]!
    expect(first.takes.map((t) => t.status)).toEqual(['done'])
    expect(first.takes[0]!.videos[0]!.durationSec).toBeGreaterThan(0)
    expect([first.pick, first.ready, first.checked, first.stale]).toEqual([{ jobId: first.takes[0]!.id, video: 0 }, true, false, false])
    // Worker không tăng `revision` dự án → lượt AI dài của người dùng (đọc revision, gọi model, ghi) không bị 409.
    expect(cur.revision).toBe(p.revision + 1)
    const [stored] = await handle.sql<{ clips: { scenes: { pick: unknown }[] } }[]>`select clips from video_projects where id = ${p.id}`
    expect(stored!.clips.scenes[1]!.pick).toBeNull()

    // Lượt mới hơn xong → bản tự chọn vẫn là lượt `done` cũ nhất (không nhảy dưới tay người dùng).
    for (let i = 1; i < VIDEO_SCENE_TAKES; i++) {
      cur = await clips(cur, [1])
      await runGenerate()
      cur = await reload(cur)
    }
    expect(cur.clips.scenes[1]!.takes).toHaveLength(VIDEO_SCENE_TAKES)
    expect(cur.clips.scenes[1]!.pick?.jobId).toBe(first.takes[0]!.id)
    // Người dùng chọn + tick lượt đầu, rồi tạo lượt thứ 4 → lượt đầu bị đẩy ra → bỏ chọn + bỏ tick, về bản tự chọn.
    cur = await project(await call(cur, '/clips/1/pick', { jobId: first.takes[0]!.id, video: 0 }))
    cur = await project(await call(cur, '/clips/1/check', { checked: true }))
    expect(cur.clips.scenes[1]!.checked).toBe(true)
    cur = await clips(cur, [1])
    const scene = cur.clips.scenes[1]!
    expect(scene.takes.map((t) => t.status)).toEqual(['queued', 'done', 'done'])
    expect(scene.takes.some((t) => t.id === first.takes[0]!.id)).toBe(false)
    expect([scene.pick, scene.ready, scene.checked]).toEqual([{ jobId: scene.takes[2]!.id, video: 0 }, true, false])
    await runGenerate()
    cur = await reload(cur)
    expect(cur.clips.scenes[1]!.pick?.jobId).toBe(scene.takes[2]!.id)
  })
  it('sidecar bận (503 STUDIO_BUSY, chưa gọi Muse) → job về hàng chờ + ném GenerateRetry, không xoá file; hết lượt → STUDIO_UNAVAILABLE', async () => {
    const { p } = await ready()
    await clips(p, [0])
    const [row] = await handle.sql<{ data: { videoJobId: string } }[]>`select data from pgboss.job where name = 'studio.generate'`
    const id = row!.data.videoJobId
    const run = (retryCount: number) => handleGenerateJob({ db: handle.db, studio, media, log }, { data: { videoJobId: id }, retryCount, retryLimit: 2 })
    const deletes = () => sidecar.requests.filter((r) => r.method === 'DELETE' && r.path === `/files/${id}`).length
    sidecar.nextGenerate = 'busy'
    await expect(run(0)).rejects.toBeInstanceOf(GenerateRetry)
    expect(await jobRow(id)).toMatchObject({ status: 'queued', error_code: null })
    expect(deletes()).toBe(0)
    // Lượt sau sidecar rảnh → tạo bình thường.
    expect(await run(1)).toBe('done')
    expect((await jobRow(id)).status).toBe('done')
    // Hết lượt thử lại → chốt lỗi như cũ.
    await clips(await reload(p), [0])
    const [next] = await handle.sql<{ data: { videoJobId: string } }[]>`select data from pgboss.job where name = 'studio.generate' and data->>'videoJobId' <> ${id}`
    sidecar.nextGenerate = 'busy'
    expect(await handleGenerateJob({ db: handle.db, studio, media, log }, { data: next!.data, retryCount: 2, retryLimit: 2 })).toBe('failed')
    expect(await jobRow(next!.data.videoJobId)).toMatchObject({ status: 'failed', error_code: 'STUDIO_UNAVAILABLE' })
  })
})

/* ---------- Chọn / sửa prompt / tick ---------- */

describe('Story 10.6: chọn bản, sửa prompt cảnh, tick Đạt, clip theo prompt cũ', () => {
  it('chọn bản (đổi bản → bỏ tick), sai lượt / video / lượt chưa xong → 400; tick chỉ khi có clip; prompt tay → "theo prompt cũ"; bỏ sửa tay; Ghép lại bằng AI xoá sửa tay', async () => {
    const { p } = await ready()
    sidecar.videosPerJob = 2
    let cur = await clips(p, [0])
    await runGenerate()
    cur = await reload(cur)
    const take = cur.clips.scenes[0]!.takes[0]!
    // Tick: cảnh chưa có clip → 400 path checked.
    const noClip = await call(cur, '/clips/1/check', { checked: true })
    expect(detailsOf(noClip)).toEqual([[['checked'], 'Cảnh 2 chưa có clip đã chọn']])
    cur = await project(await call(cur, '/clips/0/check', { checked: true }))
    expect(cur.clips.scenes[0]!.checked).toBe(true)
    // Chọn lại đúng bản đang chọn → giữ tick; đổi sang bản 2 → bỏ tick.
    cur = await project(await call(cur, '/clips/0/pick', { jobId: take.id, video: 0 }))
    expect(cur.clips.scenes[0]!.checked).toBe(true)
    cur = await project(await call(cur, '/clips/0/pick', { jobId: take.id, video: 1 }))
    expect([cur.clips.scenes[0]!.pick, cur.clips.scenes[0]!.checked]).toEqual([{ jobId: take.id, video: 1 }, false])
    expect(detailsOf(await call(cur, '/clips/0/pick', { jobId: take.id, video: 5 }))).toEqual([[['video'], 'Video không còn']])
    expect(detailsOf(await call(cur, '/clips/1/pick', { jobId: take.id, video: 0 }))[0]![0]).toEqual(['jobId'])
    cur = await clips(cur, [0])
    const queued = cur.clips.scenes[0]!.takes[0]!
    expect(detailsOf(await call(cur, '/clips/0/pick', { jobId: queued.id, video: 0 }))).toEqual([[['jobId'], 'Lượt này chưa tạo xong']])
    expect((await api('POST', P(cur.id, '/clips/12/pick'), { revision: cur.revision, jobId: take.id, video: 0 })).statusCode).toBe(400)

    // Sửa prompt cảnh 0 → sửa tay, bản đã chọn thành "theo prompt cũ"; quá dài → 400; bỏ sửa tay → hết cũ.
    const assembled = cur.clips.scenes[0]!.prompt!
    cur = await project(await call(cur, '/clips/0/prompt', { prompt: '  Close-up of Lan, she says the line slowly.  ' }))
    expect([cur.clips.scenes[0]!.prompt, cur.clips.scenes[0]!.promptManual, cur.clips.scenes[0]!.stale]).toEqual(['Close-up of Lan, she says the line slowly.', true, true])
    expect((await call(cur, '/clips/0/prompt', { prompt: 'x'.repeat(5000) })).statusCode).toBe(400)
    cur = await project(await call(cur, '/clips/0/prompt', { prompt: null }))
    expect([cur.clips.scenes[0]!.prompt, cur.clips.scenes[0]!.promptManual, cur.clips.scenes[0]!.stale]).toEqual([assembled, false, false])

    // Sửa tay cảnh 1, Giữ nguyên prompt không xoá; Ghép lại bằng AI → xoá mọi bản sửa tay, prompt khác → clip cũ.
    cur = await project(await call(cur, '/clips/1/prompt', { prompt: 'Manual prompt for scene two.' }))
    aiJson({ ...partsFor(5), scenes: partsFor(5).scenes.map((s) => `${s} again`) })
    cur = await project(await call(cur, '/prompt'))
    expect(cur.clips.scenes.map((c) => c.promptManual)).toEqual([false, false, false, false, false])
    expect(cur.clips.scenes[0]!.prompt).toContain('Shot 1 again')
    expect(cur.clips.scenes[0]!.stale).toBe(true)
  })
})

/* ---------- Ghép ---------- */

describe('Story 10.6: ghép video', () => {
  it('thiếu clip → 400 theo cảnh; đủ → job `montage` + `studio.concat` → done kèm độ dài ffprobe, hiện ở Thư viện; cảnh chưa tick không chặn', async () => {
    const { p } = await ready()
    let cur = await clips(p, [0, 1, 2])
    await runGenerate()
    cur = await reload(cur)
    const missing = await call(cur, '/montage')
    expect([missing.statusCode, detailsOf(missing)]).toEqual([
      400,
      [
        [['clips', 'scenes', 3], 'Cảnh 4 chưa có clip đã chọn'],
        [['clips', 'scenes', 4], 'Cảnh 5 chưa có clip đã chọn'],
      ],
    ])
    cur = await clips(cur, [3, 4])
    await runGenerate()
    cur = await reload(cur)
    expect(cur.clips.scenes.every((c) => c.ready && !c.checked)).toBe(true)
    const before = cur.revision
    cur = await project(await call(cur, '/montage'))
    expect(cur.revision).toBe(before)
    expect(cur.clips.montages.map((m) => [m.kind, m.status, m.prompt, m.durationSec])).toEqual([['montage', 'queued', 'Ghép 5 cảnh — Serum cứu da khô', 30]])
    expect((await library()).map((j) => j.kind)).toEqual(['montage'])
    const [montageId] = await concatJobIds()
    expect(montageId).toBe(cur.clips.montages[0]!.id)
    expect(await runConcat(montageId!)).toBe('done')
    const body = sidecar.requests.find((r) => r.path === '/concat')!.body as { clips: { url: string }[]; width: number; height: number }
    expect(body.clips.map((c) => c.url)).toEqual(cur.clips.scenes.map((c) => c.takes[0]!.videos[0]!.url))
    expect([body.width, body.height]).toEqual([720, 1280])
    cur = await reload(cur)
    const done = cur.clips.montages[0]!
    expect([done.status, done.durationSec, done.videos.length, done.videos[0]!.durationSec]).toEqual(['done', 29.5, 1, 29.5])
    const [lib] = await library()
    expect([lib!.kind, lib!.status, lib!.durationSec, lib!.projectId]).toEqual(['montage', 'done', 29.5, cur.id])
    // Revision cũ → 409.
    expect((await call(p, '/montage')).statusCode).toBe(409)
  })

  it('clip nguồn không còn → CLIP_MISSING; sidecar từ chối → CONCAT_FAILED không thử lại; ffmpeg lỗi → thử lại 1 lần (giữ file) rồi CONCAT_FAILED', async () => {
    const { p } = await ready({ scenes: SCENES.slice(0, 2).map((s, i) => ({ ...s, startSec: i * 15, endSec: (i + 1) * 15 })) })
    let cur = await clips(p, [0, 1])
    await runGenerate()
    cur = await reload(cur)
    cur = await project(await call(cur, '/montage'))
    // Video của cảnh 2 bị xoá khỏi job nguồn.
    await handle.sql`update video_jobs set videos = '[]'::jsonb where id = ${cur.clips.scenes[1]!.takes[0]!.id}`
    const [missing] = await concatJobIds()
    expect(await runConcat(missing!)).toBe('failed')
    expect(await jobRow(missing!)).toMatchObject({ status: 'failed', error_code: 'CLIP_MISSING' })
    await handle.sql`delete from pgboss.job where name = 'studio.concat'`

    // Clip ở Cloudinary không còn (sidecar `CLIP_UNAVAILABLE`) → cũng `CLIP_MISSING`; sidecar từ chối dữ liệu (host không cho
    // phép…) → `CONCAT_FAILED`, không thử lại dù còn lượt.
    expect(detailsOf(await call(await reload(cur), '/montage'))).toEqual([[['clips', 'scenes', 1], 'Cảnh 2 chưa có clip đã chọn']])

    // Tạo lại cảnh 2: bản tự chọn bỏ lượt đã mất video → lượt mới, ghép lại được ngay.
    cur = await clips(await reload(cur), [1])
    await runGenerate()
    cur = await reload(cur)
    const retake = cur.clips.scenes[1]!
    expect([retake.ready, retake.takes.length, retake.pick?.jobId]).toEqual([true, 2, retake.takes[0]!.id])
    for (const [mode, code] of [
      ['clip_gone', 'CLIP_MISSING'],
      ['bad_url', 'CONCAT_FAILED'],
    ] as const) {
      cur = await project(await call(cur, '/montage'))
      const [id] = await concatJobIds()
      sidecar.nextConcat = mode
      expect(await runConcat(id!, { retryCount: 0, retryLimit: 1 })).toBe('failed')
      expect(await jobRow(id!)).toMatchObject({ status: 'failed', error_code: code })
      await handle.sql`delete from pgboss.job where name = 'studio.concat'`
    }

    // ffmpeg lỗi: lượt đầu trả về hàng chờ + ném (pg-boss thử lại sau `retryDelay`), giữ file ở sidecar cho lượt sau; lượt
    // cuối chốt lỗi và xoá file.
    cur = await project(await call(cur, '/montage'))
    const [again] = await concatJobIds()
    sidecar.nextConcat = 'failed'
    const deletes = () => sidecar.requests.filter((r) => r.method === 'DELETE' && r.path === `/files/${again}`).length
    await expect(runConcat(again!, { retryCount: 0, retryLimit: 1 })).rejects.toBeInstanceOf(ConcatRetry)
    expect((await jobRow(again!)).status).toBe('queued')
    expect(deletes()).toBe(0)
    sidecar.nextConcat = 'failed'
    expect(await runConcat(again!, { retryCount: 1, retryLimit: 1 })).toBe('failed')
    expect(await jobRow(again!)).toMatchObject({ status: 'failed', error_code: 'CONCAT_FAILED' })
    expect(deletes()).toBe(1)
    expect(videoUploads()).toBe(3) // 3 clip cảnh, không video ghép nào lên Cloudinary
    // Job ghép kẹt `running` (worker chết) → cron `studio.sweep` chốt lỗi như mọi job.
    await handle.sql`update video_jobs set status = 'running', error_code = null, started_at = now() - interval '30 minutes' where id = ${again!}`
    expect(await sweepStaleVideoJobs(handle.db)).toBe(1)
    expect(await jobRow(again!)).toMatchObject({ kind: 'montage', status: 'failed', error_code: 'VIDEO_FAILED' })
  })
})

const videoUploads = () => [...cloud.assets.values()].filter((a) => a.resourceType === 'video').length

/* ---------- Thời lượng, 12 cảnh, trần, dữ liệu hỏng ---------- */

describe('Story 10.6: > 30 giây, 12 cảnh, trần clip đang chạy, jsonb hỏng, bớt cảnh', () => {
  it('video 45 giây → Tạo nhanh 1 lần 400 path projectId; Tự viết prompt 45 giây → 400', async () => {
    let p = await project(await api('POST', '/api/v1/studio/projects', {}), 201)
    p = await patch(p, { brief: { ...BRIEF, durationSec: 45 } })
    const res = await api('POST', '/api/v1/studio/jobs', { projectId: p.id })
    expect([res.statusCode, detailsOf(res)]).toEqual([400, [[['projectId'], 'Video dài hơn 30 giây chỉ tạo được theo từng cảnh']]])
    const manual = await api('POST', '/api/v1/studio/jobs', { prompt: 'Slow push-in on a serum bottle on marble.', aspect: '9:16', durationSec: 60 })
    expect(manual.statusCode).toBe(400)
  })

  it('60 giây / 12 cảnh: đọc, lưu, tạo đủ 12 clip; vượt trần clip đang chạy → STUDIO_BUSY; 13 cảnh → 400', async () => {
    const twelve: VideoScene[] = Array.from({ length: 12 }, (_, i) => ({
      startSec: i * 5,
      endSec: (i + 1) * 5,
      shot: `Cảnh ${i + 1}`,
      line: 'Nhắn shop nha',
      speaker: 'c1',
      onScreen: ['c1'],
    }))
    const { p } = await ready({ brief: { durationSec: 60 }, scenes: twelve })
    expect([p.script!.scenes.length, p.storyboard.frames.length, p.clips.scenes.length]).toEqual([12, 12, 12])
    const out = await clips(
      p,
      twelve.map((_, i) => i),
    )
    expect(out.clips.scenes.every((c) => c.takes.length === 1)).toBe(true)
    expect(await handle.sql`select 1 from video_jobs where kind = 'scene' and status = 'queued'`).toHaveLength(VIDEO_SCENE_JOBS_ACTIVE_MAX)
    // Đủ 12 clip đang chạy: dự án khác tạo thêm → STUDIO_BUSY, không ghi.
    const other = await project(await api('POST', '/api/v1/studio/projects', {}), 201)
    const busy = await api('POST', P(out.id, '/clips'), { revision: out.revision, scenes: [0] })
    expect(busy.statusCode).toBe(200) // cảnh đang chạy → bỏ qua, không lỗi
    await handle.sql`update video_jobs set status = 'failed', error_code = 'VIDEO_FAILED' where scene_index = 0`
    await handle.sql`insert into video_jobs (kind, scene_index, prompt, aspect, duration_sec, project_id) values ('scene', 0, 'p', '9:16', 5, ${other.id})`
    const full = await api('POST', P(out.id, '/clips'), { revision: out.revision, scenes: [0] })
    expect([full.statusCode, errorOf(full).code]).toEqual([409, 'STUDIO_BUSY'])
    // 13 cảnh → 400.
    const thirteen = [...twelve.slice(0, 11), ...[0, 1].map((i) => ({ ...twelve[11]!, startSec: 55 + i * 2.5, endSec: 57.5 + i * 2.5 }))]
    const res = await api('PATCH', P(out.id), { revision: out.revision, script: { ...out.script!, scenes: thirteen } })
    expect(res.statusCode).toBe(400)
  })

  it('jsonb clips hỏng → đọc như rỗng (không 500); kịch bản bớt cảnh → cắt clip', async () => {
    const { p } = await ready()
    let cur = await clips(p, [0, 4])
    await handle.sql`update video_projects set clips = '"hỏng"'::jsonb where id = ${p.id}`
    cur = await reload(cur)
    expect(cur.clips.scenes.map((c) => c.takes.length)).toEqual([0, 0, 0, 0, 0])
    await handle.sql`update video_projects set clips = ${JSON.stringify({ scenes: [{ prompt: 1, jobIds: ['x', 7], pick: 'y', checked: 'z' }] })}::jsonb where id = ${p.id}`
    cur = await reload(cur)
    expect(cur.clips.scenes[0]).toMatchObject({ takes: [], pick: null, checked: false, promptManual: false })
    // Kịch bản bớt còn 4 cảnh → clip theo vị trí, cảnh 5 bị cắt.
    cur = await clips(cur, [0, 3])
    const scenes = cur.script!.scenes.slice(0, 4).map((s, i) => (i === 3 ? { ...s, endSec: 30 } : s))
    cur = await patch(cur, { script: { ...cur.script!, scenes } })
    expect(cur.clips.scenes.map((c) => c.takes.length)).toEqual([1, 0, 0, 1])
  })
})
