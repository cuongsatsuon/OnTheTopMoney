// Xưởng video (Story 10.1) phía web: khu riêng, không nối vào Soạn bài / chiến dịch. Nối màn `/xuong-video` vào API:
// trạng thái + đăng nhập Muse (`/studio/status`, `/studio/muse/*`), "AI viết prompt" (`POST /studio/prompt`, huỷ bằng
// `signal`), tạo / thư viện / xoá video (`/studio/jobs`). Thư viện hỏi lại mỗi `STUDIO_POLL_MS` khi còn video đang chờ /
// đang tạo. Phần thuần (nhãn, polling, URL tải, body) tách khỏi hook để test được (studio.test.ts).
import {
  StudioStatusResponse,
  VIDEO_ASPECT_LABEL,
  VIDEO_ASPECTS,
  VIDEO_DURATIONS,
  VIDEO_PROMPT_MAX,
  VIDEO_PROMPT_MIN,
  VIDEO_REFERENCE_MAX,
  VideoJobDto,
  VideoJobsResponse,
  VideoPromptResponse,
  type CreateVideoJobRequest,
  type VideoAspect,
  type VideoDuration,
  type VideoJobStatus,
  type VideoPromptRequest,
} from '@ottm/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from './api'

export const STUDIO_STATUS_KEY = ['studio', 'status'] as const
export const STUDIO_JOBS_KEY = ['studio', 'jobs'] as const
/** Còn video đang chờ / đang tạo → hỏi lại thư viện mỗi 5 giây. */
export const STUDIO_POLL_MS = 5_000

export const ASPECT_OPTIONS: { id: VideoAspect; label: string }[] = VIDEO_ASPECTS.map((id) => ({ id, label: VIDEO_ASPECT_LABEL[id] }))
export const DURATION_OPTIONS: { id: `${VideoDuration}`; label: string }[] = VIDEO_DURATIONS.map((d) => ({ id: `${d}`, label: `${d} giây` }))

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

/** Dòng phụ dưới video: khung · thời lượng · số ảnh tham khảo. */
export function jobMeta(job: Pick<VideoJobDto, 'aspect' | 'durationSec' | 'referenceCount'>): string {
  const parts = [job.aspect, `${job.durationSec} giây`]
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
  if (len < VIDEO_PROMPT_MIN) return `Prompt tối thiểu ${VIDEO_PROMPT_MIN} ký tự — viết tay hoặc bấm "AI viết prompt"`
  if (len > VIDEO_PROMPT_MAX) return `Prompt tối đa ${VIDEO_PROMPT_MAX} ký tự`
  return null
}

/** Còn thêm được ảnh tham khảo không. */
export const canAddReference = (count: number) => count < VIDEO_REFERENCE_MAX

export interface StudioForm {
  idea: string
  prompt: string
  aspect: VideoAspect
  durationSec: VideoDuration
  referenceAssetIds: string[]
}

export const EMPTY_STUDIO_FORM: StudioForm = { idea: '', prompt: '', aspect: '9:16', durationSec: 10, referenceAssetIds: [] }

/** Body `POST /studio/jobs` (ý tưởng trống thì bỏ khoá). */
export function createJobBody(form: StudioForm): CreateVideoJobRequest {
  const idea = form.idea.trim()
  return {
    ...(idea ? { idea } : {}),
    prompt: form.prompt.trim(),
    aspect: form.aspect,
    durationSec: form.durationSec,
    referenceAssetIds: form.referenceAssetIds,
  }
}

/** Body `POST /studio/prompt` — `pageIds` = trang trong Phạm vi (hồ sơ thương hiệu chung). */
export function promptBody(form: StudioForm, pageIds: readonly string[]): VideoPromptRequest {
  return {
    idea: form.idea.trim(),
    aspect: form.aspect,
    durationSec: form.durationSec,
    hasReference: form.referenceAssetIds.length > 0,
    ...(pageIds.length ? { pageIds: [...pageIds] } : {}),
  }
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

/** "AI viết prompt": JSON một lần, không cache; `signal` để nút "Dừng" huỷ request thật. */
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
