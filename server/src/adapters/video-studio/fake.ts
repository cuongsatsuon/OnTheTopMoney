// Sidecar Xưởng video giả cho test (Story 10.1): một `fetch` trong bộ nhớ nói đúng HTTP API của `video-studio/`
// (token, đăng nhập OTP, tạo video, tải / xoá file). Adapter thật (`createVideoStudioClient`) chạy nguyên vẹn trên nó.
// - `loggedIn` / `validOtp` / `nextGenerate` (`ok` | `timeout` | `not_logged_in` | `muse_error` | `no_files` | `hang` | `busy`)
//   điều khiển kết quả; `requests` ghi lại mọi lời gọi (body đã parse, không có token).
// - `failNext('network' | <status>)`: lời gọi kế tiếp lỗi mạng hoặc trả status đó.
// - Story 10.6: `POST /concat` — `nextConcat` (`ok` | `failed` | `bad_url`) điều khiển kết quả; thành công → `video-1.mp4` trong
//   thư mục của job ghép + `durationSec` = `concatDurationSec`. Đã có file → trả lại file cũ.
export interface FakeStudioRequest {
  method: string
  path: string
  body: unknown
}

export type FakeGenerateMode = 'ok' | 'timeout' | 'not_logged_in' | 'muse_error' | 'no_files' | 'hang' | 'busy'
export type FakeConcatMode = 'ok' | 'failed' | 'bad_url' | 'clip_gone'

export interface FakeVideoStudio {
  fetch: typeof fetch
  readonly requests: FakeStudioRequest[]
  /** Video đang giữ theo `jobRef` (tên file → bytes). */
  readonly files: Map<string, Map<string, Buffer>>
  loggedIn: boolean
  validOtp: string
  pending: { contactHint: string; expiresAt: string } | null
  nextGenerate: FakeGenerateMode
  /** Số video mỗi lượt tạo thành công. */
  videosPerJob: number
  nextConcat: FakeConcatMode
  /** Độ dài video ghép trả về. */
  concatDurationSec: number
  failNext(failure: 'network' | number): void
}

export const FAKE_STUDIO_URL = 'http://video-studio.test:8000'
export const FAKE_STUDIO_TOKEN = 'studio-token-0123456789abcdef0123456789'
/** Đầu file MP4 (hộp `ftyp`) — Cloudinary giả nhận dạng là video. */
export const FAKE_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(40)])

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const err = (status: number, code: string) => json(status, { code, message: 'lỗi giả' })

