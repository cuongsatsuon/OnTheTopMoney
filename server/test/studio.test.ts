// Ma trận Story 10.1 — Xưởng video. Qua app thật (buildApp) + Postgres nhúng + pg-boss + sidecar giả (cùng giao thức
// HTTP của `video-studio/`) + Cloudinary giả + OpenAI giả (không gọi mạng, không gọi Muse). Phủ: trạng thái (chưa cấu
// hình / sidecar không trả lời / đã đăng nhập), đăng nhập OTP qua proxy, "AI viết prompt" (feature `studio_prompt`, hồ sơ
// chung, làm sạch), tạo video (kiểm tra trước khi ghi, enqueue cùng transaction, trần video đang chạy), job
// `studio.generate` (thành công → Cloudinary video, các lỗi → mã, không retry, dọn file sidecar), thư viện, xoá, cron
// chốt kẹt, ảnh tham khảo giữ khỏi `content.media_gc`, 401.
import { randomBytes } from 'node:crypto'
import {
  ErrorResponse,
  MediaAssetDto,
  SaveBrandProfileRequest,
  StudioStatusResponse,
  VIDEO_ACTIVE_JOBS_MAX,
  VideoJobDto,
  VideoJobsResponse,
  VideoPromptResponse,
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
import { VIDEO_NO_TEXT, VIDEO_PRESERVE_PRODUCT, setOpenAiKey } from '../src/modules/ai/index.ts'
import { gcOrphanMedia } from '../src/modules/content/index.ts'
import { upsertProfile } from '../src/modules/profiles/index.ts'
import { createSession } from '../src/modules/settings/index.ts'
import {
  VIDEO_QUEUED_STALE_MS,
  VIDEO_RUNNING_STALE_MS,
  handleGenerateJob,
  studioReferenceImageIds,
  sweepStaleVideoJobs,
} from '../src/modules/studio/index.ts'
import { createDb, type DbHandle } from '../src/platform/db/index.ts'
import { createEventPublisher, type EventPublisher } from '../src/platform/events/index.ts'
import { createBoss, createJobSender, ensureQueues, type JobSender } from '../src/platform/jobs/index.ts'
import { createLogger } from '../src/platform/log/index.ts'

const ORIGIN = 'http://localhost:5173'
const GOOD = 'sk-proj-STUDIO-key-aaaa1111'
const CREDS = { cloudName: 'demo-cloud', apiKey: '123456789012345', apiSecret: 'S3cr3t-STUDIO' }
const PROMPT = 'Slow push-in on a glass serum bottle on white marble, soft morning light.'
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
  await handle.sql`delete from media_assets`
  await handle.sql`delete from ai_usage`
  await handle.sql`delete from ai_reservations`
  await handle.sql`delete from ai_budget_months`
  await handle.sql`delete from secrets where name = 'openai_api_key'`
  await handle.sql`delete from page_config_state`
  await handle.sql`delete from brand_profiles`
  await handle.sql`delete from pages`
  await handle.sql`delete from groups`
  await handle.sql`delete from sessions`
  await handle.sql`delete from pgboss.job where name = 'studio.generate'`
}

/** `null` = không truyền client (Xưởng video "chưa cấu hình"). */
function build(client: VideoStudioClient | null = studio) {
  return buildApp({
    sql: handle.sql,
    db: handle.db,
    logger: log,
    http: { allowedOrigins: [ORIGIN] },
    events,
    jobs,
    media,
    ai: { cipher, openai },
    ...(client ? { studio: client } : {}),
  })
}

beforeAll(async () => {
  handle = createDb(inject('databaseUrl'), { max: 6 })
  boss = createBoss(inject('databaseUrl'), 'ottm-test-studio', { background: false })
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
  studio = createVideoStudioClient({ VIDEO_STUDIO_URL: FAKE_STUDIO_URL, VIDEO_STUDIO_TOKEN: FAKE_STUDIO_TOKEN }, { fetch: sidecar.fetch })
  app = build()
  cookie = `${SESSION_COOKIE}=${(await createSession(handle.db)).token}`
  return async () => {
    await app.close()
  }
})

/* ---------- Helper ---------- */

