// Xưởng video (Story 10.1 / 10.2) phía web: khu riêng, không nối vào Soạn bài / chiến dịch. Nối màn `/xuong-video` vào
// API: trạng thái + đăng nhập Muse (`/studio/status`, `/studio/muse/*`), "AI viết kịch bản" (`POST /studio/script`) và
// "Ghép prompt" (`POST /studio/prompt`) — huỷ bằng `signal`, tạo / thư viện / xoá video (`/studio/jobs`). Thư viện hỏi lại
// mỗi `STUDIO_POLL_MS` khi còn video đang chờ / đang tạo.
// Story 10.2: trình hướng dẫn 3 bước (Brief → Kịch bản → Prompt & tạo) giữ nháp `StudioDraft` trong `sessionStorage` (mất
// khi đóng tab). Phần thuần (nhãn, polling, URL tải, body, sửa kịch bản, nháp, dựng nháp từ job) tách khỏi hook để test
// được (studio.test.ts).
import {
  StudioStatusResponse,
  VIDEO_ASPECT_LABEL,
  VIDEO_ASPECTS,
  VIDEO_DURATIONS,
  VIDEO_FORMAT_LABEL,
  VIDEO_FORMATS,
  VIDEO_PROMPT_MAX,
  VIDEO_PROMPT_MIN,
  VIDEO_REFERENCE_MAX,
  VIDEO_REFERENCE_ROLE_LABEL,
  VIDEO_REFERENCE_ROLES,
  VIDEO_SCENES_MAX,
  VIDEO_VOICE_LABEL,
  VIDEO_VOICES,
  VideoAspect,
  VideoDuration,
  VideoFormat,
  VideoJobDto,
  VideoJobsResponse,
  VideoPromptResponse,
  VideoReferenceRole,
  VideoScript,
  VideoScriptResponse,
  VideoVoice,
  normalizeScript,
  scriptSyllables,
  speechBudget,
  type CreateVideoJobRequest,
  type VideoBriefInput,
  type VideoJobStatus,
  type VideoPromptRequest,
  type VideoScene,
  type VideoScriptRequest,
  VIDEO_SCENE_MIN_SEC,
} from '@ottm/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from './api'

export const STUDIO_STATUS_KEY = ['studio', 'status'] as const
export const STUDIO_JOBS_KEY = ['studio', 'jobs'] as const
/** Còn video đang chờ / đang tạo → hỏi lại thư viện mỗi 5 giây. */
export const STUDIO_POLL_MS = 5_000

export const ASPECT_OPTIONS: { id: VideoAspect; label: string }[] = VIDEO_ASPECTS.map((id) => ({ id, label: VIDEO_ASPECT_LABEL[id] }))
export const DURATION_OPTIONS: { id: `${VideoDuration}`; label: string }[] = VIDEO_DURATIONS.map((d) => ({ id: `${d}`, label: `${d} giây` }))
export const FORMAT_OPTIONS = VIDEO_FORMATS.map((f) => ({ value: f, label: VIDEO_FORMAT_LABEL[f] }))
export const VOICE_OPTIONS: { id: VideoVoice; label: string }[] = VIDEO_VOICES.map((id) => ({ id, label: VIDEO_VOICE_LABEL[id] }))
export const ROLE_OPTIONS = VIDEO_REFERENCE_ROLES.map((r) => ({ value: r, label: VIDEO_REFERENCE_ROLE_LABEL[r] }))

export const JOB_STATUS_LABEL: Record<VideoJobStatus, string> = {
  queued: 'Đang chờ',
  running: 'Đang tạo',
  done: 'Xong',
  failed: 'Lỗi',
}
export const JOB_STATUS_TONE: Record<VideoJobStatus, 'neutral' | 'info' | 'success' | 'danger'> = {
  queued: 'neutral',
  running: 'info',
  done: 'success',
  failed: 'danger',
}

/** Video còn đang chờ / đang tạo (thư viện cần hỏi lại). */
export const isActiveJob = (job: Pick<VideoJobDto, 'status'>) => job.status === 'queued' || job.status === 'running'

/** `refetchInterval` của thư viện: có video đang chạy → `STUDIO_POLL_MS`, không thì tắt. */
export function jobsPollInterval(jobs: readonly Pick<VideoJobDto, 'status'>[] | undefined): number | false {
  return jobs?.some(isActiveJob) ? STUDIO_POLL_MS : false
}

