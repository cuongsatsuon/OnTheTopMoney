// Xưởng video `/xuong-video` (Story 10.1 / 10.2): khu riêng, KHÔNG nối vào Soạn bài / chiến dịch. Ba phần:
// - Thẻ "Tài khoản Muse": trạng thái (chưa cấu hình / dịch vụ không trả lời / chưa đăng nhập / chờ mã / đã đăng nhập);
//   email → "Gửi mã" → nhập mã OTP → "Xác nhận"; "Đăng xuất". Email và mã không lưu ở trình duyệt.
// - Tạo video (Story 10.2): trình hướng dẫn 3 bước — 1 Brief (sản phẩm, kiểu video, thông điệp, lợi ích, ưu đãi, nhân vật,
//   giọng, nhạc, khung, thời lượng, ảnh tham khảo có vai trò) → "AI viết kịch bản" → 2 Kịch bản (chọn cảnh mở đầu, sửa
//   từng cảnh, thêm / xoá, chia lại thời gian, đếm âm tiết) → "Tiếp: ghép prompt" → 3 Prompt & tạo (sửa prompt tiếng Anh,
//   "Tạo video"). "Tự viết prompt" nhảy thẳng bước 3 như 10.1. Quay lại không mất dữ liệu; nháp lưu `sessionStorage`.
// - Thư viện: thẻ video theo trạng thái (Đang chờ / Đang tạo / Xong / Lỗi), tiêu đề kịch bản + kiểu video, phát thử, tải
//   về, "Tạo lại" (cùng prompt + ảnh + brief + kịch bản), "Dùng lại kịch bản" (nạp vào trình hướng dẫn ở bước 2), xoá (hỏi
//   xác nhận). Còn video đang chạy → hỏi lại mỗi 5 giây.
import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Download,
  FilePenLine,
  ImagePlus,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type Dispatch, type SetStateAction } from 'react'
import {
  VIDEO_BENEFITS_MAX,
  VIDEO_CHARACTER_MAX,
  VIDEO_IDEA_MAX,
  VIDEO_OFFER_MAX,
  VIDEO_PRODUCT_NAME_MAX,
  VIDEO_PROMPT_MAX,
  VIDEO_REFERENCE_MAX,
  VIDEO_SCENE_COUNT_HINT,
  VIDEO_SCENE_LINE_MAX,
  VIDEO_SCENE_SHOT_MAX,
  VIDEO_SCENES_MAX,
  VIDEO_SCRIPT_TITLE_MAX,
  VIDEO_VOICE_NOTE,
  normalizeScript,
  type VideoDuration,
  type VideoFormat,
  type VideoJobDto,
  type VideoReferenceRole,
  type VideoScript,
} from '@ottm/shared'
import { AiLockHint } from '../components/AiLockHint'
import { Content } from '../components/AppShell'
import { ScreenSkeleton } from '../components/Skeleton'
import { Button, Card, CardHeader, Chip, EmptyState, Field, Input, Modal, PageHeader, Segmented, Select, Switch, Textarea, cn } from '../components/ui'
import { useApp } from '../lib/app-context'
import { IMAGE_ACCEPT, composerErrorMessage, imageFileIssue, useUploadPostImage } from '../lib/composer'
import { errorMessageOf } from '../lib/error-messages'
import {
  ASPECT_OPTIONS,
  DURATION_OPTIONS,
  EMPTY_DRAFT,
  FORMAT_OPTIONS,
  JOB_STATUS_LABEL,
  JOB_STATUS_TONE,
  ROLE_OPTIONS,
  VOICE_OPTIONS,
  WIZARD_STEPS,
  addRef,
  addSceneAfter,
  briefIssue,
  canAddReference,
  canReuseScript,
  createJobBody,
  draftFromJob,
  formatBytes,
  hookPick,
  isActiveJob,
  jobMeta,
  loadDraft,
  museCardState,
  promptBody,
  promptIssue,
  recreateJobBody,
  removeScene,
  saveDraft,
  scriptBody,
  promptFingerprint,
  promptStale,
  scriptIssue,
  selectedHook,
  setRefRole,
  speechCount,
  updateScene,
  useCreateVideoJob,
  useDeleteVideoJob,
  useMuseConfirm,
  useMuseLogin,
  useMuseLogout,
  useStudioStatus,
  useVideoJobs,
  useVideoPrompt,
  useVideoScript,
  videoDownloadUrl,
  videoFileName,
  type StudioDraft,
  type WizardStep,
} from '../lib/studio'

