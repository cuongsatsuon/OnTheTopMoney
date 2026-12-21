// Adapter Xưởng video (Story 10.1): client HTTP của sidecar `video-studio/` (Python, bọc client Muse không chính thức).
// Sidecar chỉ ở mạng nội bộ (compose `backend`, không publish cổng); mọi lời gọi kèm `X-Studio-Token`. Gọi bằng `fetch`
// (test truyền sidecar giả — `fake.ts`). Không biết nghiệp vụ, không log, không ném lỗi thô: trả `{ok:false, kind}` đã
// phân loại. Không bao giờ đưa token, OTP, email hay thông báo lỗi gốc của sidecar vào kết quả. Khởi tạo không gọi mạng.
// Story 10.6: `concat` — sidecar tải các clip (URL Cloudinary https), chuẩn hoá + nối bằng ffmpeg, trả file `video-1.mp4`
// trong thư mục của job ghép (lấy về bằng `fetchFile` như video Muse) + độ dài thật (ffprobe).
// Lời gọi tạo / ghép chỉ có phản hồi khi sidecar xong (tới ~11–13 phút): `fetch` dựng sẵn của Node tự cắt ở 300 giây chờ
// header (`headersTimeout` của undici) — dưới hạn của ta → server báo hỏng trong khi sidecar vẫn tạo và giữ khoá. Vì vậy
// mặc định gọi bằng `fetch` của gói `undici` với Agent tắt hai hạn đó; hạn thật là `AbortSignal` của từng lời gọi.
import { Agent, fetch as undiciFetch } from 'undici'

export const STUDIO_ERROR_KINDS = [
  /** Chưa đặt `VIDEO_STUDIO_URL` / `VIDEO_STUDIO_TOKEN` — không gọi mạng. */
  'NOT_CONFIGURED',
  /** Không kết nối được, hết giờ chờ phản hồi HTTP, 5xx lạ, phản hồi hỏng. */
  'UNREACHABLE',
  /**
   * Sidecar 503 `STUDIO_BUSY`: đang chạy lượt tạo / ghép khác (vd lượt mồ côi sau khi worker khởi động lại) — từ chối ngay,
   * chưa gọi Muse (không tốn lượt) → bên gọi thử lại sau được.
   */
  'BUSY',
  /** Sidecar 403: token hai bên không khớp. */
  'TOKEN_REJECTED',
  /** Chưa đăng nhập Muse / phiên Muse hết (sidecar 401). */
  'NOT_LOGGED_IN',
  /** Muse không gửi được mã / mã sai (sidecar 400 `MUSE_LOGIN_FAILED`). */
  'LOGIN_FAILED',
  /** Chưa gửi mã / lượt chờ mã hết hạn (sidecar 409). */
  'LOGIN_EXPIRED',
  /** Muse chưa trả video kịp giờ (sidecar 504). */
  'TIMEOUT',
  /** Muse lỗi (sidecar 502). */
  'MUSE_ERROR',
  /** Sidecar từ chối dữ liệu (422) — lỗi lập trình / dữ liệu hỏng. */
  'INVALID_REQUEST',
  /** File không có (404). */
  'NOT_FOUND',
  /** File tải về lớn hơn giới hạn của bên gọi. */
  'TOO_LARGE',
  /** Story 10.6: ffmpeg ghép clip lỗi / quá giờ (sidecar 502 `CONCAT_FAILED`). */
  'CONCAT_FAILED',
  /** Story 10.6: clip nguồn không còn / tải không được (sidecar 400 `CLIP_UNAVAILABLE`: 403 / 404 / 410, redirect, quá cỡ). */
  'CLIP_UNAVAILABLE',
] as const
export type StudioErrorKind = (typeof STUDIO_ERROR_KINDS)[number]

export interface StudioFailure {
  ok: false
  kind: StudioErrorKind
  status?: number
}

export type StudioResult<T> = ({ ok: true } & T) | StudioFailure

export interface StudioAuthState {
  loggedIn: boolean
  /** Lượt đăng nhập đang chờ mã: email đã che + lúc hết hạn (ISO). */
  pendingLogin: { contactHint: string; expiresAt: string } | null
}

export interface StudioImage {
  data: Uint8Array
  mime: 'image/jpeg' | 'image/png' | 'image/webp'
}

