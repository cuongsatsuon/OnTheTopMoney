// Thẻ một video của Xưởng video (Story 10.1 / 10.2 / 10.3): trạng thái, phát thử, tải về, tên dự án + "Mở dự án", "Tạo
// lại", "Dùng lại kịch bản" (video 10.2 cũ), xoá. Dùng ở Thư viện `/xuong-video` và danh sách video của màn dự án.
// Story 10.6: video ghép có nhãn "Video ghép" và không "Tạo lại" (ghép lại ở màn dự án).
import { Download, FilePenLine, FolderOpen, RefreshCw, Trash2 } from 'lucide-react'
import type { VideoJobDto } from '@ottm/shared'
import { errorMessageOf } from '../lib/error-messages'
import {
  JOB_STATUS_LABEL,
  JOB_STATUS_TONE,
  canRecreateJob,
  canReuseScript,
  formatBytes,
  isActiveJob,
  jobMeta,
  shortTime,
  videoDownloadUrl,
  videoFileName,
} from '../lib/studio'
import { Button, Chip } from './ui'

/** Một thẻ video (thư viện chung và danh sách video của màn dự án). */
export function JobCard({
  job,
  projectName,
  canRecreate,
  reusing = false,
  error,
  onRecreate,
  onReuse,
  onOpenProject,
  onDelete,
}: {
  job: VideoJobDto
  projectName?: string | null
  canRecreate: boolean
  reusing?: boolean
  error: string | null
  onRecreate: () => void
  onReuse?: () => void
  onOpenProject?: () => void
  onDelete?: () => void
}) {
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <Chip tone={JOB_STATUS_TONE[job.status]}>{JOB_STATUS_LABEL[job.status]}</Chip>
          {job.kind === 'montage' && <Chip tone="info">Video ghép</Chip>}
        </span>
        <span className="text-xs text-muted-foreground">{shortTime(job.createdAt)}</span>
      </div>
      {job.status === 'done' && job.videos.length > 0 ? (
        job.videos.map((v, i) => (
          <div key={v.url} className="flex flex-col gap-1">
            <video controls preload="metadata" src={v.url} className="max-h-80 w-full rounded-md bg-black" />
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{formatBytes(v.bytes)}</span>
              <a
                href={videoDownloadUrl(v.url)}
                download={videoFileName(job, i, v.format)}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                <Download size={13} /> Tải về
              </a>
            </div>
          </div>
        ))
      ) : (
        <div className="flex h-32 items-center justify-center rounded-md bg-slate-50 px-3 text-center text-sm text-muted-foreground">
          {job.status === 'failed'
            ? errorMessageOf({ code: job.errorCode ?? 'VIDEO_FAILED' })
            : job.status === 'running'
              ? job.kind === 'montage'
                ? 'Đang ghép các clip… thường dưới một phút'
                : 'Muse đang tạo video… thường mất vài phút'
              : 'Đang chờ tới lượt…'}
        </div>
      )}
      {projectName ? <p className="truncate text-xs font-medium text-primary">Dự án: {projectName}</p> : null}
      {job.script ? <p className="text-sm font-medium">{job.script.title}</p> : null}
      {job.idea ? <p className="line-clamp-2 text-sm">{job.idea}</p> : null}
      <p className="line-clamp-2 text-xs text-muted-foreground" title={job.prompt}>
        {job.prompt}
      </p>
      <span className="text-xs text-muted-foreground">{jobMeta(job)}</span>
      <div className="flex flex-wrap items-center justify-end gap-1">
        {onOpenProject && job.projectId && (
          <Button size="sm" variant="ghost" icon={<FolderOpen size={13} />} onClick={onOpenProject}>
            Mở dự án
          </Button>
        )}
        {!isActiveJob(job) && canRecreateJob(job) && (
          <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={!canRecreate} onClick={onRecreate} title="Tạo video mới cùng prompt, ảnh, brief, kịch bản">
            Tạo lại
          </Button>
        )}
        {onReuse && canReuseScript(job) && (
          <Button size="sm" variant="ghost" icon={<FilePenLine size={13} />} disabled={reusing} onClick={onReuse} title="Tạo dự án mới từ brief + kịch bản của video này">
            Dùng lại kịch bản
          </Button>
        )}
        {onDelete && (
          <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} disabled={job.status === 'running'} onClick={onDelete} aria-label="Xoá video">
            Xoá
          </Button>
        )}
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </li>
  )
}