export function createFakeVideoStudio(options: { token?: string; url?: string } = {}): FakeVideoStudio {
  const token = options.token ?? FAKE_STUDIO_TOKEN
  const prefix = (options.url ?? FAKE_STUDIO_URL).replace(/\/+$/, '')
  const failures: ('network' | number)[] = []
  const state: FakeVideoStudio = {
    fetch: undefined as unknown as typeof fetch,
    requests: [],
    files: new Map(),
    loggedIn: false,
    validOtp: '123456',
    pending: null,
    nextGenerate: 'ok',
    videosPerJob: 1,
    nextConcat: 'ok',
    concatDurationSec: 29.5,
    failNext(failure) {
      failures.push(failure)
    },
  }
  const auth = () => ({ loggedIn: state.loggedIn, pendingLogin: state.pending })

  state.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!href.startsWith(`${prefix}/`)) return new Response('not found', { status: 404 })
    const path = href.slice(prefix.length)
    const method = (init?.method ?? 'GET').toUpperCase()
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    state.requests.push({ method, path, body })
    const failure = failures.shift()
    if (failure === 'network') throw new TypeError('fetch failed')
    if (typeof failure === 'number') return err(failure, 'FAKE')
    if (new Headers(init?.headers).get('x-studio-token') !== token) return err(403, 'STUDIO_TOKEN_INVALID')

    if (method === 'GET' && path === '/auth/status') return json(200, auth())
    if (method === 'POST' && path === '/auth/start') {
      const email = String((body as { contactPoint?: unknown } | undefined)?.contactPoint ?? '')
      if (!email.includes('@')) return err(422, 'VALIDATION_FAILED')
      state.pending = { contactHint: `${email[0]}***@${email.split('@')[1]}`, expiresAt: new Date(Date.now() + 600_000).toISOString() }
      return json(200, auth())
    }
    if (method === 'POST' && path === '/auth/confirm') {
      if (!state.pending) return err(409, 'MUSE_LOGIN_EXPIRED')
      if ((body as { otp?: unknown } | undefined)?.otp !== state.validOtp) return err(400, 'MUSE_LOGIN_FAILED')
      state.pending = null
      state.loggedIn = true
      return json(200, auth())
    }
    if (method === 'POST' && path === '/auth/logout') {
      state.pending = null
      state.loggedIn = false
      return json(200, auth())
    }
    if (method === 'POST' && path === '/generate') {
      const { jobRef } = body as { jobRef: string }
      const existing = state.files.get(jobRef)
      if (existing?.size) {
        return json(200, { sessionId: null, files: [...existing].map(([name, data]) => ({ name, bytes: data.length })), downloadErrors: 0, reused: true })
      }
      if (!state.loggedIn) return err(401, 'MUSE_NOT_LOGGED_IN')
      const mode = state.nextGenerate
      state.nextGenerate = 'ok'
      if (mode === 'hang') {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          if (!signal) return
          if (signal.aborted) reject(signal.reason)
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      }
      if (mode === 'busy') return err(503, 'STUDIO_BUSY')
      if (mode === 'timeout') return err(504, 'MUSE_TIMEOUT')
      if (mode === 'muse_error') return err(502, 'MUSE_ERROR')
      if (mode === 'not_logged_in') {
        state.loggedIn = false
        return err(401, 'MUSE_NOT_LOGGED_IN')
      }
      if (mode === 'no_files') return json(200, { sessionId: 's', files: [], downloadErrors: 1, reused: false })
      const files = new Map<string, Buffer>()
      for (let i = 1; i <= state.videosPerJob; i++) files.set(`video-${i}.mp4`, Buffer.concat([FAKE_MP4, Buffer.from([i])]))
      state.files.set(jobRef, files)
      return json(200, { sessionId: 's', files: [...files].map(([name, data]) => ({ name, bytes: data.length })), downloadErrors: 0, reused: false })
    }
    if (method === 'POST' && path === '/concat') {
      const { jobRef, clips } = body as { jobRef: string; clips: { url: string }[] }
      const existing = state.files.get(jobRef)
      if (existing?.size) {
        return json(200, { files: [...existing].map(([name, data]) => ({ name, bytes: data.length })), durationSec: state.concatDurationSec })
      }
      const mode = state.nextConcat
      state.nextConcat = 'ok'
      if (mode === 'failed') return err(502, 'CONCAT_FAILED')
      if (mode === 'clip_gone') return err(400, 'CLIP_UNAVAILABLE')
      if (mode === 'bad_url' || !Array.isArray(clips) || clips.length < 2 || clips.some((c) => !c.url.startsWith('https://'))) return err(400, 'INVALID_REQUEST')
      const data = Buffer.concat([FAKE_MP4, Buffer.from(`concat:${clips.length}`)])
      state.files.set(jobRef, new Map([['video-1.mp4', data]]))
      return json(200, { files: [{ name: 'video-1.mp4', bytes: data.length }], durationSec: state.concatDurationSec })
    }
    const file = /^\/files\/([^/]+)\/([^/]+)$/.exec(path)
    if (method === 'GET' && file) {
      const data = state.files.get(file[1]!)?.get(file[2]!)
      return data ? new Response(new Uint8Array(data), { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(data.length) } }) : err(404, 'NOT_FOUND')
    }
    const dir = /^\/files\/([^/]+)$/.exec(path)
    if (method === 'DELETE' && dir) {
      state.files.delete(dir[1]!)
      return new Response(null, { status: 204 })
    }
    return err(404, 'NOT_FOUND')
  }) as typeof fetch

  return state
}