export interface StudioGenerateRequest {
  /** Id job của server — thư mục video ở sidecar; gọi lại cùng id khi đã có file → sidecar trả file cũ. */
  jobRef: string
  prompt: string
  images: readonly StudioImage[]
  minVideos?: number
  /** Giây chờ Muse (60–900). HTTP chờ thêm `GENERATE_GRACE_MS`. */
  timeoutSec: number
  signal?: AbortSignal
}

export interface StudioFile {
  name: string
  bytes: number
}

export interface StudioGenerateResult {
  files: StudioFile[]
  /** Số video Muse báo có mà sidecar không tải về được. */
  downloadErrors: number
  /** Sidecar trả lại file của lần gọi trước (không tạo mới). */
  reused: boolean
}

export interface StudioConcatRequest {
  /** Id job `montage` — thư mục file ghép ở sidecar; gọi lại khi đã có file → sidecar trả file cũ. */
  jobRef: string
  /** URL https của từng clip theo thứ tự cảnh (2–12; host phải nằm trong `VIDEO_STUDIO_FETCH_HOSTS` của sidecar). */
  clips: readonly { url: string }[]
  width: number
  height: number
  signal?: AbortSignal
}

export interface StudioConcatResult {
  files: StudioFile[]
  /** Độ dài file ghép (giây, ffprobe). */
  durationSec: number
}

export interface VideoStudioClient {
  /** `false` khi thiếu URL / token: mọi thao tác trả `NOT_CONFIGURED`, không gọi mạng. */
  configured: boolean
  status(signal?: AbortSignal): Promise<StudioResult<StudioAuthState>>
  startLogin(input: { email: string; region?: string }): Promise<StudioResult<StudioAuthState>>
  confirmLogin(otp: string): Promise<StudioResult<StudioAuthState>>
  logout(): Promise<StudioResult<StudioAuthState>>
  generate(request: StudioGenerateRequest): Promise<StudioResult<StudioGenerateResult>>
  /** Tải một file video; lớn hơn `maxBytes` → `TOO_LARGE` (không đọc hết vào bộ nhớ). */
  fetchFile(jobRef: string, name: string, options: { maxBytes: number; signal?: AbortSignal }): Promise<StudioResult<{ data: Buffer }>>
  /** Xoá thư mục video của job ở sidecar (idempotent). */
  deleteFiles(jobRef: string): Promise<StudioResult<Record<never, never>>>
  /** Story 10.6: ghép các clip thành một video (ffmpeg ở sidecar). */
  concat(request: StudioConcatRequest): Promise<StudioResult<StudioConcatResult>>
}

export interface VideoStudioConfig {
  VIDEO_STUDIO_URL?: string | undefined
  VIDEO_STUDIO_TOKEN?: string | undefined
}

export interface VideoStudioOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  /**
   * Gửi OTP / xác nhận: sidecar mở phiên trình duyệt giả lập tới Muse (chậm hơn lời gọi thường). Xác nhận = tới 3 lời gọi
   * Muse nối tiếp (mỗi lời ≤ 30 giây ở client Muse) → hạn phải > 90 giây, kẻo server báo lỗi trong khi sidecar đăng nhập xong.
   */
  loginTimeoutMs?: number
  fileTimeoutMs?: number
  /** Thêm vào `timeoutSec` của lượt tạo: kết nối Hatch + tải video về sidecar. */
  generateGraceMs?: number
  /** Story 10.6: hạn lời gọi ghép clip. */
  concatTimeoutMs?: number
}

export const REQUEST_TIMEOUT_MS = 30_000
export const LOGIN_TIMEOUT_MS = 120_000
export const FILE_TIMEOUT_MS = 120_000
export const GENERATE_GRACE_MS = 150_000

/** Agent cho lời gọi sidecar: tắt `headersTimeout` / `bodyTimeout` (mặc định 300 giây) — hạn do `AbortSignal` từng lời gọi. */
const longWaitAgent = new Agent({ headersTimeout: 0, bodyTimeout: 0 })
const sidecarFetch = ((input: string, init?: RequestInit) =>
  undiciFetch(input, { ...(init as Parameters<typeof undiciFetch>[1]), dispatcher: longWaitAgent })) as unknown as typeof fetch
/** Story 10.6: hạn HTTP lời gọi ghép — sidecar tự chốt cả lượt (tải clip + ffprobe + ffmpeg) ở 720 giây, thêm 60 giây dư. */
export const CONCAT_TIMEOUT_MS = 780_000

const JOB_REF = /^[A-Za-z0-9_-]{1,64}$/
const FILE_NAME = /^video-[0-9]{1,2}\.(mp4|webm|mov|m4v)$/