/**
 * Link tải về: chèn `fl_attachment` sau `/video/upload/` của URL Cloudinary (trình duyệt tải file thay vì mở tab phát).
 * URL không phải dạng đó → giữ nguyên (thuộc tính `download` vẫn gợi ý tải).
 */
export function videoDownloadUrl(url: string): string {
  return url.replace(/\/video\/upload\/(?!fl_attachment)/, '/video/upload/fl_attachment/')
}

/** Tên file gợi ý khi tải: `xuong-video-<ngày>-<n>.<đuôi>`. */
export function videoFileName(job: Pick<VideoJobDto, 'createdAt'>, index: number, format: string): string {
  return `xuong-video-${job.createdAt.slice(0, 10)}-${index + 1}.${format || 'mp4'}`
}

/** Dòng phụ dưới video: (kiểu video ·) khung · thời lượng · số ảnh tham khảo. */
export function jobMeta(job: Pick<VideoJobDto, 'aspect' | 'durationSec' | 'referenceCount'> & { brief?: Pick<NonNullable<VideoJobDto['brief']>, 'format'> | null }): string {
  const parts = [job.aspect, `${job.durationSec} giây`]
  if (job.brief) parts.unshift(VIDEO_FORMAT_LABEL[job.brief.format])
  if (job.referenceCount) parts.push(`${job.referenceCount} ảnh tham khảo`)
  return parts.join(' · ')
}

/** Kích thước file dễ đọc (`3,2 MB`). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}

/** Lỗi sớm của ô prompt trước khi bấm "Tạo video" (server vẫn kiểm). `null` = gửi được. */
export function promptIssue(prompt: string): string | null {
  const len = prompt.trim().length
  if (len < VIDEO_PROMPT_MIN) return `Prompt tối thiểu ${VIDEO_PROMPT_MIN} ký tự — tự viết hoặc bấm "Ghép lại từ kịch bản"`
  if (len > VIDEO_PROMPT_MAX) return `Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`
  return null
}

/** Còn thêm được ảnh tham khảo không. */
export const canAddReference = (count: number) => count < VIDEO_REFERENCE_MAX

/* ---------- Trình hướng dẫn 3 bước (Story 10.2) ---------- */

export const WIZARD_STEPS = [
  { id: 1, label: 'Brief' },
  { id: 2, label: 'Kịch bản' },
  { id: 3, label: 'Prompt & tạo' },
] as const
export type WizardStep = (typeof WIZARD_STEPS)[number]['id']

/** Ảnh tham khảo trong nháp: id + url (để hiện ảnh) + vai trò. */
export interface DraftRef {
  assetId: string
  url: string
  role: VideoReferenceRole
}

/** Nháp của trình hướng dẫn (lưu `sessionStorage`). `manual` = "Tự viết prompt": không gửi brief / kịch bản. */
export interface StudioDraft {
  step: WizardStep
  manual: boolean
  productName: string
  idea: string
  format: VideoFormat
  benefits: string
  offer: string
  character: string
  voice: VideoVoice
  music: boolean
  aspect: VideoAspect
  durationSec: VideoDuration
  refs: DraftRef[]
  script: VideoScript | null
  prompt: string
  /** Dấu vân tay brief + kịch bản lúc ghép prompt (`promptFingerprint`); lệch = prompt cũ, phải ghép lại. */
  promptSource: string
}

export const EMPTY_DRAFT: StudioDraft = {
  step: 1,
  manual: false,
  productName: '',
  idea: '',
  format: 'ugc_review',
  benefits: '',
  offer: '',
  character: '',
  voice: 'voiceover',
  music: true,
  aspect: '9:16',
  durationSec: 15,
  refs: [],
  script: null,
  prompt: '',
  promptSource: '',
}

export const STUDIO_DRAFT_KEY = 'ottm.studio.draft'

