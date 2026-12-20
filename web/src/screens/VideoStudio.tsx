// Xưởng video `/xuong-video` (Story 10.1): khu riêng, KHÔNG nối vào Soạn bài / chiến dịch. Ba phần:
// - Thẻ "Tài khoản Muse": trạng thái (chưa cấu hình / dịch vụ không trả lời / chưa đăng nhập / chờ mã / đã đăng nhập);
//   email → "Gửi mã" → nhập mã OTP → "Xác nhận"; "Đăng xuất". Email và mã không lưu ở trình duyệt.
// - Tạo video: ý tưởng tiếng Việt → "AI viết prompt" (đổ vào ô prompt tiếng Anh sửa được; hồ sơ thương hiệu chung của các
//   trang trong Phạm vi), khung hình, thời lượng, tối đa 3 ảnh tham khảo (ảnh sản phẩm — tải lên như ảnh bài), "Tạo video".
// - Thư viện: thẻ video theo trạng thái (Đang chờ / Đang tạo / Xong / Lỗi), phát thử, tải về, xoá (hỏi xác nhận). Còn video
//   đang chạy → hỏi lại mỗi 5 giây.
import { Clapperboard, Download, ImagePlus, LogOut, Mail, RefreshCw, ShieldCheck, Square, Trash2, Video, X } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { VIDEO_IDEA_MAX, VIDEO_PROMPT_MAX, VIDEO_REFERENCE_MAX, type MediaAssetDto, type VideoDuration, type VideoJobDto } from '@ottm/shared'
import { AiLockHint } from '../components/AiLockHint'
import { Content } from '../components/AppShell'
import { ScreenSkeleton } from '../components/Skeleton'
import { Button, Card, CardHeader, Chip, EmptyState, Field, Input, Modal, PageHeader, Segmented, Textarea } from '../components/ui'
import { useApp } from '../lib/app-context'
import { IMAGE_ACCEPT, composerErrorMessage, imageFileIssue, useUploadPostImage } from '../lib/composer'
import { errorMessageOf } from '../lib/error-messages'
import {
  ASPECT_OPTIONS,
  DURATION_OPTIONS,
  EMPTY_STUDIO_FORM,
  JOB_STATUS_LABEL,
  JOB_STATUS_TONE,
  canAddReference,
  createJobBody,
  formatBytes,
  jobMeta,
  museCardState,
  promptBody,
  promptIssue,
  useCreateVideoJob,
  useDeleteVideoJob,
  useMuseConfirm,
  useMuseLogin,
  useMuseLogout,
  useStudioStatus,
  useVideoJobs,
  useVideoPrompt,
  videoDownloadUrl,
  videoFileName,
  type StudioForm,
} from '../lib/studio'

export default function VideoStudio() {
  const status = useStudioStatus()
  const jobs = useVideoJobs()
  const loggedIn = status.data?.loggedIn === true

  if (status.isPending && jobs.isPending) return <ScreenSkeleton label="Đang tải Xưởng video…" />

  return (
    <Content>
      <PageHeader
        title="Xưởng video"
        subtitle="Tạo video ngắn bằng Muse từ mô tả và ảnh sản phẩm — khu riêng, không tự đăng lên trang"
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <MuseCard />
          <CreateCard loggedIn={loggedIn} />
        </div>
        <LibraryCard />
      </div>
    </Content>
  )
}

/* ---------- Tài khoản Muse ---------- */

