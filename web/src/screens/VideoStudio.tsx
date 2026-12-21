// Xưởng video `/xuong-video` (Story 10.1 / 10.2 / 10.3): khu riêng, KHÔNG nối vào Soạn bài / chiến dịch. Bốn phần:
// - Thẻ "Tài khoản Muse": trạng thái (chưa cấu hình / dịch vụ không trả lời / chưa đăng nhập / chờ mã / đã đăng nhập);
//   email → "Gửi mã" → nhập mã OTP → "Xác nhận"; "Đăng xuất". Email và mã không lưu ở trình duyệt.
// - Thẻ "Dự án video" (Story 10.3): danh sách dự án lưu trên server (tên, bước xa nhất đã tới, lần sửa cuối) + "Dự án mới"
//   → mở màn dự án `/xuong-video/du-an/:id` (Brief → Kịch bản → Video). Xoá dự án hỏi xác nhận (video đã tạo vẫn giữ).
// - Thẻ "Tự viết prompt" (thu gọn mặc định): prompt tiếng Anh + khung + thời lượng + ảnh → tạo video như 10.1.
// - Thư viện: thẻ video theo trạng thái (Đang chờ / Đang tạo / Xong / Lỗi), tên dự án + "Mở dự án", phát thử, tải về, "Tạo
//   lại" (cùng prompt + ảnh + brief + kịch bản), "Dùng lại kịch bản" (video 10.2 cũ → dự án mới), xoá (hỏi xác nhận). Còn
//   video đang chạy → hỏi lại mỗi 5 giây.
// Story 10.3: bỏ nháp `sessionStorage` của 10.2 — khoá cũ bị xoá khi tải màn.
// Story 10.4: nút "Thư viện nhân vật & sản phẩm" → `/xuong-video/thu-vien`.
import { ChevronDown, ChevronUp, Clapperboard, FolderOpen, ImagePlus, LogOut, Mail, Plus, RefreshCw, ShieldCheck, Trash2, UsersRound, Video, X } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { VIDEO_BRIEF_DRAFT_DEFAULT, VIDEO_PROMPT_MAX, VIDEO_REFERENCE_MAX, type VideoDuration, type VideoJobDto, type VideoProjectSummary } from '@ottm/shared'
import { Content } from '../components/AppShell'
import { ScreenSkeleton } from '../components/Skeleton'
import { Button, Card, CardHeader, Chip, EmptyState, Field, Input, Modal, PageHeader, Segmented, Textarea } from '../components/ui'
import { JobCard } from '../components/VideoJobCard'
import { useApp } from '../lib/app-context'
import { IMAGE_ACCEPT, composerErrorMessage, imageFileIssue, useUploadPostImage } from '../lib/composer'
import { errorMessageOf } from '../lib/error-messages'
import { LIBRARY_PATH } from '../lib/studio-library'
import {
  ASPECT_OPTIONS,
  ONE_SHOT_DURATION_OPTIONS,
  EMPTY_MANUAL,
  PROJECT_STEP_LABEL,
  addManualRef,
  canAddReference,
  clearLegacyDraft,
  jobProjectName,
  manualJobBody,
  museCardState,
  projectPath,
  promptIssue,
  recreateJobBody,
  shortTime,
  useCreateVideoJob,
  useCreateVideoProject,
  useDeleteVideoJob,
  useDeleteVideoProject,
  useMuseConfirm,
  useMuseLogin,
  useMuseLogout,
  useStudioStatus,
  useVideoJobs,
  useVideoProjects,
  type ManualDraft,
} from '../lib/studio'

export default function VideoStudio() {
  const status = useStudioStatus()
  const jobs = useVideoJobs()
  const loggedIn = status.data?.loggedIn === true
  useEffect(() => clearLegacyDraft(typeof sessionStorage === 'undefined' ? undefined : sessionStorage), [])

  if (status.isPending && jobs.isPending) return <ScreenSkeleton label="Đang tải Xưởng video…" />

  return (
    <Content>
      <PageHeader
        title="Xưởng video"
        subtitle="Tạo video ngắn bằng Muse theo từng bước: brief → cốt truyện → kịch bản → nhân vật → video — khu riêng, không tự đăng lên trang"
        actions={<LibraryButton />}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <MuseCard />
          <ProjectsCard />
          <ManualCard loggedIn={loggedIn} />
        </div>
        <LibraryCard loggedIn={loggedIn} />
      </div>
    </Content>
  )
}

/* ---------- Tài khoản Muse ---------- */


/** Story 10.4: mở thư viện nhân vật + bộ ảnh sản phẩm. */
function LibraryButton() {
  const navigate = useNavigate()
  return (
    <Button icon={<UsersRound size={15} />} onClick={() => navigate(LIBRARY_PATH)}>
      Thư viện nhân vật & sản phẩm
    </Button>
  )
}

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