/** Shape kịch bản trong nháp — đang sửa dở có thể chưa hợp lệ (ô trống, mốc lệch) nên chỉ kiểm kiểu từng trường. */
function isDraftScript(value: unknown): value is VideoScript {
  const isScene = (s: unknown) => {
    const x = s as Partial<Record<keyof VideoScene, unknown>> | null
    return typeof x?.startSec === 'number' && typeof x.endSec === 'number' && typeof x.shot === 'string' && typeof x.line === 'string'
  }
  const v = value as Partial<Record<keyof VideoScript, unknown>> | null
  return typeof v?.title === 'string' && Array.isArray(v.hookOptions) && v.hookOptions.every(isScene) && Array.isArray(v.scenes) && v.scenes.every(isScene)
}

/** Kiểm shape nháp đọc lại (dùng schema của `@ottm/shared` cho từng trường); sai → `null`. */
function parseDraft(value: unknown): StudioDraft | null {
  if (!value || typeof value !== 'object') return null
  const d = value as Record<string, unknown>
  const texts = ['productName', 'idea', 'benefits', 'offer', 'character', 'prompt'] as const
  if (texts.some((k) => typeof d[k] !== 'string') || typeof d.manual !== 'boolean' || typeof d.music !== 'boolean') return null
  if (d.step !== 1 && d.step !== 2 && d.step !== 3) return null
  const format = VideoFormat.safeParse(d.format)
  const voice = VideoVoice.safeParse(d.voice)
  const aspect = VideoAspect.safeParse(d.aspect)
  const duration = VideoDuration.safeParse(d.durationSec)
  if (!format.success || !voice.success || !aspect.success || !duration.success || !(d.script === null || isDraftScript(d.script))) return null
  if (!Array.isArray(d.refs) || d.refs.length > VIDEO_REFERENCE_MAX) return null
  const refs: DraftRef[] = []
  for (const r of d.refs as unknown[]) {
    const ref = r as Partial<Record<keyof DraftRef, unknown>> | null
    const role = VideoReferenceRole.safeParse(ref?.role)
    if (typeof ref?.assetId !== 'string' || typeof ref.url !== 'string' || !role.success) return null
    refs.push({ assetId: ref.assetId, url: ref.url, role: role.data })
  }
  return {
    // Bước 2 cần kịch bản — nháp lệch thì về bước 1.
    step: d.step === 2 && d.script === null ? 1 : d.step,
    manual: d.manual,
    productName: d.productName as string,
    idea: d.idea as string,
    format: format.data,
    benefits: d.benefits as string,
    offer: d.offer as string,
    character: d.character as string,
    voice: voice.data,
    music: d.music,
    aspect: aspect.data,
    durationSec: duration.data,
    refs,
    script: d.script,
    prompt: d.prompt as string,
    promptSource: typeof d.promptSource === 'string' ? d.promptSource : '',
  }
}