/** Nháp ban đầu: bản lưu trong `sessionStorage` của tab (nếu còn). */
const initialDraft = (): StudioDraft => (typeof sessionStorage === 'undefined' ? null : loadDraft(sessionStorage)) ?? EMPTY_DRAFT

export default function VideoStudio() {
  const status = useStudioStatus()
  const jobs = useVideoJobs()
  const { notify } = useApp()
  const loggedIn = status.data?.loggedIn === true
  const [draft, setDraft] = useState<StudioDraft>(initialDraft)
  const wizardRef = useRef<HTMLDivElement>(null)
  useEffect(() => saveDraft(sessionStorage, draft), [draft])

  const reuseScript = (job: VideoJobDto) => {
    const loaded = draftFromJob(job)
    if (!loaded) return
    setDraft(loaded.draft)
    notify(loaded.dropped ? `Đã nạp kịch bản — bỏ ${loaded.dropped} ảnh tham khảo đã bị xoá` : 'Đã nạp kịch bản vào bước 2')
    wizardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  if (status.isPending && jobs.isPending) return <ScreenSkeleton label="Đang tải Xưởng video…" />

  return (
    <Content>
      <PageHeader
        title="Xưởng video"
        subtitle="Tạo video ngắn bằng Muse từ brief, kịch bản và ảnh sản phẩm — khu riêng, không tự đăng lên trang"
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <MuseCard />
          <div ref={wizardRef} className="scroll-mt-4">
            <WizardCard loggedIn={loggedIn} draft={draft} setDraft={setDraft} />
          </div>
        </div>
        <LibraryCard loggedIn={loggedIn} onReuse={reuseScript} />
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

/* ---------- Tạo video: trình hướng dẫn 3 bước ---------- */

interface WizardProps {
  loggedIn: boolean
  draft: StudioDraft
  setDraft: Dispatch<SetStateAction<StudioDraft>>
}

/** Lỗi AI để hiện (huỷ bằng nút "Dừng" thì không). */
const aiError = (err: unknown) => (err && !(err instanceof DOMException) ? composerErrorMessage(err) : null)

/** Gọi AI huỷ được: giữ một `AbortController`, rời màn → huỷ request thật (không tốn thêm token). */
function useAbortable() {
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  return {
    start: () => {
      abort.current?.abort()
      const controller = new AbortController()
      abort.current = controller
      return controller
    },
    done: (controller: AbortController) => {
      if (abort.current === controller) abort.current = null
    },
    stop: () => {
      abort.current?.abort()
      abort.current = null
    },
  }
}

function WizardCard({ loggedIn, draft, setDraft }: WizardProps) {
  const { scopedPages } = useApp()
  const pageIds = scopedPages.map((p) => p.id)
  const writeScript = useVideoScript()
  const writePrompt = useVideoPrompt()
  const abortable = useAbortable()
  const set = (patch: Partial<StudioDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const goto = (step: WizardStep) => set({ step })

  const runScript = () => {
    const controller = abortable.start()
    writeScript.mutate(
      { body: scriptBody(draft, pageIds), signal: controller.signal },
      {
        onSuccess: (res) => setDraft((d) => ({ ...d, script: res.script, manual: false, step: 2 })),
        onSettled: () => abortable.done(controller),
      },
    )
  }
  const runPrompt = (script: VideoScript) => {
    const controller = abortable.start()
    writePrompt.mutate(
      { body: promptBody({ ...draft, script }, pageIds), signal: controller.signal },
      {
        onSuccess: (res) =>
          setDraft((d) => {
            const next = { ...d, script, manual: false }
            return { ...next, prompt: res.prompt, promptSource: promptFingerprint(next), step: 3 }
          }),
        onSettled: () => abortable.done(controller),
      },
    )
  }
  const stop = () => {
    abortable.stop()
    writeScript.reset()
    writePrompt.reset()
  }

  // Bước tới được: 2 khi đã có kịch bản; 3 khi có kịch bản, đã có prompt hoặc đang tự viết.
  const reachable = (step: WizardStep) => step === 1 || (step === 2 ? draft.script !== null : draft.script !== null || draft.manual || !!draft.prompt)

  return (
    <Card>
      <CardHeader title="Tạo video" subtitle="Brief → AI viết kịch bản tiếng Việt → ghép prompt cho Muse; sửa được ở mọi bước" />
      <div className="flex flex-col gap-4 p-4 pt-0">
        <ol className="flex flex-wrap items-center gap-1 text-[13px]" aria-label="Các bước tạo video">
          {WIZARD_STEPS.map((s, i) => (
            <li key={s.id} className="flex items-center gap-1">
              {i > 0 && <span className="px-1 text-muted-foreground">·</span>}
              <button
                type="button"
                disabled={!reachable(s.id)}
                aria-current={draft.step === s.id ? 'step' : undefined}
                onClick={() => goto(s.id)}
                className={cn(
                  'rounded-full px-3 py-1 font-medium disabled:cursor-not-allowed disabled:opacity-50',
                  draft.step === s.id ? 'bg-primary-soft text-primary-hover' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {s.id} {s.label}
              </button>
            </li>
          ))}
        </ol>
        {draft.step === 1 && (
          <BriefStep draft={draft} setDraft={setDraft} busy={writeScript.isPending} error={aiError(writeScript.error)} onWrite={runScript} onStop={stop} />
        )}
        {draft.step === 2 && draft.script && (
          <ScriptStep
            draft={draft}
            script={draft.script}
            setScript={(script) => set({ script })}
            busy={writeScript.isPending || writePrompt.isPending}
            pendingLabel={writeScript.isPending ? 'AI đang viết lại kịch bản…' : 'AI đang ghép prompt…'}
            error={aiError(writeScript.error) ?? aiError(writePrompt.error)}
            onRewrite={runScript}
            onNext={runPrompt}
            onBack={() => goto(1)}
            onStop={stop}
          />
        )}
        {draft.step === 3 && (
          <PromptStep
            loggedIn={loggedIn}
            draft={draft}
            setDraft={setDraft}
            pageIds={pageIds}
            busy={writePrompt.isPending}
            error={aiError(writePrompt.error)}
            onReassemble={draft.script && !draft.manual ? () => runPrompt(draft.script!) : undefined}
            onStop={stop}
          />
        )}
      </div>
    </Card>
  )
}

/* ---------- Bước 1: Brief ---------- */

function BriefStep({
  draft,
  setDraft,
  busy,
  error,
  onWrite,
  onStop,
}: {
  draft: StudioDraft
  setDraft: Dispatch<SetStateAction<StudioDraft>>
  busy: boolean
  error: string | null
  onWrite: () => void
  onStop: () => void
}) {
  const { aiLock } = useApp()
  const upload = useUploadPostImage()
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const set = (patch: Partial<StudioDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const issue = briefIssue(draft)
  const [minScenes, maxScenes] = VIDEO_SCENE_COUNT_HINT[draft.durationSec]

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
        setDraft((d) => ({ ...d, refs: addRef(d.refs, asset) }))
      } catch (err) {
        setUploadError(composerErrorMessage(err))
      }
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Tên sản phẩm" hint={`${draft.productName.length}/${VIDEO_PRODUCT_NAME_MAX}`}>
          <Input maxLength={VIDEO_PRODUCT_NAME_MAX} placeholder="Vd: Serum B5 phục hồi" value={draft.productName} onChange={(e) => set({ productName: e.target.value })} />
        </Field>
        <Field label="Kiểu video">
          <Select options={FORMAT_OPTIONS} value={draft.format} onChange={(e) => set({ format: e.target.value as VideoFormat })} />
        </Field>
      </div>
      <Field label="Thông điệp / ý tưởng" hint={`${draft.idea.length}/${VIDEO_IDEA_MAX}`}>
        <Textarea
          rows={3}
          maxLength={VIDEO_IDEA_MAX}
          placeholder="Vd: Da khô căng sau một đêm ngủ điều hoà — thoa serum là dịu ngay, đi làm tự tin"
          value={draft.idea}
          onChange={(e) => set({ idea: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Lợi ích chính (tuỳ chọn)" hint={`2–3 ý, cách nhau dấu phẩy · ${draft.benefits.length}/${VIDEO_BENEFITS_MAX}`}>
          <Input maxLength={VIDEO_BENEFITS_MAX} placeholder="Thấm nhanh, không bết, dịu da" value={draft.benefits} onChange={(e) => set({ benefits: e.target.value })} />
        </Field>
        <Field label="Ưu đãi (tuỳ chọn)" hint="Cảnh cuối dùng đúng ưu đãi này">
          <Input maxLength={VIDEO_OFFER_MAX} placeholder="Giảm 20% tuần này" value={draft.offer} onChange={(e) => set({ offer: e.target.value })} />
        </Field>
      </div>
      <Field label="Nhân vật (tuỳ chọn)" hint="Trống = không có người, hoặc chỉ tay cầm sản phẩm. Mô tả cố định để mọi cảnh cùng một người.">
        <Textarea
          rows={2}
          maxLength={VIDEO_CHARACTER_MAX}
          placeholder="Vd: Cô gái khoảng 25 tuổi, tóc ngang vai, áo len trắng, trang điểm nhẹ"
          value={draft.character}
          onChange={(e) => set({ character: e.target.value })}
        />
      </Field>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <Field label="Giọng" hint={VIDEO_VOICE_NOTE}>
          <Segmented options={VOICE_OPTIONS} value={draft.voice} onChange={(voice) => set({ voice })} />
        </Field>
        <Field label="Nhạc nền">
          <div className="flex h-9 items-center gap-2 text-sm">
            <Switch checked={draft.music} onChange={(music) => set({ music })} label="Nhạc nền" />
            <span className="text-muted-foreground">{draft.music ? 'Có' : 'Không nhạc'}</span>
          </div>
        </Field>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <Field label="Khung hình">
          <Segmented options={ASPECT_OPTIONS} value={draft.aspect} onChange={(aspect) => set({ aspect })} />
        </Field>
        <Field label="Thời lượng" hint={`Gợi ý ${minScenes}–${maxScenes} cảnh`}>
          <Segmented options={DURATION_OPTIONS} value={`${draft.durationSec}`} onChange={(d) => set({ durationSec: Number(d) as VideoDuration })} />
        </Field>
      </div>
      <Field label={`Ảnh tham khảo (tối đa ${VIDEO_REFERENCE_MAX})`} hint="Nên dùng 3–4 ảnh thật nhiều góc của cùng sản phẩm; tối đa 1 ảnh nhân vật">
        <div className="flex flex-wrap items-start gap-3">
          {draft.refs.map((r, i) => (
            <div key={r.assetId} className="flex w-24 flex-col gap-1">
              <div className="relative h-24 w-24 overflow-hidden rounded-md border border-border bg-slate-50">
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
              <Select
                aria-label={`Vai trò ảnh ${i + 1}`}
                options={ROLE_OPTIONS}
                value={r.role}
                className="h-8 px-2 text-xs"
                onChange={(e) => set({ refs: setRefRole(draft.refs, i, e.target.value as VideoReferenceRole) })}
              />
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
        <Button variant="ghost" icon={<FilePenLine size={14} />} onClick={() => set({ manual: true, step: 3 })}>
          Tự viết prompt
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {busy && <span className="text-sm text-muted-foreground">AI đang viết kịch bản…</span>}
          {busy ? (
            <Button variant="secondary" icon={<Square size={13} />} onClick={onStop}>
              Dừng
            </Button>
          ) : (
            <AiLockHint locked={aiLock.locked}>
              <Button variant="ai" disabled={aiLock.locked || !!issue || upload.isPending} onClick={onWrite}>
                {draft.script ? 'AI viết lại kịch bản' : 'AI viết kịch bản'}
              </Button>
            </AiLockHint>
          )}
        </div>
      </div>
      {issue && (draft.productName || draft.idea) ? <p className="text-sm text-muted-foreground">{issue}</p> : null}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  )
}

/* ---------- Bước 2: Kịch bản ---------- */

function ScriptStep({
  draft,
  script,
  setScript,
  busy,
  pendingLabel,
  error,
  onRewrite,
  onNext,
  onBack,
  onStop,
}: {
  draft: StudioDraft
  script: VideoScript
  setScript: (script: VideoScript) => void
  busy: boolean
  pendingLabel: string
  error: string | null
  onRewrite: () => void
  onNext: (script: VideoScript) => void
  onBack: () => void
  onStop: () => void
}) {
  const { aiLock } = useApp()
  const hook = selectedHook(script)
  const speech = speechCount(script, draft.durationSec)
  const issue = scriptIssue(script, draft.durationSec)
  const silent = draft.voice === 'none'
  const num = (v: string) => (v.trim() === '' ? 0 : Math.round(Number(v) * 10) / 10)

  return (
    <div className="flex flex-col gap-4">
      <Field label="Tiêu đề" hint={`${script.title.length}/${VIDEO_SCRIPT_TITLE_MAX}`}>
        <Input maxLength={VIDEO_SCRIPT_TITLE_MAX} value={script.title} onChange={(e) => setScript({ ...script, title: e.target.value })} />
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-[13px] font-medium">Cảnh mở đầu (0–3 giây) — chọn 1</legend>
        {script.hookOptions.map((h, i) => (
          <label
            key={i}
            className={cn(
              'flex cursor-pointer gap-2 rounded-md border p-2 text-sm',
              hook === i ? 'border-primary bg-primary-soft/40' : 'border-border hover:bg-slate-50',
            )}
          >
            <input type="radio" name="hook" className="mt-1" checked={hook === i} onChange={() => setScript(hookPick(script, i))} />
            <span className="min-w-0">
              <span className="block">{h.shot}</span>
              {h.line && <span className="block text-muted-foreground">“{h.line}”</span>}
            </span>
          </label>
        ))}
        {hook < 0 && <p className="text-xs text-muted-foreground">Cảnh 1 đã sửa tay — chọn lại một phương án sẽ thay mô tả và lời của cảnh 1.</p>}
      </fieldset>
      <div className="@container">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-medium">Các cảnh ({script.scenes.length}/{VIDEO_SCENES_MAX})</span>
          <span className={cn('text-xs', speech.over ? 'font-medium text-danger' : 'text-muted-foreground')}>
            Lời: {speech.used} / {speech.budget} âm tiết{speech.over ? ' — dài quá, Muse có thể nói không kịp' : ''}
          </span>
        </div>
        <div className="hidden gap-2 px-1 pb-1 text-xs text-muted-foreground @2xl:grid @2xl:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <span>Giây</span>
          <span>Mô tả cảnh</span>
          <span>Lời</span>
          <span className="w-16" />
        </div>
        <ol className="flex flex-col gap-2">
          {script.scenes.map((sc, i) => (
            <li
              key={i}
              className="grid grid-cols-1 gap-2 rounded-md border border-border p-2 @2xl:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)_auto] @2xl:items-start"
            >
              <div className="flex items-center gap-1 text-sm">
                <span className="w-5 shrink-0 text-xs text-muted-foreground">{i + 1}.</span>
                <Input
                  type="number"
                  step={0.1}
                  min={0}
                  max={draft.durationSec}
                  aria-label={`Cảnh ${i + 1} bắt đầu`}
                  className="w-16 px-2"
                  value={sc.startSec}
                  onChange={(e) => setScript(updateScene(script, i, { startSec: num(e.target.value) }))}
                />
                <span>–</span>
                <Input
                  type="number"
                  step={0.1}
                  min={0}
                  max={draft.durationSec}
                  aria-label={`Cảnh ${i + 1} kết thúc`}
                  className="w-16 px-2"
                  value={sc.endSec}
                  onChange={(e) => setScript(updateScene(script, i, { endSec: num(e.target.value) }))}
                />
              </div>
              <Textarea
                rows={3}
                maxLength={VIDEO_SCENE_SHOT_MAX}
                aria-label={`Cảnh ${i + 1}: mô tả`}
                placeholder="Bối cảnh, hành động, góc máy"
                value={sc.shot}
                onChange={(e) => setScript(updateScene(script, i, { shot: e.target.value }))}
              />
              <Textarea
                rows={3}
                maxLength={VIDEO_SCENE_LINE_MAX}
                aria-label={`Cảnh ${i + 1}: lời`}
                placeholder={silent ? 'Video không lời' : 'Lời nói (trống = không lời)'}
                disabled={silent}
                value={sc.line}
                onChange={(e) => setScript(updateScene(script, i, { line: e.target.value }))}
              />
              <div className="flex gap-1 @2xl:flex-col">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Plus size={13} />}
                  aria-label={`Thêm cảnh sau cảnh ${i + 1}`}
                  title="Thêm cảnh sau"
                  disabled={script.scenes.length >= VIDEO_SCENES_MAX}
                  onClick={() => setScript(addSceneAfter(script, i))}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 size={13} />}
                  aria-label={`Xoá cảnh ${i + 1}`}
                  title="Xoá cảnh"
                  disabled={script.scenes.length <= 1}
                  onClick={() => setScript(removeScene(script, i, draft.durationSec))}
                />
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" icon={<RefreshCw size={13} />} onClick={() => setScript(normalizeScript(script, draft.durationSec))}>
            Chia lại thời gian
          </Button>
          {issue && <span className="text-sm text-danger">{issue}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Button variant="ghost" icon={<ArrowLeft size={14} />} onClick={onBack}>
          Brief
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {busy && <span className="text-sm text-muted-foreground">{pendingLabel}</span>}
          {busy ? (
            <Button variant="secondary" icon={<Square size={13} />} onClick={onStop}>
              Dừng
            </Button>
          ) : (
            <>
              <AiLockHint locked={aiLock.locked}>
                <Button variant="secondary" icon={<RotateCcw size={14} />} disabled={aiLock.locked || !!briefIssue(draft)} onClick={onRewrite}>
                  Viết lại kịch bản
                </Button>
              </AiLockHint>
              <AiLockHint locked={aiLock.locked}>
                <Button variant="ai" icon={<ArrowRight size={15} />} disabled={aiLock.locked || !!issue} onClick={() => onNext(script)}>
                  Tiếp: ghép prompt
                </Button>
              </AiLockHint>
            </>
          )}
        </div>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  )
}

/* ---------- Bước 3: Prompt & tạo ---------- */

function PromptStep({
  loggedIn,
  draft,
  setDraft,
  pageIds,
  busy,
  error,
  onReassemble,
  onStop,
}: WizardProps & {
  pageIds: readonly string[]
  busy: boolean
  error: string | null
  /** Có kịch bản (không tự viết) → nút "Ghép lại từ kịch bản". */
  onReassemble: (() => void) | undefined
  onStop: () => void
}) {
  const { aiLock, notify } = useApp()
  const create = useCreateVideoJob()
  const issue = promptIssue(draft.prompt)
  const set = (patch: Partial<StudioDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const scriptProblem = !draft.manual && draft.script ? scriptIssue(draft.script, draft.durationSec) : null
  const stale = promptStale(draft)

  const submit = () =>
    create.mutate(createJobBody(draft, pageIds), {
      onSuccess: () => {
        notify('Đã gửi yêu cầu tạo video — video hiện ở Thư viện khi xong')
        // Giữ khung / thời lượng / giọng cho video kế tiếp; xoá phần còn lại của nháp.
        setDraft((d) => ({ ...EMPTY_DRAFT, aspect: d.aspect, durationSec: d.durationSec, format: d.format, voice: d.voice, music: d.music }))
      },
    })

  return (
    <div className="flex flex-col gap-4">
      {draft.manual && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm text-muted-foreground">
          <span>Tự viết prompt: video tạo đúng prompt bên dưới, không lưu brief / kịch bản.</span>
          <Button size="sm" variant="ghost" onClick={() => set({ manual: false, step: 1 })}>
            Về Brief
          </Button>
        </div>
      )}
      {draft.manual && (
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <Field label="Khung hình">
            <Segmented options={ASPECT_OPTIONS} value={draft.aspect} onChange={(aspect) => set({ aspect })} />
          </Field>
          <Field label="Thời lượng">
            <Segmented options={DURATION_OPTIONS} value={`${draft.durationSec}`} onChange={(d) => set({ durationSec: Number(d) as VideoDuration })} />
          </Field>
        </div>
      )}
      <Field label="Prompt gửi Muse (tiếng Anh)" hint={`${draft.prompt.length}/${VIDEO_PROMPT_MAX} — lời tiếng Việt trong ngoặc kép giữ nguyên văn`}>
        <Textarea
          rows={12}
          maxLength={VIDEO_PROMPT_MAX}
          placeholder="0.0–3.0 s: Close-up of a glass serum bottle on a vanity table, soft morning light…"
          value={draft.prompt}
          onChange={(e) => set({ prompt: e.target.value })}
          className="font-mono text-[13px]"
        />
      </Field>
      {stale && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Brief / kịch bản / ảnh đã đổi sau lần ghép prompt — bấm "Ghép lại từ kịch bản" trước khi tạo video.
        </p>
      )}
      {draft.refs.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Gửi kèm {draft.refs.length} ảnh tham khảo theo thứ tự Image 1…{draft.refs.length}
          {draft.manual ? '' : ' (vai trò như bước Brief)'}.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="flex flex-wrap items-center gap-2">
          {!draft.manual && (
            <Button variant="ghost" icon={<ArrowLeft size={14} />} disabled={!draft.script} onClick={() => set({ step: 2 })}>
              Kịch bản
            </Button>
          )}
          {onReassemble &&
            (busy ? (
              <Button variant="secondary" icon={<Square size={13} />} onClick={onStop}>
                Dừng
              </Button>
            ) : (
              <AiLockHint locked={aiLock.locked}>
                <Button variant="secondary" icon={<RotateCcw size={14} />} disabled={aiLock.locked || !!scriptProblem} onClick={onReassemble}>
                  Ghép lại từ kịch bản
                </Button>
              </AiLockHint>
            ))}
          {busy && <span className="text-sm text-muted-foreground">AI đang ghép prompt…</span>}
        </div>
        <Button
          variant="primary"
          icon={<Clapperboard size={15} />}
          disabled={!loggedIn || !!issue || !!scriptProblem || stale || busy || create.isPending}
          onClick={submit}
        >
          {create.isPending ? 'Đang gửi…' : 'Tạo video'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Muse thường mất vài phút cho một video. Bạn có thể rời màn này, video vẫn được tạo.</p>
      {!loggedIn && <p className="text-sm text-muted-foreground">Đăng nhập Muse ở thẻ bên trên để tạo video.</p>}
      {loggedIn && draft.prompt.trim() && issue && <p className="text-sm text-muted-foreground">{issue}</p>}
      {scriptProblem && <p className="text-sm text-danger">Kịch bản: {scriptProblem}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      {create.error ? <p className="text-sm text-danger">{composerErrorMessage(create.error)}</p> : null}
    </div>
  )
}

/* ---------- Thư viện ---------- */

function LibraryCard({ loggedIn, onReuse }: { loggedIn: boolean; onReuse: (job: VideoJobDto) => void }) {
  const jobs = useVideoJobs()
  const remove = useDeleteVideoJob()
  const recreate = useCreateVideoJob()
  const { notify } = useApp()
  const [confirming, setConfirming] = useState<VideoJobDto | null>(null)
  const [recreating, setRecreating] = useState<string | null>(null)
  const items = jobs.data?.jobs ?? []

  const doRecreate = (job: VideoJobDto) => {
    setRecreating(job.id)
    recreate.mutate(recreateJobBody(job), {
      onSuccess: () => notify('Đã gửi tạo lại video — video mới hiện ở đầu Thư viện'),
    })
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
                canRecreate={loggedIn && !recreate.isPending}
                recreateError={recreating === job.id && recreate.error ? composerErrorMessage(recreate.error) : null}
                onRecreate={() => doRecreate(job)}
                onReuse={() => onReuse(job)}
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

function JobCard({
  job,
  canRecreate,
  recreateError,
  onRecreate,
  onReuse,
  onDelete,
}: {
  job: VideoJobDto
  canRecreate: boolean
  recreateError: string | null
  onRecreate: () => void
  onReuse: () => void
  onDelete: () => void
}) {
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
      {job.script ? <p className="text-sm font-medium">{job.script.title}</p> : null}
      {job.idea ? <p className="line-clamp-2 text-sm">{job.idea}</p> : null}
      <p className="line-clamp-2 text-xs text-muted-foreground" title={job.prompt}>
        {job.prompt}
      </p>
      <span className="text-xs text-muted-foreground">{jobMeta(job)}</span>
      <div className="flex flex-wrap items-center justify-end gap-1">
        {!isActiveJob(job) && (
          <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={!canRecreate} onClick={onRecreate} title="Tạo video mới cùng prompt, ảnh, brief, kịch bản">
            Tạo lại
          </Button>
        )}
        {canReuseScript(job) && (
          <Button size="sm" variant="ghost" icon={<FilePenLine size={13} />} onClick={onReuse} title="Nạp brief + kịch bản vào bước 2 để sửa">
            Dùng lại kịch bản
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} disabled={job.status === 'running'} onClick={onDelete} aria-label="Xoá video">
          Xoá
        </Button>
      </div>
      {recreateError && <p className="text-sm text-danger">{recreateError}</p>}
    </li>
  )
}