function api(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, opts: { auth?: boolean; on?: FastifyInstance } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (opts.auth !== false) headers.cookie = cookie
  return (opts.on ?? app).inject({ method, url, headers, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) })
}
const errorOf = (res: { json(): unknown }) => ErrorResponse.parse(res.json()).error
async function upload(): Promise<MediaAssetDto> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/media-assets', headers: { cookie, origin: ORIGIN, 'content-type': 'image/png' }, payload: FAKE_PNG })
  expect(res.statusCode, res.body).toBe(201)
  return MediaAssetDto.parse(res.json())
}
async function create(body: Record<string, unknown> = {}) {
  return api('POST', '/api/v1/studio/jobs', { prompt: PROMPT, aspect: '9:16', durationSec: 10, ...body })
}
async function created(body: Record<string, unknown> = {}): Promise<VideoJobDto> {
  const res = await create(body)
  expect(res.statusCode, res.body).toBe(202)
  return VideoJobDto.parse(res.json())
}
const runJob = (id: string, signal?: AbortSignal) => handleGenerateJob({ db: handle.db, studio, media, log }, { data: { videoJobId: id }, signal })
async function row(id: string) {
  const [r] = await handle.sql<{ status: string; error_code: string | null; videos: { publicId: string; url: string }[] }[]>`
    select status, error_code, videos from video_jobs where id = ${id}`
  return r
}
async function library(): Promise<VideoJobDto[]> {
  const res = await api('GET', '/api/v1/studio/jobs')
  expect(res.statusCode, res.body).toBe(200)
  return VideoJobsResponse.parse(res.json()).jobs
}
const videoAssets = () => [...cloud.assets.values()].filter((a) => a.resourceType === 'video')

/* ---------- Trạng thái + đăng nhập ---------- */

describe('GET /studio/status', () => {
  it('chưa cấu hình (không truyền client) → configured=false; đăng nhập / tạo video → STUDIO_NOT_CONFIGURED 503', async () => {
    const bare = build(null)
    const res = await api('GET', '/api/v1/studio/status', undefined, { on: bare })
    expect(StudioStatusResponse.parse(res.json())).toEqual({ configured: false, reachable: false, loggedIn: false, pendingLogin: null })
    const login = await api('POST', '/api/v1/studio/muse/login', { email: 'a@b.vn' }, { on: bare })
    expect([login.statusCode, errorOf(login).code]).toEqual([503, 'STUDIO_NOT_CONFIGURED'])
    const job = await api('POST', '/api/v1/studio/jobs', { prompt: PROMPT, aspect: '9:16', durationSec: 10 }, { on: bare })
    expect([job.statusCode, errorOf(job).code]).toEqual([503, 'STUDIO_NOT_CONFIGURED'])
    await bare.close()
  })

  it('sidecar không trả lời / sai token → reachable=false (200, không ném)', async () => {
    sidecar.failNext('network')
    expect((await api('GET', '/api/v1/studio/status')).json()).toEqual({ configured: true, reachable: false, loggedIn: false, pendingLogin: null })
    const wrong = createVideoStudioClient({ VIDEO_STUDIO_URL: FAKE_STUDIO_URL, VIDEO_STUDIO_TOKEN: 'x'.repeat(40) }, { fetch: sidecar.fetch })
    const other = build(wrong)
    expect((await api('GET', '/api/v1/studio/status', undefined, { on: other })).json()).toMatchObject({ configured: true, reachable: false })
    await other.close()
  })

  it('401 khi chưa đăng nhập app', async () => {
    expect((await api('GET', '/api/v1/studio/status', undefined, { auth: false })).statusCode).toBe(401)
    expect((await api('GET', '/api/v1/studio/jobs', undefined, { auth: false })).statusCode).toBe(401)
  })
})