/** Nháp từ `sessionStorage`: thiếu / JSON hỏng / sai shape → `null` (không ném). */
export function loadDraft(storage: Pick<Storage, 'getItem'>): StudioDraft | null {
  try {
    const raw = storage.getItem(STUDIO_DRAFT_KEY)
    return raw ? parseDraft(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

/** Lưu nháp; lỗi bộ nhớ (đầy / chế độ riêng tư) bỏ qua. */
export function saveDraft(storage: Pick<Storage, 'setItem'>, draft: StudioDraft): void {
  try {
    storage.setItem(STUDIO_DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // Không lưu được nháp thì thôi — mất khi tải lại trang là chấp nhận được.
  }
}

/** Thêm ảnh tải lên: ảnh đầu mặc định `product`, các ảnh sau cũng `product` (gợi ý: nhiều góc của cùng sản phẩm). */
export function addRef(refs: readonly DraftRef[], asset: { id: string; url: string }): DraftRef[] {
  if (!canAddReference(refs.length) || refs.some((r) => r.assetId === asset.id)) return [...refs]
  return [...refs, { assetId: asset.id, url: asset.url, role: 'product' }]
}

/** Đổi vai trò một ảnh; chỉ một ảnh `character` — ảnh nhân vật cũ về `product`. */
export function setRefRole(refs: readonly DraftRef[], index: number, role: VideoReferenceRole): DraftRef[] {
  return refs.map((r, i) => (i === index ? { ...r, role } : role === 'character' && r.role === 'character' ? { ...r, role: 'product' } : r))
}

/** Lỗi bước 1 (trước "AI viết kịch bản"); `null` = đủ. */
export function briefIssue(draft: Pick<StudioDraft, 'productName' | 'idea'>): string | null {
  if (!draft.productName.trim()) return 'Nhập tên sản phẩm'
  if (!draft.idea.trim()) return 'Nhập thông điệp / ý tưởng'
  return null
}

/** Brief gửi server từ nháp — `pageIds` = trang trong Phạm vi (hồ sơ thương hiệu chung). */
export function briefOf(draft: StudioDraft, pageIds: readonly string[]): VideoBriefInput {
  return {
    productName: draft.productName.trim(),
    idea: draft.idea.trim(),
    format: draft.format,
    benefits: draft.benefits.trim(),
    offer: draft.offer.trim(),
    character: draft.character.trim(),
    voice: draft.voice,
    music: draft.music,
    aspect: draft.aspect,
    durationSec: draft.durationSec,
    references: draft.refs.map((r) => ({ assetId: r.assetId, role: r.role })),
    ...(pageIds.length ? { pageIds: [...pageIds] } : {}),
  }
}

/** Body `POST /studio/script`. */
export const scriptBody = (draft: StudioDraft, pageIds: readonly string[]): VideoScriptRequest => ({ brief: briefOf(draft, pageIds) })

/** Body `POST /studio/prompt` (cần kịch bản). */
export function promptBody(draft: StudioDraft & { script: VideoScript }, pageIds: readonly string[]): VideoPromptRequest {
  return { brief: briefOf(draft, pageIds), script: draft.script }
}

/** Dấu vân tay mọi thứ quyết định prompt ghép (brief trừ Phạm vi + kịch bản). */
export function promptFingerprint(draft: StudioDraft): string {
  return JSON.stringify({ brief: briefOf(draft, []), script: draft.script })
}

/** Prompt ghép từ kịch bản nhưng brief / kịch bản / ảnh đã đổi sau đó → prompt cũ (tự viết thì không xét). */
export function promptStale(draft: StudioDraft): boolean {
  return !draft.manual && draft.script !== null && draft.prompt.trim() !== '' && draft.promptSource !== promptFingerprint(draft)
}

/** Body `POST /studio/jobs`: tự viết prompt → như 10.1 (không brief / kịch bản); có brief → ảnh theo đúng thứ tự brief. */
export function createJobBody(draft: StudioDraft, pageIds: readonly string[]): CreateVideoJobRequest {
  const idea = draft.idea.trim()
  const base = {
    ...(idea ? { idea } : {}),
    prompt: draft.prompt.trim(),
    aspect: draft.aspect,
    durationSec: draft.durationSec,
    referenceAssetIds: draft.refs.map((r) => r.assetId),
  }
  if (draft.manual || briefIssue(draft)) return base
  return { ...base, brief: briefOf(draft, pageIds), ...(draft.script ? { script: draft.script } : {}) }
}

/** "Tạo lại": gửi lại đúng prompt + ảnh + brief + kịch bản của video cũ. */
export function recreateJobBody(job: VideoJobDto): CreateVideoJobRequest {
  return {
    ...(job.idea ? { idea: job.idea } : {}),
    prompt: job.prompt,
    aspect: job.aspect,
    durationSec: job.durationSec,
    referenceAssetIds: job.references.map((r) => r.assetId),
    ...(job.brief ? { brief: job.brief } : {}),
    ...(job.brief && job.script ? { script: job.script } : {}),
  }
}

/** Video có thể "Dùng lại kịch bản" (có cả brief lẫn kịch bản). */
export const canReuseScript = (job: Pick<VideoJobDto, 'brief' | 'script'>) => job.brief !== null && job.script !== null

/**
 * "Dùng lại kịch bản": nạp brief + kịch bản của video cũ vào trình hướng dẫn ở bước 2. Ảnh tham khảo đã bị xoá bỏ khỏi
 * brief (`dropped` = số ảnh bỏ, màn báo một dòng). Video không có kịch bản → `null`.
 */
export function draftFromJob(job: VideoJobDto): { draft: StudioDraft; dropped: number } | null {
  const { brief, script } = job
  if (!brief || !script) return null
  const urls = new Map(job.references.map((r) => [r.assetId, r.url]))
  const refs: DraftRef[] = []
  for (const r of brief.references) {
    const url = urls.get(r.assetId)
    if (url) refs.push({ assetId: r.assetId, url, role: r.role })
  }
  return {
    draft: {
      step: 2,
      manual: false,
      productName: brief.productName,
      idea: brief.idea,
      format: brief.format,
      benefits: brief.benefits,
      offer: brief.offer,
      character: brief.character,
      voice: brief.voice,
      music: brief.music,
      aspect: brief.aspect,
      durationSec: brief.durationSec,
      refs,
      script,
      prompt: '',
      promptSource: '',
    },
    dropped: brief.references.length - refs.length,
  }
}

/* ---------- Sửa kịch bản (bước 2) ---------- */

const sameScene = (a: Pick<VideoScene, 'shot' | 'line'>, b: Pick<VideoScene, 'shot' | 'line'>) => a.shot === b.shot && a.line === b.line

/** Phương án mở đầu đang chọn (trùng `scenes[0]`); sửa tay cảnh đầu → -1. */
export function selectedHook(script: VideoScript): number {
  const head = script.scenes[0]
  return head ? script.hookOptions.findIndex((h) => sameScene(h, head)) : -1
}

/** Chọn phương án mở đầu: thay mô tả + lời của `scenes[0]`, giữ mốc giây. */
export function hookPick(script: VideoScript, index: number): VideoScript {
  const hook = script.hookOptions[index]
  const head = script.scenes[0]
  if (!hook || !head) return script
  return { ...script, scenes: [{ ...head, shot: hook.shot, line: hook.line }, ...script.scenes.slice(1)] }
}

/** Sửa một ô của cảnh `index`. */
export function updateScene(script: VideoScript, index: number, patch: Partial<VideoScene>): VideoScript {
  return { ...script, scenes: script.scenes.map((s, i) => (i === index ? { ...s, ...patch } : s)) }
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Thêm cảnh trống sau cảnh `index` bằng cách chia đôi thời gian của cảnh đó (tối đa `VIDEO_SCENES_MAX`). */
export function addSceneAfter(script: VideoScript, index: number): VideoScript {
  const s = script.scenes[index]
  if (!s || script.scenes.length >= VIDEO_SCENES_MAX) return script
  const mid = round1((s.startSec + s.endSec) / 2)
  const scenes = [...script.scenes.slice(0, index), { ...s, endSec: mid }, { startSec: mid, endSec: s.endSec, shot: '', line: '' }, ...script.scenes.slice(index + 1)]
  return { ...script, scenes }
}

/** Xoá cảnh `index` (còn ít nhất 1) rồi chia lại thời gian để vẫn phủ hết thời lượng. */
export function removeScene(script: VideoScript, index: number, durationSec: number): VideoScript {
  if (script.scenes.length <= 1) return script
  return normalizeScript({ ...script, scenes: script.scenes.filter((_, i) => i !== index) }, durationSec)
}

/** Bộ đếm lời: "Lời: X / Y âm tiết", vượt thì cảnh báo (không chặn). */
export function speechCount(script: Pick<VideoScript, 'scenes'>, durationSec: number): { used: number; budget: number; over: boolean } {
  const used = scriptSyllables(script)
  const budget = speechBudget(durationSec)
  return { used, budget, over: used > budget }
}

/** Lỗi bước 2 trước "Tiếp: ghép prompt" / "Tạo video"; `null` = hợp lệ. Mốc giây phải liền 0 → thời lượng. */
export function scriptIssue(script: VideoScript | null, durationSec: number): string | null {
  if (!script) return 'Chưa có kịch bản'
  const parsed = VideoScript.safeParse(script)
  if (!parsed.success) return parsed.error.issues[0]?.message ?? 'Kịch bản chưa hợp lệ'
  const scenes = parsed.data.scenes
  const contiguous = scenes.every((s, i) => (i === 0 ? s.startSec === 0 : s.startSec === scenes[i - 1]!.endSec))
  if (!contiguous || scenes.at(-1)!.endSec !== durationSec) return `Mốc giây phải nối liền từ 0 tới ${durationSec} — bấm "Chia lại thời gian"`
  // Server gộp cảnh < VIDEO_SCENE_MIN_SEC vào cảnh kề (normalizeScript) — báo trước thay vì để kịch bản đổi ngầm.
  const short = scenes.findIndex((s) => Math.round((s.endSec - s.startSec) * 10) / 10 < VIDEO_SCENE_MIN_SEC)
  if (short >= 0) return `Cảnh ${short + 1} ngắn hơn ${VIDEO_SCENE_MIN_SEC} giây — kéo dài cảnh hoặc bấm "Chia lại thời gian"`
  return null
}

/** Trạng thái thẻ "Tài khoản Muse" từ phản hồi status. */
export type MuseCardState = 'loading' | 'not_configured' | 'unreachable' | 'logged_in' | 'awaiting_otp' | 'logged_out'

export function museCardState(status: StudioStatusResponse | undefined, isError: boolean): MuseCardState {
  if (!status) return isError ? 'unreachable' : 'loading'
  if (!status.configured) return 'not_configured'
  if (!status.reachable) return 'unreachable'
  if (status.loggedIn) return 'logged_in'
  return status.pendingLogin ? 'awaiting_otp' : 'logged_out'
}

/* ---------- Hook ---------- */

export function useStudioStatus() {
  return useQuery({
    queryKey: STUDIO_STATUS_KEY,
    queryFn: ({ signal }) => apiFetch('/studio/status', { schema: StudioStatusResponse, signal }),
    staleTime: 30_000,
  })
}

function useStatusMutation<V>(path: string, body: (v: V) => unknown) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: V) => apiFetch(path, { method: 'POST', body: body(v), schema: StudioStatusResponse }),
    onSuccess: (status) => qc.setQueryData(STUDIO_STATUS_KEY, status),
    // Lỗi không có nghĩa trạng thái đứng yên: sai mã 5 lần → sidecar huỷ lượt chờ mã; server hết giờ chờ trong khi sidecar
    // đăng nhập xong → hỏi lại để thẻ Muse không kẹt ở ô nhập mã cũ.
    onError: () => void qc.invalidateQueries({ queryKey: STUDIO_STATUS_KEY }),
  })
}

export const useMuseLogin = () => useStatusMutation<string>('/studio/muse/login', (email) => ({ email }))
export const useMuseConfirm = () => useStatusMutation<string>('/studio/muse/confirm', (otp) => ({ otp }))
export const useMuseLogout = () => useStatusMutation<void>('/studio/muse/logout', () => ({}))

/** "AI viết kịch bản": JSON một lần, không cache; `signal` để nút "Dừng" huỷ request thật. */
export function useVideoScript() {
  return useMutation({
    mutationFn: ({ body, signal }: { body: VideoScriptRequest; signal?: AbortSignal }) =>
      apiFetch('/studio/script', { method: 'POST', body, schema: VideoScriptResponse, ...(signal ? { signal } : {}) }),
  })
}

/** "Ghép prompt" từ kịch bản: như trên. */
export function useVideoPrompt() {
  return useMutation({
    mutationFn: ({ body, signal }: { body: VideoPromptRequest; signal?: AbortSignal }) =>
      apiFetch('/studio/prompt', { method: 'POST', body, schema: VideoPromptResponse, ...(signal ? { signal } : {}) }),
  })
}

export function useVideoJobs() {
  return useQuery({
    queryKey: STUDIO_JOBS_KEY,
    queryFn: ({ signal }) => apiFetch('/studio/jobs', { schema: VideoJobsResponse, signal }),
    refetchInterval: (query) => jobsPollInterval(query.state.data?.jobs),
  })
}

export function useCreateVideoJob() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateVideoJobRequest) => apiFetch('/studio/jobs', { method: 'POST', body, schema: VideoJobDto }),
    onSuccess: (job) => {
      qc.setQueryData<VideoJobsResponse>(STUDIO_JOBS_KEY, (old) => ({ jobs: [job, ...(old?.jobs ?? []).filter((j) => j.id !== job.id)] }))
      void qc.invalidateQueries({ queryKey: STUDIO_JOBS_KEY })
    },
    // Chưa đăng nhập Muse / sidecar mất → trạng thái thẻ Muse có thể đã đổi.
    onError: () => void qc.invalidateQueries({ queryKey: STUDIO_STATUS_KEY }),
  })
}

export function useDeleteVideoJob() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/studio/jobs/${id}`, { method: 'DELETE' }),
    onSuccess: (_void, id) => {
      qc.setQueryData<VideoJobsResponse>(STUDIO_JOBS_KEY, (old) => (old ? { jobs: old.jobs.filter((j) => j.id !== id) } : old))
    },
  })
}