const NOT_CONFIGURED: StudioFailure = { ok: false, kind: 'NOT_CONFIGURED' }
const notConfigured = async (): Promise<StudioFailure> => ({ ...NOT_CONFIGURED })

/** Sidecar `{code}` + HTTP status → loại lỗi. */
export function classifyStudioError(status: number, code: unknown): StudioErrorKind {
  if (status === 403) return 'TOKEN_REJECTED'
  if (status === 503 && code === 'STUDIO_BUSY') return 'BUSY'
  if (status === 401 || code === 'MUSE_NOT_LOGGED_IN') return 'NOT_LOGGED_IN'
  if (code === 'MUSE_LOGIN_FAILED') return 'LOGIN_FAILED'
  if (status === 409 || code === 'MUSE_LOGIN_EXPIRED') return 'LOGIN_EXPIRED'
  if (status === 504 || code === 'MUSE_TIMEOUT') return 'TIMEOUT'
  if (code === 'MUSE_ERROR') return 'MUSE_ERROR'
  if (code === 'CONCAT_FAILED') return 'CONCAT_FAILED'
  if (code === 'CLIP_UNAVAILABLE') return 'CLIP_UNAVAILABLE'
  if (status === 404) return 'NOT_FOUND'
  if (status === 400 || status === 422) return 'INVALID_REQUEST'
  return 'UNREACHABLE'
}

type Json = Record<string, unknown>

function authStateOf(json: Json): StudioAuthState | undefined {
  if (typeof json.loggedIn !== 'boolean') return undefined
  const p = json.pendingLogin
  if (p === null || p === undefined) return { loggedIn: json.loggedIn, pendingLogin: null }
  if (typeof p !== 'object') return undefined
  const { contactHint, expiresAt } = p as Json
  if (typeof contactHint !== 'string' || typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt))) return undefined
  return { loggedIn: json.loggedIn, pendingLogin: { contactHint, expiresAt: new Date(expiresAt).toISOString() } }
}