/* ---------- Dự án video (Story 10.3) ---------- */

function ProjectsCard() {
  const projects = useVideoProjects()
  const create = useCreateVideoProject()
  const remove = useDeleteVideoProject()
  const navigate = useNavigate()
  const { scopedPages, notify } = useApp()
  const [confirming, setConfirming] = useState<VideoProjectSummary | null>(null)
  const items = projects.data?.projects ?? []

  const createProject = () => {
    const pageIds = scopedPages.map((p) => p.id)
    create.mutate(
      { brief: { ...VIDEO_BRIEF_DRAFT_DEFAULT, ...(pageIds.length ? { pageIds } : {}) } },
      { onSuccess: (project) => navigate(projectPath(project.id)) },
    )
  }
  const doDelete = () => {
    if (!confirming) return
    remove.mutate(confirming.id, {
      onSuccess: () => {
        setConfirming(null)
        notify('Đã xoá dự án')
      },
    })
  }

  return (
    <Card>
      <CardHeader
        title="Dự án video"
        subtitle="Mỗi video là một dự án lưu trên máy chủ — làm tiếp lúc nào cũng được"
        action={
          <Button variant="primary" size="sm" icon={<Plus size={14} />} disabled={create.isPending} onClick={createProject}>
            {create.isPending ? 'Đang tạo…' : 'Dự án mới'}
          </Button>
        }
      />
      <div className="p-4 pt-0">
        {projects.isError ? (
          <div className="flex items-center justify-between text-sm">
            <span className="text-danger">{errorMessageOf(projects.error)}</span>
            <Button size="sm" onClick={() => void projects.refetch()}>
              Thử lại
            </Button>
          </div>
        ) : projects.isPending ? (
          <p className="text-sm text-muted-foreground">Đang tải…</p>
        ) : items.length === 0 ? (
          <EmptyState icon={<Clapperboard size={22} />} title="Chưa có dự án nào">
            Bấm "Dự án mới": nhập brief, AI viết cốt truyện và kịch bản có thoại, bạn góp ý nhiều vòng rồi mới tạo video.
          </EmptyState>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => navigate(projectPath(p.id))}>
                  <span className="block truncate text-sm font-medium hover:text-primary">{p.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {p.productName && p.productName !== p.title ? `${p.productName} · ` : ''}
                    {PROJECT_STEP_LABEL[p.step]} · sửa {shortTime(p.updatedAt)}
                  </span>
                </button>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" icon={<FolderOpen size={13} />} onClick={() => navigate(projectPath(p.id))}>
                    Mở
                  </Button>
                  <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={`Xoá dự án ${p.title}`} onClick={() => setConfirming(p)} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {create.error ? <p className="mt-2 text-sm text-danger">{composerErrorMessage(create.error)}</p> : null}
      </div>
      <Modal
        open={confirming !== null}
        onClose={() => {
          setConfirming(null)
          remove.reset()
        }}
        title="Xoá dự án?"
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
        <p className="text-sm">
          Dự án «{confirming?.title}» bị xoá cùng cốt truyện, kịch bản và các phiên bản, không khôi phục được. Video đã tạo từ dự án
          vẫn còn trong Thư viện.
        </p>
        {remove.error ? <p className="mt-2 text-sm text-danger">{errorMessageOf(remove.error)}</p> : null}
      </Modal>
    </Card>
  )
}

/* ---------- Tự viết prompt (biến thể job cũ, thu gọn mặc định) ---------- */

function ManualCard({ loggedIn }: { loggedIn: boolean }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<ManualDraft>(EMPTY_MANUAL)
  const create = useCreateVideoJob()
  const upload = useUploadPostImage()
  const { notify } = useApp()
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const issue = promptIssue(draft.prompt)
  const set = (patch: Partial<ManualDraft>) => setDraft((d) => ({ ...d, ...patch }))

  const onFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    setUploadError(null)
    let count = draft.refs.length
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
        setDraft((d) => ({ ...d, refs: addManualRef(d.refs, asset) }))
      } catch (err) {
        setUploadError(composerErrorMessage(err))
      }
    }
  }

  const submit = () =>
    create.mutate(manualJobBody(draft), {
      onSuccess: () => {
        notify('Đã gửi yêu cầu tạo video — video hiện ở Thư viện khi xong')
        setDraft((d) => ({ ...EMPTY_MANUAL, aspect: d.aspect, durationSec: d.durationSec }))
      },
    })

  return (
    <Card>
      <CardHeader
        title="Tự viết prompt"
        subtitle="Gửi thẳng prompt tiếng Anh cho Muse, không qua brief / kịch bản"
        action={
          <Button size="sm" variant="ghost" icon={open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Thu gọn' : 'Mở'}
          </Button>
        }
      />
      {open && (
        <div className="flex flex-col gap-4 p-4 pt-0">
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <Field label="Khung hình">
              <Segmented options={ASPECT_OPTIONS} value={draft.aspect} onChange={(aspect) => set({ aspect })} />
            </Field>
            <Field label="Thời lượng">
              <Segmented options={ONE_SHOT_DURATION_OPTIONS} value={`${draft.durationSec}`} onChange={(d) => set({ durationSec: Number(d) as VideoDuration })} />
            </Field>
          </div>
          <Field label="Prompt gửi Muse (tiếng Anh)" hint={`${draft.prompt.length}/${VIDEO_PROMPT_MAX}`}>
            <Textarea
              rows={8}
              maxLength={VIDEO_PROMPT_MAX}
              placeholder="Slow push-in on a glass serum bottle on white marble, soft morning light…"
              value={draft.prompt}
              onChange={(e) => set({ prompt: e.target.value })}
              className="font-mono text-[13px]"
            />
          </Field>
          <Field label={`Ảnh tham khảo (tối đa ${VIDEO_REFERENCE_MAX})`} hint="Gửi theo thứ tự Image 1, Image 2…">
            <div className="flex flex-wrap items-start gap-3">
              {draft.refs.map((r, i) => (
                <div key={r.assetId} className="relative h-20 w-20 overflow-hidden rounded-md border border-border bg-slate-50">
                  <img src={r.url} alt={`Ảnh ${i + 1}`} className="h-full w-full object-cover" />
                  <span className="absolute left-1 top-1 rounded bg-white/90 px-1 text-[11px] font-medium">{i + 1}</span>
                  <button
                    type="button"
                    aria-label="Bỏ ảnh"
                    className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-muted-foreground shadow hover:text-danger"
                    onClick={() => set({ refs: draft.refs.filter((x) => x.assetId !== r.assetId) })}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              {canAddReference(draft.refs.length) && (
                <Button icon={<ImagePlus size={15} />} disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
                  {upload.isPending ? 'Đang tải…' : 'Thêm ảnh'}
                </Button>
              )}
              <input ref={fileInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={(e) => void onFiles(e)} />
            </div>
            {uploadError && <p className="mt-1 text-sm text-danger">{uploadError}</p>}
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <span className="text-xs text-muted-foreground">Muse thường mất vài phút cho một video.</span>
            <Button variant="primary" icon={<Clapperboard size={15} />} disabled={!loggedIn || !!issue || create.isPending || upload.isPending} onClick={submit}>
              {create.isPending ? 'Đang gửi…' : 'Tạo video'}
            </Button>
          </div>
          {!loggedIn && <p className="text-sm text-muted-foreground">Đăng nhập Muse ở thẻ bên trên để tạo video.</p>}
          {loggedIn && draft.prompt.trim() && issue && <p className="text-sm text-muted-foreground">{issue}</p>}
          {create.error ? <p className="text-sm text-danger">{composerErrorMessage(create.error)}</p> : null}
        </div>
      )}
    </Card>
  )
}

/* ---------- Thư viện ---------- */

function LibraryCard({ loggedIn }: { loggedIn: boolean }) {
  const jobs = useVideoJobs()
  const projects = useVideoProjects()
  const remove = useDeleteVideoJob()
  const recreate = useCreateVideoJob()
  const reuse = useCreateVideoProject()
  const navigate = useNavigate()
  const { notify } = useApp()
  const [confirming, setConfirming] = useState<VideoJobDto | null>(null)
  const [acting, setActing] = useState<string | null>(null)
  const items = jobs.data?.jobs ?? []

  const doRecreate = (job: VideoJobDto) => {
    setActing(job.id)
    reuse.reset()
    recreate.mutate(recreateJobBody(job), {
      onSuccess: () => notify('Đã gửi tạo lại video — video mới hiện ở đầu Thư viện'),
    })
  }
  const doReuse = (job: VideoJobDto) => {
    setActing(job.id)
    recreate.reset()
    reuse.mutate({ fromJobId: job.id }, { onSuccess: (project) => navigate(projectPath(project.id)) })
  }

  const doDelete = () => {
    if (!confirming) return
    remove.mutate(confirming.id, {
      onSuccess: () => {
        setConfirming(null)
        notify('Đã xoá video')
      },
    })
  }

  const actError = (job: VideoJobDto) => {
    if (acting !== job.id) return null
    const err = recreate.error ?? reuse.error
    return err ? composerErrorMessage(err) : null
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
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            {items.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                projectName={jobProjectName(job, projects.data?.projects)}
                canRecreate={loggedIn && !recreate.isPending}
                reusing={reuse.isPending}
                error={actError(job)}
                onRecreate={() => doRecreate(job)}
                onReuse={() => doReuse(job)}
                onOpenProject={() => job.projectId && navigate(projectPath(job.projectId))}
                onDelete={() => setConfirming(job)}
              />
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
