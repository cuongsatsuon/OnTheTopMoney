// Xưởng video (Story 10.1 / 10.2 / 10.3) phía web: khu riêng, không nối vào Soạn bài / chiến dịch. Nối màn `/xuong-video`
// vào API: trạng thái + đăng nhập Muse (`/studio/status`, `/studio/muse/*`), danh sách / tạo / xoá dự án video
// (`/studio/projects`), tạo / thư viện / xoá video (`/studio/jobs`). Thư viện hỏi lại mỗi `STUDIO_POLL_MS` khi còn video
// đang chờ / đang tạo.
// Story 10.3: trình hướng dẫn 10.2 (nháp `sessionStorage`) thay bằng dự án lưu trên server — màn dự án ở
// `studio-project.ts`. Khoá nháp cũ `ottm.studio.draft` bị xoá khi tải màn. "Tự viết prompt" giữ biến thể job cũ.
// Phần thuần (nhãn, polling, URL tải, body, tên dự án của job) tách khỏi hook để test được (studio.test.ts).
// Story 10.4: ảnh tham khảo của dự án chỉ còn vai trò sản phẩm / phong cách (nhân vật lấy từ thư viện ở bước 3); video
// tạo từ dự án gửi ảnh `museImages` (khác `brief.references`) → "Tạo lại" bỏ brief / kịch bản khi ảnh không khớp.
// Story 10.6: video tới 60 giây — một lần (Tự viết prompt / Tạo lại / Tạo nhanh) chỉ tới `VIDEO_ONE_SHOT_MAX_SEC`; video
// ghép (`montage`) hiện trong thư viện với nhãn "Video ghép", không "Tạo lại" (ghép lại ở màn dự án).
import {
  StudioStatusResponse,
  VIDEO_ASPECT_LABEL,
  VIDEO_ASPECTS,
  VIDEO_DURATIONS,
  VIDEO_FORMAT_LABEL,
  VIDEO_FORMATS,
  VIDEO_ONE_SHOT_MAX_SEC,
  VIDEO_PROMPT_MAX,
  VIDEO_PROMPT_MIN,
  VIDEO_REFERENCE_MAX,
  VIDEO_REFERENCE_ROLE_LABEL,
  VIDEO_REFERENCE_ROLES,
  VIDEO_VOICE_LABEL,
  VIDEO_VOICES,
  VideoJobDto,
  VideoJobsResponse,
  VideoProjectDto,
  VideoProjectsResponse,
  type CreateVideoJobRequest,
  type CreateVideoProjectRequest,
  type VideoAspect,
  type VideoDuration,
  type VideoJobStatus,
  type VideoProjectStep,
  type VideoProjectSummary,
  type VideoVoice,
} from '@ottm/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from './api'

export const STUDIO_STATUS_KEY = ['studio', 'status'] as const
export const STUDIO_JOBS_KEY = ['studio', 'jobs'] as const
export const STUDIO_PROJECTS_KEY = ['studio', 'projects'] as const
/** Khoá cache một dự án. */
export const studioProjectKey = (id: string) => ['studio', 'project', id] as const
/** Còn video đang chờ / đang tạo → hỏi lại thư viện mỗi 5 giây. */
export const STUDIO_POLL_MS = 5_000

export const ASPECT_OPTIONS: { id: VideoAspect; label: string }[] = VIDEO_ASPECTS.map((id) => ({ id, label: VIDEO_ASPECT_LABEL[id] }))
export const DURATION_OPTIONS: { id: `${VideoDuration}`; label: string }[] = VIDEO_DURATIONS.map((d) => ({ id: `${d}`, label: `${d} giây` }))
/** Story 10.6: thời lượng tạo được trong một lần (thẻ Tự viết prompt). */
export const ONE_SHOT_DURATION_OPTIONS = DURATION_OPTIONS.filter((o) => Number(o.id) <= VIDEO_ONE_SHOT_MAX_SEC)
/** Story 10.6: thời lượng này còn "Tạo nhanh 1 lần" được không. */
export const oneShotAllowed = (durationSec: number) => durationSec <= VIDEO_ONE_SHOT_MAX_SEC
export const FORMAT_OPTIONS = VIDEO_FORMATS.map((f) => ({ value: f, label: VIDEO_FORMAT_LABEL[f] }))
export const VOICE_OPTIONS: { id: VideoVoice; label: string }[] = VIDEO_VOICES.map((id) => ({ id, label: VIDEO_VOICE_LABEL[id] }))
export const ROLE_OPTIONS = VIDEO_REFERENCE_ROLES.map((r) => ({ value: r, label: VIDEO_REFERENCE_ROLE_LABEL[r] }))
/** Story 10.4: vai trò ảnh "khác" của brief dự án — nhân vật dùng thư viện ở bước 3. */
export const PROJECT_ROLE_OPTIONS = ROLE_OPTIONS.filter((o) => o.value !== 'character')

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