function MuseCard() {
  const status = useStudioStatus()
  const login = useMuseLogin()
  const confirm = useMuseConfirm()
  const logout = useMuseLogout()
  const { notify } = useApp()
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const state = museCardState(status.data, status.isError)
  const busy = login.isPending || confirm.isPending || logout.isPending
  const error = login.error ?? confirm.error ?? logout.error

  const sendCode = () =>
    login.mutate(email.trim(), {
      onSuccess: () => {
        setOtp('')
        confirm.reset()
      },
    })
  const confirmCode = () =>
    confirm.mutate(otp.trim(), {
      onSuccess: () => {
        setOtp('')
        setEmail('')
        notify('Đã đăng nhập Muse')
      },
    })

  const chip =
    state === 'logged_in' ? (
      <Chip tone="success" icon={<ShieldCheck size={11} />}>Đã đăng nhập</Chip>
    ) : state === 'awaiting_otp' ? (
      <Chip tone="warning">Chờ mã</Chip>
    ) : state === 'loading' ? null : state === 'logged_out' ? (
      <Chip>Chưa đăng nhập</Chip>
    ) : (
      <Chip tone="danger">Chưa sẵn sàng</Chip>
    )

  return (
    <Card>
      <CardHeader title="Tài khoản Muse" subtitle="Video tạo bằng tài khoản Muse của bạn (Meta AI)" action={chip} />
      <div className="flex flex-col gap-3 p-4 pt-0 text-sm">
        {state === 'loading' && <p className="text-muted-foreground">Đang kiểm tra…</p>}
        {state === 'not_configured' && (
          <p className="text-muted-foreground">
            Máy chủ chưa bật Xưởng video. Người quản trị đặt <code>VIDEO_STUDIO_URL</code> và <code>VIDEO_STUDIO_TOKEN</code> (xem
            runbook) rồi khởi động lại.
          </p>
        )}
        {state === 'unreachable' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-danger">Không kết nối được dịch vụ tạo video.</p>
            <Button size="sm" icon={<RefreshCw size={14} />} onClick={() => void status.refetch()} disabled={status.isFetching}>
              Thử lại
            </Button>
          </div>
        )}
        {state === 'logged_in' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground">Phiên Muse đang dùng được. Phiên lưu mã hoá trên máy chủ.</p>
            <Button size="sm" variant="ghost" icon={<LogOut size={14} />} disabled={busy} onClick={() => logout.mutate()}>
              Đăng xuất
            </Button>
          </div>
        )}
        {(state === 'logged_out' || state === 'awaiting_otp') && (
          <>
            <Field label="Email tài khoản Muse">
              <div className="flex gap-2">
                <Input
                  type="email"
                  autoComplete="email"
                  placeholder="ban@vidu.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && email.trim() && !busy && sendCode()}
                  className="min-w-0 flex-1"
                />
                <Button icon={<Mail size={14} />} disabled={!email.trim() || busy} onClick={sendCode}>
                  {state === 'awaiting_otp' ? 'Gửi lại mã' : 'Gửi mã'}
                </Button>
              </div>
            </Field>
            {state === 'awaiting_otp' && status.data?.pendingLogin && (
              <Field label="Mã xác nhận" hint={`Muse đã gửi mã tới ${status.data.pendingLogin.contactHint}. Mã hết hạn sau 10 phút.`}>
                <div className="flex gap-2">
                  <Input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\s/g, ''))}
                    onKeyDown={(e) => e.key === 'Enter' && otp.trim() && !busy && confirmCode()}
                    className="min-w-0 flex-1"
                  />
                  <Button variant="primary" disabled={!otp.trim() || busy} onClick={confirmCode}>
                    Xác nhận
                  </Button>
                </div>
              </Field>
            )}
          </>
        )}
        {error ? <p className="text-danger">{composerErrorMessage(error)}</p> : null}
        <p className="text-xs text-muted-foreground">
          Muse không có API chính thức — Xưởng video dùng giao thức không chính thức, có thể ngừng chạy khi Muse thay đổi. Dùng tài
          khoản riêng cho việc này.
        </p>
      </div>
    </Card>
  )
}

/* ---------- Tạo video ---------- */