describe('Đăng nhập Muse (proxy sang sidecar)', () => {
  it('Gửi mã → mã sai (400) → Xác nhận → đã đăng nhập → Đăng xuất', async () => {
    const start = await api('POST', '/api/v1/studio/muse/login', { email: ' chu.shop@example.com ' })
    expect(start.statusCode, start.body).toBe(200)
    expect(StudioStatusResponse.parse(start.json())).toMatchObject({ loggedIn: false, pendingLogin: { contactHint: 'c***@example.com' } })
    expect(sidecar.requests.at(-1)?.body).toEqual({ contactPoint: 'chu.shop@example.com', region: 'VN' })

    const wrong = await api('POST', '/api/v1/studio/muse/confirm', { otp: '000000' })
    expect([wrong.statusCode, errorOf(wrong).code]).toEqual([400, 'MUSE_LOGIN_FAILED'])

    const ok = await api('POST', '/api/v1/studio/muse/confirm', { otp: '123456' })
    expect(ok.json()).toEqual({ configured: true, reachable: true, loggedIn: true, pendingLogin: null })
    expect((await api('GET', '/api/v1/studio/status')).json()).toMatchObject({ loggedIn: true })

    expect((await api('POST', '/api/v1/studio/muse/logout')).json()).toMatchObject({ loggedIn: false })
    expect(sidecar.loggedIn).toBe(false)
  })

  it('Xác nhận khi chưa gửi mã → MUSE_LOGIN_EXPIRED 409; body sai → 400 không gọi sidecar', async () => {
    const res = await api('POST', '/api/v1/studio/muse/confirm', { otp: '123456' })
    expect([res.statusCode, errorOf(res).code]).toEqual([409, 'MUSE_LOGIN_EXPIRED'])
    const before = sidecar.requests.length
    expect((await api('POST', '/api/v1/studio/muse/login', { email: 'khong-phai-email' })).statusCode).toBe(400)
    expect((await api('POST', '/api/v1/studio/muse/confirm', { otp: '12' })).statusCode).toBe(400)
    expect((await api('POST', '/api/v1/studio/muse/confirm', { otp: '123456', extra: 1 })).statusCode).toBe(400)
    expect(sidecar.requests.length).toBe(before)
  })

  it('sidecar không trả lời khi gửi mã → STUDIO_UNAVAILABLE 503', async () => {
    sidecar.failNext('network')
    const res = await api('POST', '/api/v1/studio/muse/login', { email: 'a@b.vn' })
    expect([res.statusCode, errorOf(res).code]).toEqual([503, 'STUDIO_UNAVAILABLE'])
  })
})

/* ---------- AI viết prompt ---------- */

describe('POST /studio/prompt', () => {
  it('200: prompt đã làm sạch (đuôi không chữ); 1 ai_usage `studio_prompt`; input có hồ sơ chung + «ý tưởng»', async () => {
    const [g] = await handle.sql<{ id: string }[]>`insert into groups (name, color) values ('Mỹ phẩm', 'group-1') returning id`
    await upsertProfile(handle.db, { ownerType: 'group', ownerId: g!.id }, SaveBrandProfileRequest.parse({ name: 'Lan Chi', industry: 'Mỹ phẩm thiên nhiên', colors: ['#80D9BB'] }))
    const [p] = await handle.sql<{ id: string }[]>`
      insert into pages (platform, platform_account_id, name, group_id) values ('facebook', ${randomBytes(6).toString('hex')}, 'Fanpage', ${g!.id}) returning id`
    openai.onResponse(() => ({ ok: true, id: 'r', text: 'Prompt: "Slow orbit around the serum bottle, golden light"', usage: { inputTokens: 500, cachedInputTokens: 0, outputTokens: 120 }, incomplete: null }))
    const res = await api('POST', '/api/v1/studio/prompt', { idea: 'Video serum buổi sáng', aspect: '1:1', durationSec: 5, hasReference: true, pageIds: [p!.id] })
    expect(res.statusCode, res.body).toBe(200)
    expect(VideoPromptResponse.parse(res.json()).prompt).toBe(`Slow orbit around the serum bottle, golden light. ${VIDEO_NO_TEXT}`)
    const req = openai.responseRequests.at(-1)!
    expect(JSON.stringify(req)).toContain('«Video serum buổi sáng»')
    expect(JSON.stringify(req)).toContain('Mỹ phẩm thiên nhiên')
    expect(JSON.stringify(req)).toContain(VIDEO_PRESERVE_PRODUCT)
    const usage = await handle.sql<{ feature: string }[]>`select feature from ai_usage`
    expect(usage.map((u) => u.feature)).toEqual(['studio_prompt'])
  })

  it('model trả rỗng → AI_PROVIDER_ERROR 502; thiếu ý tưởng → 400; thiếu khoá → mã khoá', async () => {
    openai.onResponse(() => ({ ok: true, id: 'r', text: '   ', usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 }, incomplete: null }))
    const empty = await api('POST', '/api/v1/studio/prompt', { idea: 'x', aspect: '9:16', durationSec: 10 })
    expect([empty.statusCode, errorOf(empty).code]).toEqual([502, 'AI_PROVIDER_ERROR'])
    expect((await api('POST', '/api/v1/studio/prompt', { idea: ' ', aspect: '9:16', durationSec: 10 })).statusCode).toBe(400)
    expect((await api('POST', '/api/v1/studio/prompt', { idea: 'x', aspect: '4:3', durationSec: 10 })).statusCode).toBe(400)
    expect((await api('POST', '/api/v1/studio/prompt', { idea: 'x', aspect: '9:16', durationSec: 7 })).statusCode).toBe(400)
    await handle.sql`delete from secrets where name = 'openai_api_key'`
    const noKey = await api('POST', '/api/v1/studio/prompt', { idea: 'x', aspect: '9:16', durationSec: 10 })
    expect(errorOf(noKey).code).toMatch(/^OPENAI_KEY_/)
  })
})