/** Nhãn "bước xa nhất đã tới" của một dự án trong danh sách. */
export const PROJECT_STEP_LABEL: Record<VideoProjectStep, string> = {
  brief: 'Brief',
  story: 'Cốt truyện',
  script: 'Kịch bản',
  characters: 'Nhân vật',
  storyboard: 'Storyboard',
  video: 'Video',
  finish: 'Hoàn thiện',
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

/** Giây dễ đọc: `29,5 giây`, `30 giây`. */
export const secondsText = (n: number) => `${String(Math.round(n * 10) / 10).replace('.', ',')} giây`

/** Dòng phụ dưới video: (kiểu video ·) khung · thời lượng · số ảnh tham khảo. */
export function jobMeta(job: Pick<VideoJobDto, 'aspect' | 'durationSec' | 'referenceCount'> & { brief?: Pick<NonNullable<VideoJobDto['brief']>, 'format'> | null }): string {
  const parts = [job.aspect, secondsText(job.durationSec)]
  if (job.brief) parts.unshift(VIDEO_FORMAT_LABEL[job.brief.format])
  if (job.referenceCount) parts.push(`${job.referenceCount} ảnh tham khảo`)
  return parts.join(' · ')
}

/** Thời điểm ngắn gọn (`21/12/26 10:30`). */
export const shortTime = (iso: string) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })

/** Kích thước file dễ đọc (`3,2 MB`). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}

/** Lỗi sớm của ô prompt trước khi bấm tạo video (server vẫn kiểm). `null` = gửi được. */
export function promptIssue(prompt: string): string | null {
  const len = prompt.trim().length
  if (len < VIDEO_PROMPT_MIN) return `Prompt tối thiểu ${VIDEO_PROMPT_MIN} ký tự`
  if (len > VIDEO_PROMPT_MAX) return `Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`
  return null
}

/** Còn thêm được ảnh tham khảo không. */
export const canAddReference = (count: number) => count < VIDEO_REFERENCE_MAX

/* ---------- Nháp 10.2 cũ ---------- */

/** Khoá nháp `sessionStorage` của trình hướng dẫn 10.2 — Story 10.3 bỏ, xoá khi tải màn. */
export const STUDIO_LEGACY_DRAFT_KEY = 'ottm.studio.draft'

/** Xoá nháp 10.2 còn sót trong tab; lỗi bộ nhớ (chế độ riêng tư) bỏ qua. */
export function clearLegacyDraft(storage: Pick<Storage, 'removeItem'> | undefined): void {
  try {
    storage?.removeItem(STUDIO_LEGACY_DRAFT_KEY)
  } catch {
    // Không xoá được thì thôi — nháp cũ không còn ai đọc.
  }
}

/* ---------- Tự viết prompt (biến thể job cũ) ---------- */

/** Ảnh tham khảo kèm prompt tự viết: id + url để hiện ảnh. */
export interface ManualRef {
  assetId: string
  url: string
}

/** Thẻ "Tự viết prompt": prompt tiếng Anh + khung + thời lượng + ảnh, không brief / kịch bản. */
export interface ManualDraft {
  prompt: string
  aspect: VideoAspect
  durationSec: VideoDuration
  refs: ManualRef[]
}

export const EMPTY_MANUAL: ManualDraft = { prompt: '', aspect: '9:16', durationSec: 15, refs: [] }

/** Thêm ảnh vào thẻ Tự viết prompt (không trùng, trần `VIDEO_REFERENCE_MAX`). */
export function addManualRef(refs: readonly ManualRef[], asset: { id: string; url: string }): ManualRef[] {
  if (!canAddReference(refs.length) || refs.some((r) => r.assetId === asset.id)) return [...refs]
  return [...refs, { assetId: asset.id, url: asset.url }]
}