export function createVideoStudioClient(config: VideoStudioConfig, options: VideoStudioOptions = {}): VideoStudioClient {
  const base = config.VIDEO_STUDIO_URL?.replace(/\/+$/, '')
  const token = config.VIDEO_STUDIO_TOKEN
  if (!base || !token) {
    return {
      configured: false,
      status: notConfigured,
      startLogin: notConfigured,
      confirmLogin: notConfigured,
      logout: notConfigured,
      generate: notConfigured,
      fetchFile: notConfigured,
      deleteFiles: notConfigured,
      concat: notConfigured,
    }
  }
  const doFetch = options.fetch ?? sidecarFetch
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  const loginTimeoutMs = options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS
  const fileTimeoutMs = options.fileTimeoutMs ?? FILE_TIMEOUT_MS
  const graceMs = options.generateGraceMs ?? GENERATE_GRACE_MS
  const concatTimeoutMs = options.concatTimeoutMs ?? CONCAT_TIMEOUT_MS

  /** Gọi sidecar; lỗi mạng / hết giờ → UNREACHABLE (huỷ do bên gọi → ném lại AbortError của bên gọi). */
  async function call(method: string, path: string, init: { body?: unknown; timeout: number; signal?: AbortSignal | undefined }): Promise<{ ok: true; res: Response } | StudioFailure> {
    const timer = AbortSignal.timeout(init.timeout)
    const signal = init.signal ? AbortSignal.any([init.signal, timer]) : timer
    let res: Response
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: { Accept: 'application/json', 'X-Studio-Token': token!, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal,
      })
    } catch (err) {
      if (init.signal?.aborted) throw init.signal.reason ?? err
      return { ok: false, kind: 'UNREACHABLE' }
    }
    if (!res.ok) {
      let code: unknown
      try {
        code = ((await res.json()) as Json | null)?.code
      } catch {
        code = undefined
      }
      return { ok: false, kind: classifyStudioError(res.status, code), status: res.status }
    }
    return { ok: true, res }
  }

  async function json(method: string, path: string, init: { body?: unknown; timeout: number; signal?: AbortSignal | undefined }): Promise<{ ok: true; json: Json } | StudioFailure> {
    const result = await call(method, path, init)
    if (!result.ok) return result
    try {
      const body = (await result.res.json()) as unknown
      if (typeof body === 'object' && body !== null) return { ok: true, json: body as Json }
    } catch {
      /* rơi xuống dưới */
    }
    return { ok: false, kind: 'UNREACHABLE', status: result.res.status }
  }

  /** Danh sách file hợp lệ trong phản hồi sidecar (bỏ mục lạ). */
  function filesOf(value: unknown): StudioFile[] {
    const files: StudioFile[] = []
    for (const f of Array.isArray(value) ? (value as unknown[]) : []) {
      const item = (typeof f === 'object' && f !== null ? f : {}) as Json
      if (typeof item.name === 'string' && FILE_NAME.test(item.name) && typeof item.bytes === 'number' && Number.isInteger(item.bytes) && item.bytes >= 0) {
        files.push({ name: item.name, bytes: item.bytes })
      }
    }
    return files
  }

  async function authCall(method: string, path: string, body: unknown, timeout: number, signal?: AbortSignal): Promise<StudioResult<StudioAuthState>> {
    const result = await json(method, path, { body, timeout, signal })
    if (!result.ok) return result
    const state = authStateOf(result.json)
    return state ? { ok: true, ...state } : { ok: false, kind: 'UNREACHABLE', status: 200 }
  }

  return {
    configured: true,
    status: (signal) => authCall('GET', '/auth/status', undefined, timeoutMs, signal),
    startLogin: ({ email, region = 'VN' }) => authCall('POST', '/auth/start', { contactPoint: email, region }, loginTimeoutMs),
    confirmLogin: (otp) => authCall('POST', '/auth/confirm', { otp }, loginTimeoutMs),
    logout: () => authCall('POST', '/auth/logout', undefined, timeoutMs),

    async generate(request) {
      if (!JOB_REF.test(request.jobRef)) return { ok: false, kind: 'INVALID_REQUEST' }
      const body = {
        jobRef: request.jobRef,
        prompt: request.prompt,
        images: request.images.map((i) => ({ dataBase64: Buffer.from(i.data).toString('base64'), mime: i.mime })),
        minVideos: request.minVideos ?? 1,
        timeoutSec: request.timeoutSec,
      }
      const result = await json('POST', '/generate', { body, timeout: request.timeoutSec * 1000 + graceMs, signal: request.signal })
      if (!result.ok) return result
      const files = filesOf(result.json.files)
      const downloadErrors = typeof result.json.downloadErrors === 'number' ? result.json.downloadErrors : 0
      return { ok: true, files, downloadErrors, reused: result.json.reused === true }
    },

    async fetchFile(jobRef, name, { maxBytes, signal }) {
      if (!JOB_REF.test(jobRef) || !FILE_NAME.test(name)) return { ok: false, kind: 'INVALID_REQUEST' }
      const result = await call('GET', `/files/${jobRef}/${name}`, { timeout: fileTimeoutMs, signal })
      if (!result.ok) return result
      const declared = Number(result.res.headers.get('content-length') ?? '')
      if (Number.isFinite(declared) && declared > maxBytes) {
        await result.res.body?.cancel().catch(() => {})
        return { ok: false, kind: 'TOO_LARGE', status: result.res.status }
      }
      try {
        const data = Buffer.from(await result.res.arrayBuffer())
        if (data.length > maxBytes) return { ok: false, kind: 'TOO_LARGE', status: result.res.status }
        if (data.length === 0) return { ok: false, kind: 'NOT_FOUND', status: result.res.status }
        return { ok: true, data }
      } catch (err) {
        if (signal?.aborted) throw signal.reason ?? err
        return { ok: false, kind: 'UNREACHABLE', status: result.res.status }
      }
    },

    async concat(request) {
      if (!JOB_REF.test(request.jobRef)) return { ok: false, kind: 'INVALID_REQUEST' }
      const body = { jobRef: request.jobRef, clips: request.clips.map((c) => ({ url: c.url })), width: request.width, height: request.height }
      const result = await json('POST', '/concat', { body, timeout: concatTimeoutMs, signal: request.signal })
      if (!result.ok) return result
      const durationSec = result.json.durationSec
      const files = filesOf(result.json.files)
      if (!files.length || typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
        return { ok: false, kind: 'CONCAT_FAILED', status: 200 }
      }
      return { ok: true, files, durationSec }
    },

    async deleteFiles(jobRef) {
      if (!JOB_REF.test(jobRef)) return { ok: false, kind: 'INVALID_REQUEST' }
      const result = await call('DELETE', `/files/${jobRef}`, { timeout: timeoutMs })
      if (!result.ok) return result.kind === 'NOT_FOUND' ? { ok: true } : result
      await result.res.body?.cancel().catch(() => {})
      return { ok: true }
    },
  }
}