/* ---------- Tạo video + job ---------- */

describe('POST /studio/jobs + studio.generate', () => {
  it('chưa đăng nhập Muse → MUSE_NOT_LOGGED_IN 409, không ghi gì', async () => {
    const res = await create()
    expect([res.statusCode, errorOf(res).code]).toEqual([409, 'MUSE_NOT_LOGGED_IN'])
    expect(await library()).toEqual([])
  })

  it('ảnh tham khảo không còn → VALIDATION_FAILED path referenceAssetIds; trùng / quá 3 → 400', async () => {
    sidecar.loggedIn = true
    const res = await create({ referenceAssetIds: ['0190a0a0-0000-7000-8000-000000000000'] })
    expect([res.statusCode, errorOf(res).code]).toEqual([400, 'VALIDATION_FAILED'])
    expect((errorOf(res).details as { path: string[] }[])[0]!.path).toEqual(['referenceAssetIds'])
    const a = await upload()
    expect((await create({ referenceAssetIds: [a.id, a.id] })).statusCode).toBe(400)
    const ids = [await upload(), await upload(), await upload(), a].map((x) => x.id)
    expect((await create({ referenceAssetIds: ids })).statusCode).toBe(400)
    expect((await create({ prompt: 'ngắn' })).statusCode).toBe(400)
  })

  it('video 20 / 30 giây (Muse Video 2): lưu được qua ràng buộc DB, prompt gửi Muse nói đúng thời lượng', async () => {
    sidecar.loggedIn = true
    expect((await created({ durationSec: 20 })).durationSec).toBe(20)
    const job = await created({ aspect: '16:9', durationSec: 30 })
    expect(job.durationSec).toBe(30)
    expect(await runJob(job.id)).toBe('done')
    const generate = sidecar.requests.filter((r) => r.path === '/generate').at(-1)!.body as { prompt: string }
    expect(generate.prompt).toContain('Format: horizontal 16:9 video, about 30 seconds long.')
  })

  it('thành công: 202 queued + job pg-boss cùng transaction → job tạo video, lưu Cloudinary video, dọn file sidecar', async () => {
    sidecar.loggedIn = true
    sidecar.videosPerJob = 2
    const ref = await upload()
    const job = await created({ idea: 'Ý tưởng serum', referenceAssetIds: [ref.id] })
    expect(job).toMatchObject({ status: 'queued', idea: 'Ý tưởng serum', aspect: '9:16', durationSec: 10, referenceCount: 1, videos: [], errorCode: null })
    const [queued] = await handle.sql<{ data: { videoJobId: string }; retry_limit: number }[]>`
      select data, retry_limit from pgboss.job where name = 'studio.generate'`
    expect(queued).toEqual({ data: { videoJobId: job.id }, retry_limit: 0 })

    expect(await runJob(job.id)).toBe('done')
    const generate = sidecar.requests.find((r) => r.path === '/generate')!.body as { jobRef: string; prompt: string; images: { mime: string }[]; timeoutSec: number }
    expect(generate.jobRef).toBe(job.id)
    expect(generate.prompt).toBe(`${PROMPT}\n\nFormat: vertical 9:16 video, about 10 seconds long.\n\n${VIDEO_PRESERVE_PRODUCT}\n\n${VIDEO_NO_TEXT}`)
    expect(generate.images.map((i) => i.mime)).toEqual(['image/png'])
    expect(generate.timeoutSec).toBeLessThanOrEqual(600)
    expect(videoAssets()).toHaveLength(2)
    expect(videoAssets()[0]!.publicId).toMatch(/^ottm-test\/public\//)
    expect(sidecar.files.has(job.id)).toBe(false)

    const [done] = await library()
    expect(done).toMatchObject({ id: job.id, status: 'done', errorCode: null })
    expect(done!.videos).toHaveLength(2)
    expect(done!.videos[0]!.url).toMatch(/^https:\/\/res\.cloudinary\.com\/demo-cloud\/video\/upload\/v\d+\/ottm-test\/public\/.+\.mp4$/)
    expect(done!.finishedAt).not.toBeNull()
    // Chạy lại (giao trùng) → bỏ qua.
    expect(await runJob(job.id)).toBe('skipped')
  })

  it.each([
    ['timeout', 'MUSE_TIMEOUT'],
    ['muse_error', 'MUSE_ERROR'],
    ['not_logged_in', 'MUSE_NOT_LOGGED_IN'],
    ['no_files', 'VIDEO_FAILED'],
  ] as const)('sidecar %s → failed %s; không video Cloudinary', async (mode, code) => {
    sidecar.loggedIn = true
    const job = await created()
    sidecar.nextGenerate = mode
    expect(await runJob(job.id)).toBe('failed')
    expect(await row(job.id)).toMatchObject({ status: 'failed', error_code: code })
    expect(videoAssets()).toHaveLength(0)
  })

  it('upload Cloudinary lỗi giữa chừng → UPLOAD_FAILED, xoá video đã upload của lượt; sidecar không trả lời → STUDIO_UNAVAILABLE', async () => {
    sidecar.loggedIn = true
    sidecar.videosPerJob = 2
    const job = await created()
    const realPut = media.publicStore.putVideo
    let calls = 0
    media.publicStore.putVideo = async (req) => (++calls === 2 ? { ok: false, kind: 'TRANSIENT' } : realPut(req))
    expect(await runJob(job.id)).toBe('failed')
    expect(await row(job.id)).toMatchObject({ status: 'failed', error_code: 'UPLOAD_FAILED' })
    expect(videoAssets()).toHaveLength(0)
    media.publicStore.putVideo = realPut

    const second = await created()
    sidecar.failNext('network')
    expect(await runJob(second.id)).toBe('failed')
    expect(await row(second.id)).toMatchObject({ error_code: 'STUDIO_UNAVAILABLE' })
  })

  it('ảnh tham khảo bị xoá sau khi tạo → VIDEO_FAILED, không gọi sidecar tạo', async () => {
    sidecar.loggedIn = true
    const ref = await upload()
    const job = await created({ referenceAssetIds: [ref.id] })
    await handle.sql`delete from media_assets where id = ${ref.id}`
    expect(await runJob(job.id)).toBe('failed')
    expect(await row(job.id)).toMatchObject({ error_code: 'VIDEO_FAILED' })
    expect(sidecar.requests.some((r) => r.path === '/generate')).toBe(false)
  })

  it('job bị huỷ (hết hạn) → MUSE_TIMEOUT', async () => {
    sidecar.loggedIn = true
    const job = await created()
    sidecar.nextGenerate = 'hang'
    const controller = new AbortController()
    const pending = runJob(job.id, controller.signal)
    setTimeout(() => controller.abort(new DOMException('expired', 'AbortError')), 20)
    expect(await pending).toBe('failed')
    expect(await row(job.id)).toMatchObject({ error_code: 'MUSE_TIMEOUT' })
  })

  it(`trần ${VIDEO_ACTIVE_JOBS_MAX} video đang chờ / đang tạo → STUDIO_BUSY 409`, async () => {
    sidecar.loggedIn = true
    for (let i = 0; i < VIDEO_ACTIVE_JOBS_MAX; i++) await created()
    const res = await create()
    expect([res.statusCode, errorOf(res).code]).toEqual([409, 'STUDIO_BUSY'])
    // Job kẹt quá hạn không tính vào trần.
    await handle.sql`update video_jobs set created_at = now() - interval '3 hours'`
    expect((await create()).statusCode).toBe(202)
  })
})

/* ---------- Thư viện, xoá, cron ---------- */

describe('Thư viện / xoá / cron', () => {
  it('DELETE: xoá video Cloudinary + dòng; đang tạo → VIDEO_JOB_RUNNING; không có → 404', async () => {
    sidecar.loggedIn = true
    const job = await created()
    await runJob(job.id)
    expect(videoAssets()).toHaveLength(1)
    const res = await api('DELETE', `/api/v1/studio/jobs/${job.id}`)
    expect(res.statusCode, res.body).toBe(204)
    expect(videoAssets()).toHaveLength(0)
    expect(await library()).toEqual([])
    expect((await api('DELETE', `/api/v1/studio/jobs/${job.id}`)).statusCode).toBe(404)
    expect((await api('DELETE', '/api/v1/studio/jobs/khong-phai-uuid')).statusCode).toBe(400)

    const running = await created()
    await handle.sql`update video_jobs set status = 'running', started_at = now() where id = ${running.id}`
    const busy = await api('DELETE', `/api/v1/studio/jobs/${running.id}`)
    expect([busy.statusCode, errorOf(busy).code]).toEqual([409, 'VIDEO_JOB_RUNNING'])
  })

  it('Cloudinary lỗi khi xoá → UPLOAD_FAILED 502, giữ dòng', async () => {
    sidecar.loggedIn = true
    const job = await created()
    await runJob(job.id)
    cloud.failNext(500)
    cloud.failNext(500)
    cloud.failNext(500)
    const res = await api('DELETE', `/api/v1/studio/jobs/${job.id}`)
    expect([res.statusCode, errorOf(res).code]).toEqual([502, 'UPLOAD_FAILED'])
    expect(await library()).toHaveLength(1)
  })

  it('job kẹt: thư viện hiện failed VIDEO_FAILED; cron chốt hẳn; xoá được', async () => {
    sidecar.loggedIn = true
    const a = await created()
    const b = await created()
    await handle.sql`update video_jobs set status = 'running', started_at = now() - ${`${VIDEO_RUNNING_STALE_MS / 1000 + 60} seconds`}::interval where id = ${a.id}`
    await handle.sql`update video_jobs set created_at = now() - ${`${VIDEO_QUEUED_STALE_MS / 1000 + 60} seconds`}::interval where id = ${b.id}`
    const jobsNow = await library()
    expect(jobsNow.map((j) => [j.status, j.errorCode])).toEqual([
      ['failed', 'VIDEO_FAILED'],
      ['failed', 'VIDEO_FAILED'],
    ])
    expect(await sweepStaleVideoJobs(handle.db)).toBe(2)
    expect(await row(a.id)).toMatchObject({ status: 'failed', error_code: 'VIDEO_FAILED' })
    expect(await sweepStaleVideoJobs(handle.db)).toBe(0)
    expect((await api('DELETE', `/api/v1/studio/jobs/${a.id}`)).statusCode).toBe(204)
  })

  it('ảnh tham khảo của video đang chờ được giữ khỏi content.media_gc; xong rồi thì không giữ', async () => {
    sidecar.loggedIn = true
    const ref = await upload()
    const job = await created({ referenceAssetIds: [ref.id] })
    expect(await studioReferenceImageIds(handle.db)).toEqual([ref.id])
    await handle.sql`update media_assets set created_at = now() - interval '30 days'`
    const keep = await studioReferenceImageIds(handle.db)
    const res = await gcOrphanMedia({ db: handle.db, media, keep, log })
    expect(res.deleted).toBe(0)
    await runJob(job.id)
    expect(await studioReferenceImageIds(handle.db)).toEqual([])
  })
})