function CreateCard({ loggedIn }: { loggedIn: boolean }) {
  const { scopedPages, aiLock, notify } = useApp()
  const [form, setForm] = useState<StudioForm>(EMPTY_STUDIO_FORM)
  const [refs, setRefs] = useState<MediaAssetDto[]>([])
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const upload = useUploadPostImage()
  const writePrompt = useVideoPrompt()
  const create = useCreateVideoJob()
  const issue = promptIssue(form.prompt)
  // Rời màn khi AI đang viết → huỷ request thật (không tốn thêm token).
  useEffect(() => () => abort.current?.abort(), [])
  const set = (patch: Partial<StudioForm>) => setForm((f) => ({ ...f, ...patch }))
  // Ảnh tham khảo đang chọn là nguồn duy nhất của `referenceAssetIds`.
  const current: StudioForm = { ...form, referenceAssetIds: refs.map((a) => a.id) }

  const onFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    setUploadError(null)
    let count = refs.length
    for (const file of files) {
      if (!canAddReference(count)) break
      const problem = imageFileIssue(file)
      if (problem) {
        setUploadError(problem)
        continue
      }
      try {
        const asset = await upload.mutateAsync(file)
        count++
        setRefs((r) => (r.length < VIDEO_REFERENCE_MAX ? [...r, asset] : r))
      } catch (err) {
        setUploadError(composerErrorMessage(err))
      }
    }
  }
  const removeRef = (id: string) => setRefs((r) => r.filter((a) => a.id !== id))

  const runPrompt = () => {
    const controller = new AbortController()
    abort.current = controller
    writePrompt.mutate(
      { body: promptBody(current, scopedPages.map((p) => p.id)), signal: controller.signal },
      {
        onSuccess: (res) => set({ prompt: res.prompt }),
        onSettled: () => {
          if (abort.current === controller) abort.current = null
        },
      },
    )
  }
  const stopPrompt = () => {
    abort.current?.abort()
    abort.current = null
    writePrompt.reset()
  }

  const submit = () =>
    create.mutate(createJobBody(current), {
      onSuccess: () => {
        notify('Đã gửi yêu cầu tạo video — video hiện ở Thư viện khi xong')
        setForm((f) => ({ ...EMPTY_STUDIO_FORM, aspect: f.aspect, durationSec: f.durationSec }))
        setRefs([])
      },
    })

  const promptError = writePrompt.error && !(writePrompt.error instanceof DOMException) ? errorMessageOf(writePrompt.error) : null

  return (
    <Card>
      <CardHeader title="Tạo video" subtitle="Viết ý tưởng tiếng Việt, để AI viết prompt tiếng Anh cho Muse, sửa lại nếu cần" />
      <div className="flex flex-col gap-4 p-4 pt-0">
        <Field label="Ý tưởng" hint={`${form.idea.length}/${VIDEO_IDEA_MAX}`}>
          <Textarea
            rows={3}
            maxLength={VIDEO_IDEA_MAX}
            placeholder="Vd: Chai serum trên bàn trang điểm buổi sáng, nắng chiếu qua rèm, tay người mẫu cầm lên thoa"
            value={form.idea}
            onChange={(e) => set({ idea: e.target.value })}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          {writePrompt.isPending ? (
            <Button variant="secondary" icon={<Square size={13} />} onClick={stopPrompt}>
              Dừng
            </Button>
          ) : (
            <AiLockHint locked={aiLock.locked}>
              <Button variant="ai" disabled={aiLock.locked || !form.idea.trim()} onClick={runPrompt}>
                AI viết prompt
              </Button>
            </AiLockHint>
          )}
          {writePrompt.isPending && <span className="text-sm text-muted-foreground">AI đang viết…</span>}
          {promptError && <span className="text-sm text-danger">{promptError}</span>}
        </div>
        <Field label="Prompt gửi Muse (tiếng Anh)" hint={`${form.prompt.length}/${VIDEO_PROMPT_MAX}`}>
          <Textarea
            rows={6}
            maxLength={VIDEO_PROMPT_MAX}
            placeholder="Slow push-in on a glass serum bottle on a vanity table, soft morning light… No subtitles, no text overlay, no watermark."
            value={form.prompt}
            onChange={(e) => set({ prompt: e.target.value })}
          />
        </Field>
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <Field label="Khung hình">
            <Segmented options={ASPECT_OPTIONS} value={form.aspect} onChange={(aspect) => set({ aspect })} />
          </Field>
          <Field label="Thời lượng">
            <Segmented options={DURATION_OPTIONS} value={`${form.durationSec}`} onChange={(d) => set({ durationSec: Number(d) as VideoDuration })} />
          </Field>
        </div>
        <Field label={`Ảnh tham khảo (tối đa ${VIDEO_REFERENCE_MAX})`} hint="Ảnh sản phẩm thật — Muse giữ đúng sản phẩm trong video">
          <div className="flex flex-wrap items-center gap-2">
            {refs.map((a) => (
              <div key={a.id} className="relative h-20 w-20 overflow-hidden rounded-md border border-border bg-slate-50">
                <img src={a.url} alt="Ảnh tham khảo" className="h-full w-full object-cover" />
                <button
                  type="button"
                  aria-label="Bỏ ảnh"
                  className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-muted-foreground shadow hover:text-danger"
                  onClick={() => removeRef(a.id)}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {canAddReference(refs.length) && (
              <Button icon={<ImagePlus size={15} />} disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
                {upload.isPending ? 'Đang tải…' : 'Thêm ảnh'}
              </Button>
            )}
            <input ref={fileInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={(e) => void onFiles(e)} />
          </div>
          {uploadError && <p className="mt-1 text-sm text-danger">{uploadError}</p>}
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="text-xs text-muted-foreground">Muse thường mất vài phút cho một video. Bạn có thể rời màn này, video vẫn được tạo.</p>
          <Button variant="primary" icon={<Clapperboard size={15} />} disabled={!loggedIn || !!issue || create.isPending || upload.isPending} onClick={submit}>
            {create.isPending ? 'Đang gửi…' : 'Tạo video'}
          </Button>
        </div>
        {!loggedIn && <p className="text-sm text-muted-foreground">Đăng nhập Muse ở thẻ bên trên để tạo video.</p>}
        {loggedIn && form.prompt.trim() && issue && <p className="text-sm text-muted-foreground">{issue}</p>}
        {create.error ? <p className="text-sm text-danger">{composerErrorMessage(create.error)}</p> : null}
      </div>
    </Card>
  )
}

/* ---------- Thư viện ---------- */

function LibraryCard() {
  const jobs = useVideoJobs()
  const remove = useDeleteVideoJob()
  const { notify } = useApp()
  const [confirming, setConfirming] = useState<VideoJobDto | null>(null)
  const items = jobs.data?.jobs ?? []

  const doDelete = () => {
    if (!confirming) return
    remove.mutate(confirming.id, {
      onSuccess: () => {
        setConfirming(null)
        notify('Đã xoá video')
      },
    })
  }

  return (
    <Card className="min-w-0">
      <CardHeader
        title="Thư viện video"
        subtitle={items.length ? `${items.length} video gần nhất` : undefined}
        action={
          <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} disabled={jobs.isFetching} onClick={() => void jobs.refetch()}>
            Làm mới
          </Button>
        }
      />
      <div className="p-4 pt-0">
        {jobs.isError ? (
          <div className="flex items-center justify-between text-sm">
            <span className="text-danger">{errorMessageOf(jobs.error)}</span>
            <Button size="sm" onClick={() => void jobs.refetch()}>
              Thử lại
            </Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<Video size={22} />} title="Chưa có video nào">
            Video bạn tạo sẽ hiện ở đây — xem thử, tải về rồi đăng ở nơi bạn muốn.
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {items.map((job) => (
              <JobCard key={job.id} job={job} onDelete={() => setConfirming(job)} />
            ))}
          </ul>
        )}
      </div>
      <Modal
        open={confirming !== null}
        onClose={() => {
          setConfirming(null)
          remove.reset()
        }}
        title="Xoá video?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(null)}>
              Huỷ
            </Button>
            <Button variant="danger" icon={<Trash2 size={14} />} disabled={remove.isPending} onClick={doDelete}>
              Xoá
            </Button>
          </>
        }
      >
        <p className="text-sm">Video bị xoá khỏi thư viện và kho lưu trữ, không khôi phục được. Bản bạn đã tải về máy vẫn giữ nguyên.</p>
        {remove.error ? <p className="mt-2 text-sm text-danger">{errorMessageOf(remove.error)}</p> : null}
      </Modal>
    </Card>
  )
}

function JobCard({ job, onDelete }: { job: VideoJobDto; onDelete: () => void }) {
  const created = new Date(job.createdAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <Chip tone={JOB_STATUS_TONE[job.status]}>{JOB_STATUS_LABEL[job.status]}</Chip>
        <span className="text-xs text-muted-foreground">{created}</span>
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
              ? 'Muse đang tạo video… thường mất vài phút'
              : 'Đang chờ tới lượt…'}
        </div>
      )}
      {job.idea ? <p className="line-clamp-2 text-sm">{job.idea}</p> : null}
      <p className="line-clamp-2 text-xs text-muted-foreground" title={job.prompt}>
        {job.prompt}
      </p>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{jobMeta(job)}</span>
        <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} disabled={job.status === 'running'} onClick={onDelete} aria-label="Xoá video">
          Xoá
        </Button>
      </div>
    </li>
  )
}