/** Body `POST /studio/jobs` của thẻ Tự viết prompt (như 10.1). */
export function manualJobBody(draft: ManualDraft): CreateVideoJobRequest {
  return { prompt: draft.prompt.trim(), aspect: draft.aspect, durationSec: draft.durationSec, referenceAssetIds: draft.refs.map((r) => r.assetId) }
}

/* ---------- Thư viện ---------- */

/**
 * "Tạo lại": gửi lại đúng prompt + ảnh + brief + kịch bản của video cũ (biến thể cũ, không gắn dự án). Story 10.4: video
 * từ dự án gửi ảnh Muse (bộ sản phẩm + chân dung) khác `brief.references` — server đòi ảnh khớp brief, nên khi không khớp
 * thì bỏ brief / kịch bản (giữ prompt + ảnh).
 */
export function recreateJobBody(job: VideoJobDto): CreateVideoJobRequest {
  const ids = job.references.map((r) => r.assetId)
  const durationSec = VIDEO_DURATIONS.find((d) => d === job.durationSec) ?? 15
  const briefRefs = job.brief?.references.map((r) => r.assetId) ?? []
  const brief = job.brief && briefRefs.length === ids.length && briefRefs.every((id, i) => id === ids[i]) ? job.brief : null
  return {
    ...(job.idea ? { idea: job.idea } : {}),
    prompt: job.prompt,
    aspect: job.aspect,
    durationSec,
    referenceAssetIds: ids,
    ...(brief ? { brief } : {}),
    ...(brief && job.script ? { script: job.script } : {}),
  }
}

/** Story 10.6: chỉ video tạo một lần (≤ 30 giây) mới "Tạo lại" được; video ghép ghép lại ở màn dự án. */
export const canRecreateJob = (job: Pick<VideoJobDto, 'kind' | 'durationSec'>) => job.kind === 'full' && oneShotAllowed(job.durationSec)

/** Video cũ (không thuộc dự án) có cả brief lẫn kịch bản → "Dùng lại kịch bản" tạo dự án từ nó. */
export const canReuseScript = (job: Pick<VideoJobDto, 'brief' | 'script' | 'projectId'>) => job.projectId === null && job.brief !== null && job.script !== null

/** Tên dự án của một video trong thư viện; dự án ngoài danh sách đã tải → "Dự án video". */
export function jobProjectName(job: Pick<VideoJobDto, 'projectId'>, projects: readonly Pick<VideoProjectSummary, 'id' | 'title'>[] | undefined): string | null {
  if (!job.projectId) return null
  return projects?.find((p) => p.id === job.projectId)?.title ?? 'Dự án video'
}

/** Đường dẫn màn dự án. */
export const projectPath = (id: string) => `/xuong-video/du-an/${id}`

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

/** Danh sách dự án video (mới sửa gần nhất trước). */
export function useVideoProjects() {
  return useQuery({
    queryKey: STUDIO_PROJECTS_KEY,
    queryFn: ({ signal }) => apiFetch('/studio/projects', { schema: VideoProjectsResponse, signal }),
  })
}

/** "Dự án mới" (`{brief?}`) hoặc "Dùng lại kịch bản" (`{fromJobId}`) → 201 dự án. */
export function useCreateVideoProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateVideoProjectRequest) => apiFetch('/studio/projects', { method: 'POST', body, schema: VideoProjectDto }),
    onSuccess: (project) => {
      qc.setQueryData(studioProjectKey(project.id), project)
      void qc.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY })
    },
  })
}

export function useDeleteVideoProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/studio/projects/${id}`, { method: 'DELETE' }),
    onSuccess: (_void, id) => {
      qc.setQueryData<VideoProjectsResponse>(STUDIO_PROJECTS_KEY, (old) => (old ? { projects: old.projects.filter((p) => p.id !== id) } : old))
      qc.removeQueries({ queryKey: studioProjectKey(id) })
      // Video của dự án vẫn còn, chỉ mất liên kết dự án.
      void qc.invalidateQueries({ queryKey: STUDIO_JOBS_KEY })
    },
  })
}
