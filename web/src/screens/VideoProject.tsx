// Màn dự án video `/xuong-video/du-an/:id` (Story 10.3). Dự án lưu trên server, làm tiếp lúc nào cũng được.
// - Thanh 6 bước: 1 Brief · 2 Kịch bản · 3 Nhân vật · 4 Storyboard · 5 Video · 6 Hoàn thiện (6 "Sắp có"); dấu đã
//   duyệt / cần làm lại / chưa làm; chỉ mở bước sau khi các bước trước đã duyệt.
// - Lưu tự động (800 ms, "Đang lưu… / Đã lưu"); 409 → tải lại + "Dự án vừa đổi ở nơi khác — đã tải lại". AI đang chạy →
//   mọi ô chỉ đọc (kết quả AI ghi đè bản đang sửa nên không cho sửa song song), có nút "Dừng".
// - Bước 1 Brief (thêm "Mô tả sản phẩm") → "Duyệt & viết cốt truyện". Bước 2: cốt truyện (nhịp, dàn vai ≤ 3, góp ý cho AI,
//   phiên bản) → "Duyệt cốt truyện & viết kịch bản"; kịch bản (mở đầu, bảng cảnh có người nói / trong cảnh / âm tiết từng
//   cảnh, lỗi chặn + cảnh báo, "Đổi số thành chữ", góp ý, phiên bản) → "Duyệt kịch bản". Bước 5 Video: ghép prompt, sửa
//   tay, "Tạo nhanh 1 lần", video của dự án. Bước trước đã đổi → băng vàng "Viết lại" / "Giữ nguyên".
// - Story 10.4: bước 1 chọn "Bộ ảnh sản phẩm" (thư viện, tạo mới ngay tại chỗ), ảnh tham khảo khác chỉ còn sản phẩm /
//   phong cách. Bước 3 "Nhân vật": mỗi vai một thẻ (vai bên trái, nhân vật đã gắn bên phải: chân dung + 4 góc), "Chọn từ
//   thư viện" / "Tạo nhân vật từ vai này" (mở màn nhân vật kèm `?du-an=`), cảnh báo thiếu góc / mô tả khác vai, "Duyệt
//   nhân vật". Bước 5 hiện dải "Ảnh gửi Muse" (thứ tự Image 1…N).
// - Story 10.5: bước 4 "Storyboard" (tuỳ chọn, `components/StoryboardStep.tsx`) — khung đầu từng cảnh; duyệt xong khung cảnh
//   1 là ảnh số 1 gửi Muse. Bước 5 ghi rõ có / chưa có khung mở đầu.
// - Story 10.6: bước 5 chọn cách tạo — "Từng cảnh rồi ghép" (mặc định, `components/SceneClipsStep.tsx`) hoặc "Tạo nhanh 1
//   lần" (mờ khi video > 30 giây). Bước 1 chọn được 45 / 60 giây, kèm câu nhắc khi > 30 giây.
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Circle,
  Clapperboard,
  History,
  ImagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  VIDEO_BENEFITS_MAX,
  VIDEO_CAST_LOOK_MAX,
  VIDEO_CAST_MAX,
  VIDEO_CAST_NAME_MAX,
  VIDEO_CAST_ROLE_MAX,
  VIDEO_CAST_VOICE_MAX,
  VIDEO_CHARACTER_MAX,
  VIDEO_DESCRIPTION_MAX,
  VIDEO_FEEDBACK_MAX,
  VIDEO_IDEA_MAX,
  VIDEO_OFFER_MAX,
  VIDEO_ONE_SHOT_TOO_LONG,
  VIDEO_PRODUCT_NAME_MAX,
  VIDEO_PROMPT_MAX,
  VIDEO_REFERENCE_MAX,
  VIDEO_SCENE_COUNT_HINT,
  VIDEO_SCENE_LINE_MAX,
  VIDEO_SCENE_SHOT_MAX,
  VIDEO_SCENES_MAX,
  VIDEO_SCRIPT_TITLE_MAX,
  VIDEO_STORY_BEAT_MAX,
  VIDEO_STORY_BEATS_MAX,
  VIDEO_STORY_LOGLINE_MAX,
  VIDEO_STORY_TITLE_MAX,
  VIDEO_VOICE_NOTE,
  normalizeScript,
  scriptIssues,
  scriptSyllables,
  speechBudget,
  spellScriptNumbers,
  VIDEO_CHARACTER_ANGLE_LABEL,
  VIDEO_PRODUCT_ANGLE_LABEL,
  VIDEO_PRODUCT_ANGLES,
  type StudioCharacterDto,
  type VideoCastKey,
  type VideoCastMemberDraft,
  type VideoDuration,
  type VideoFormat,
  type VideoProjectDto,
  type VideoReferenceRole,
  type VideoScriptDraft,
  type VideoSpeaker,
  type VideoStoryDraft,
  type VideoVersionSource,
} from '@ottm/shared'
import { AiLockHint } from '../components/AiLockHint'
import { Content } from '../components/AppShell'
import { ScreenSkeleton } from '../components/Skeleton'
import { CharacterPickerDialog, CharacterThumbs, ProductSetDialog, StudioImageTile } from '../components/StudioLibraryParts'
import { SceneClipsStep } from '../components/SceneClipsStep'
import { StoryboardStep } from '../components/StoryboardStep'
import { JobCard } from '../components/VideoJobCard'
import { Button, Card, CardHeader, Chip, EmptyState, Field, Input, PageHeader, Segmented, Select, Switch, Textarea, cn } from '../components/ui'
import { isApiError } from '../lib/api'
import { useApp } from '../lib/app-context'
import { IMAGE_ACCEPT, composerErrorMessage, imageFileIssue, useUploadPostImage } from '../lib/composer'
import {
  ASPECT_OPTIONS,
  DURATION_OPTIONS,
  FORMAT_OPTIONS,
  PROJECT_ROLE_OPTIONS,
  ROLE_OPTIONS,
  VOICE_OPTIONS,
  canAddReference,
  clearLegacyDraft,
  oneShotAllowed,
  promptIssue,
  recreateJobBody,
  shortTime,
  useCreateVideoJob,
  useStudioStatus,
  useVideoJobs,
} from '../lib/studio'
import {
  PROJECT_BAR,
  VERSION_SOURCE_LABEL,
  addBeat,
  addBriefRef,
  addCast,
  addSceneAfter,
  canOpenTab,
  castLabel,
  emptyScript,
  emptyStory,
  hookPick,
  initialTab,
  museFrameNote,
  parseSecondsInput,
  removeBeat,
  removeBriefRef,
  removeCast,
  removeScene,
  sceneSpeech,
  selectedHook,
  setBriefRefRole,
  setSceneSpeaker,
  speakerOptions,
  stepMarks,
  toggleOnScreen,
  updateBeat,
  updateCast,
  updateScene,
  useProjectEditor,
  withLink,
  type ProjectTab,
  type StepMark,
} from '../lib/studio-project'
import {
  LIBRARY_PATH,
  characterFromRole,
  characterPath,
  lookDiffers,
  missingAngles,
  useCreateCharacter,
  useStudioCharacters,
  useStudioProductSets,
} from '../lib/studio-library'

type Editor = ReturnType<typeof useProjectEditor>

export default function VideoProject() {
  const { id = '' } = useParams()
  const { notify } = useApp()
  const editor = useProjectEditor(id, notify)
  const { project, edit, query } = editor
  // Chưa chọn bước → mở bước đầu tiên chưa xong.
  const [picked, setTab] = useState<ProjectTab | null>(null)
  const tab = picked ?? (project ? initialTab(project) : null)
  useEffect(() => clearLegacyDraft(typeof sessionStorage === 'undefined' ? undefined : sessionStorage), [])

  if (query.isError && !project) {
    const gone = isApiError(query.error) && (query.error.code === 'NOT_FOUND' || query.error.code === 'VALIDATION_FAILED')
    return (
      <Content>
        <EmptyState
          title={gone ? 'Dự án không còn' : 'Chưa tải được dự án'}
          action={
            <Link to="/xuong-video" className="text-sm font-medium text-primary hover:underline">
              Về Xưởng video
            </Link>
          }
        >
          {gone ? 'Dự án đã bị xoá hoặc đường dẫn không đúng.' : composerErrorMessage(query.error)}
        </EmptyState>
      </Content>
    )
  }
  if (!project || !edit || tab === null) return <ScreenSkeleton label="Đang tải dự án…" />

  const marks = stepMarks(project)
  const current = canOpenTab(project, tab) ? tab : initialTab(project)

  return (
    <Content>
      <PageHeader
        breadcrumb={
          <Link to="/xuong-video" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft size={13} /> Xưởng video
          </Link>
        }
        title={project.title}
        subtitle={<SaveIndicator editor={editor} />}
      />
      <StepBar project={project} marks={marks} current={current} onPick={setTab} />
      <div className="mt-6 flex min-w-0 flex-col gap-6">
        {current === 'brief' && <BriefTab editor={editor} project={project} onNext={() => setTab('script')} />}
        {current === 'script' && <ScriptTab editor={editor} project={project} onNext={() => setTab('characters')} />}
        {current === 'characters' && <CharactersTab editor={editor} project={project} onNext={() => setTab('storyboard')} />}
        {current === 'storyboard' && <StoryboardStep editor={editor} project={project} onNext={() => setTab('video')} />}
        {current === 'video' && <VideoTab editor={editor} project={project} />}
      </div>
    </Content>
  )
}

function SaveIndicator({ editor }: { editor: Editor }) {
  const { saveState, saveError, project } = editor
  const text =
    saveState === 'pending' || saveState === 'saving'
      ? 'Đang lưu…'
      : saveState === 'error'
        ? `Chưa lưu được: ${saveError ?? 'thử sửa lại'}`
        : `Đã lưu${project ? ` · ${shortTime(project.updatedAt)}` : ''}`
  return <span className={cn('text-sm', saveState === 'error' ? 'text-danger' : 'text-muted-foreground')}>{text}</span>
}

/* ---------- Thanh 6 bước ---------- */

const MARK_ICON: Record<StepMark, ReactNode> = {
  done: <Check size={13} className="text-success" aria-label="đã duyệt" />,
  redo: <AlertTriangle size={13} className="text-amber-600" aria-label="cần làm lại" />,
  todo: <Circle size={11} className="text-muted-foreground" aria-label="chưa làm" />,
}

function StepBar({
  project,
  marks,
  current,
  onPick,
}: {
  project: VideoProjectDto
  marks: Record<ProjectTab, StepMark>
  current: ProjectTab
  onPick: (tab: ProjectTab) => void
}) {
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[13px]" aria-label="Các bước làm video">
      {PROJECT_BAR.map((s, i) => {
        const tab = s.tab
        const open = tab !== null && canOpenTab(project, tab)
        return (
          <li key={s.n} className="flex items-center gap-1">
            {i > 0 && <span className="px-0.5 text-muted-foreground">·</span>}
            <button
              type="button"
              disabled={!open}
              aria-current={tab === current ? 'step' : undefined}
              onClick={() => tab && onPick(tab)}
              title={tab === null ? 'Sắp có' : open ? undefined : 'Duyệt các bước trước để mở'}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium disabled:cursor-not-allowed',
                tab === current ? 'bg-primary-soft text-primary-hover' : 'text-muted-foreground hover:text-foreground',
                tab === null ? 'opacity-50' : !open && 'opacity-60',
              )}
            >
              {tab ? MARK_ICON[marks[tab]] : null}
              {s.n} {s.label}
              {tab === null && <span className="text-[11px] font-normal">Sắp có</span>}
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/* ---------- Phần dùng chung ---------- */

/** Ô sửa của dự án: chỉ đọc khi AI / thao tác đang chạy (fieldset `disabled` khoá mọi ô + nút bên trong). */
function Editable({ editor, children, className }: { editor: Editor; children: ReactNode; className?: string }) {
  return (
    <fieldset disabled={editor.busy !== null} className={cn('m-0 flex min-w-0 flex-col gap-4 border-0 p-0', className)}>
      {children}
    </fieldset>
  )
}

const AI_LABEL = { story: 'AI đang viết cốt truyện…', script: 'AI đang viết kịch bản…', prompt: 'AI đang ghép prompt…' } as const

/** Dòng trạng thái AI + nút "Dừng" (huỷ request thật). */
function AiBusy({ editor, kind: only }: { editor: Editor; kind?: 'story' | 'script' | 'prompt' }) {
  const kind = editor.busy
  if (kind !== 'story' && kind !== 'script' && kind !== 'prompt') return null
  if (only && kind !== only) return null
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md bg-violet-50 px-3 py-2 text-sm text-violet-800">
      <Sparkles size={14} />
      <span>{AI_LABEL[kind]}</span>
      <Button size="sm" variant="secondary" icon={<Square size={12} />} onClick={editor.stop}>
        Dừng
      </Button>
    </div>
  )
}

function ActionErrors({ editor }: { editor: Editor }) {
  if (!editor.actionError) return null
  return (
    <ul className="flex flex-col gap-1 rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
      {editor.actionError.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  )
}

/** Băng vàng "Bước trước đã đổi": Viết lại (AI) / Giữ nguyên (`keep`). */
function StaleBanner({ text, editor, onRewrite, onKeep }: { text: string; editor: Editor; onRewrite: () => void; onKeep: () => void }) {
  const { aiLock } = useApp()
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <span className="inline-flex items-center gap-2">
        <AlertTriangle size={14} /> Bước trước đã đổi — {text}
      </span>
      <div className="flex flex-wrap gap-2">
        <AiLockHint locked={aiLock.locked}>
          <Button size="sm" variant="ai" disabled={aiLock.locked || editor.busy !== null} onClick={onRewrite}>
            Viết lại
          </Button>
        </AiLockHint>
        <Button size="sm" disabled={editor.busy !== null} onClick={onKeep}>
          Giữ nguyên
        </Button>
      </div>
    </div>
  )
}

/** Ô góp ý cho AI + "AI sửa theo góp ý" + "Viết lại từ đầu". */
function FeedbackBox({ editor, kind }: { editor: Editor; kind: 'story' | 'script' }) {
  const { aiLock } = useApp()
  const [feedback, setFeedback] = useState('')
  const busy = editor.busy !== null
  const revise = async () => {
    if (await editor.ai(kind, feedback)) setFeedback('')
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-slate-50/60 p-3">
      <Field label="Góp ý cho AI" hint={`${feedback.length}/${VIDEO_FEEDBACK_MAX} — AI chỉ sửa đúng điều bạn góp ý, giữ nguyên phần còn lại`}>
        <Textarea
          rows={2}
          maxLength={VIDEO_FEEDBACK_MAX}
          disabled={busy}
          placeholder={kind === 'story' ? 'Vd: cho nhân vật là nam 30 tuổi, thêm cảnh bạn trai khen' : 'Vd: cảnh 2 nói ngắn lại, cảnh cuối nhắc ưu đãi rõ hơn'}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap justify-end gap-2">
        <AiLockHint locked={aiLock.locked}>
          <Button size="sm" icon={<RotateCcw size={13} />} disabled={aiLock.locked || busy} onClick={() => void editor.ai(kind)}>
            Viết lại từ đầu
          </Button>
        </AiLockHint>
        <AiLockHint locked={aiLock.locked}>
          <Button size="sm" variant="ai" disabled={aiLock.locked || busy || !feedback.trim()} onClick={() => void revise()}>
            AI sửa theo góp ý
          </Button>
        </AiLockHint>
      </div>
    </div>
  )
}

/** Danh sách phiên bản (mới nhất trước) + "Dùng bản này". */
function Versions({
  editor,
  kind,
  versions,
}: {
  editor: Editor
  kind: 'story' | 'script'
  versions: readonly { id: string; at: string; source: VideoVersionSource; feedback: string; content: { title: string } }[]
}) {
  const [open, setOpen] = useState(false)
  if (!versions.length) return null
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" variant="ghost" className="self-start" icon={<History size={13} />} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Phiên bản ({versions.length})
      </Button>
      {open && (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{v.content.title || '(chưa có tiêu đề)'}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {VERSION_SOURCE_LABEL[v.source]} · {shortTime(v.at)}
                  {v.feedback ? ` · góp ý: “${v.feedback}”` : ''}
                </span>
              </span>
              <Button size="sm" disabled={editor.busy !== null} onClick={() => void editor.restore(kind, v.id)}>
                Dùng bản này
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Ô giây: giữ chuỗi người gõ tới khi rời ô (rỗng / sai → giữ số cũ). */
function SecondsInput({ value, label, onCommit }: { value: number; label: string; onCommit: (n: number) => void }) {
  const [raw, setRaw] = useState<string | null>(null)
  return (
    <Input
      inputMode="decimal"
      aria-label={label}
      className="w-16 px-2"
      value={raw ?? String(value)}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={() => {
        if (raw !== null) {
          const n = parseSecondsInput(raw, value)
          if (n !== value) onCommit(n)
        }
        setRaw(null)
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

/* ---------- Bước 1: Brief ---------- */

function BriefTab({ editor, project, onNext }: { editor: Editor; project: VideoProjectDto; onNext: () => void }) {
  const { aiLock } = useApp()
  const brief = editor.edit!.brief
  const upload = useUploadPostImage()
  const [uploaded, setUploaded] = useState<Record<string, string>>({})
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const set = (patch: Partial<typeof brief>) => editor.update('brief', (b) => ({ ...b, ...patch }))
  const urls = new Map<string, string | null>(project.references.map((r) => [r.assetId, r.url]))
  const [minScenes, maxScenes] = VIDEO_SCENE_COUNT_HINT[brief.durationSec]
  const ready = brief.productName.trim() !== '' && brief.idea.trim() !== ''

  const onFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    setUploadError(null)
    let count = brief.references.length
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
        setUploaded((u) => ({ ...u, [asset.id]: asset.url }))
        editor.update('brief', (b) => addBriefRef(b, asset.id))
      } catch (err) {
        setUploadError(composerErrorMessage(err))
      }
    }
  }

  const approve = async () => {
    const res = await editor.approve('brief')
    if (!res) return
    onNext()
    // AI khoá (chưa có khoá / hết hạn mức) → chỉ duyệt; bước 2 có "Tự viết".
    if (res.story === null && !aiLock.locked) await editor.ai('story')
  }

  return (
    <Card>
      <CardHeader title="1 · Brief" subtitle="Sản phẩm, ý tưởng và cách kể — AI dựa vào đây để viết cốt truyện" action={project.approved.brief ? <Chip tone="success">Đã duyệt</Chip> : null} />
      <div className="flex flex-col gap-4 p-4 pt-0">
        <Editable editor={editor}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Tên sản phẩm" hint={`${brief.productName.length}/${VIDEO_PRODUCT_NAME_MAX}`}>
              <Input maxLength={VIDEO_PRODUCT_NAME_MAX} placeholder="Vd: Serum B5 phục hồi" value={brief.productName} onChange={(e) => set({ productName: e.target.value })} />
            </Field>
            <Field label="Kiểu video">
              <Select options={FORMAT_OPTIONS} value={brief.format} onChange={(e) => set({ format: e.target.value as VideoFormat })} />
            </Field>
          </div>
          <Field label="Thông điệp / ý tưởng" hint={`${brief.idea.length}/${VIDEO_IDEA_MAX}`}>
            <Textarea
              rows={3}
              maxLength={VIDEO_IDEA_MAX}
              placeholder="Vd: Da khô căng sau một đêm ngủ điều hoà — thoa serum là dịu ngay, đi làm tự tin"
              value={brief.idea}
              onChange={(e) => set({ idea: e.target.value })}
            />
          </Field>
          <Field label="Mô tả sản phẩm (tuỳ chọn)" hint={`Dung tích, thành phần, cách dùng… · ${brief.description.length}/${VIDEO_DESCRIPTION_MAX}`}>
            <Textarea
              rows={3}
              maxLength={VIDEO_DESCRIPTION_MAX}
              placeholder="Vd: Chai 30 ml, chiết xuất rau má + B5, thoa sáng tối sau bước làm sạch"
              value={brief.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Lợi ích chính (tuỳ chọn)" hint={`2–3 ý, cách nhau dấu phẩy · ${brief.benefits.length}/${VIDEO_BENEFITS_MAX}`}>
              <Input maxLength={VIDEO_BENEFITS_MAX} placeholder="Thấm nhanh, không bết, dịu da" value={brief.benefits} onChange={(e) => set({ benefits: e.target.value })} />
            </Field>
            <Field label="Ưu đãi (tuỳ chọn)" hint="Cảnh cuối dùng đúng ưu đãi này">
              <Input maxLength={VIDEO_OFFER_MAX} placeholder="Giảm 20% tuần này" value={brief.offer} onChange={(e) => set({ offer: e.target.value })} />
            </Field>
          </div>
          <Field label="Gợi ý nhân vật (tuỳ chọn)" hint="AI dùng làm vai chính. Trống = AI tự đề xuất theo kiểu video.">
            <Textarea
              rows={2}
              maxLength={VIDEO_CHARACTER_MAX}
              placeholder="Vd: Cô gái khoảng 25 tuổi, tóc ngang vai, áo len trắng, trang điểm nhẹ"
              value={brief.character}
              onChange={(e) => set({ character: e.target.value })}
            />
          </Field>
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <Field label="Giọng" hint={VIDEO_VOICE_NOTE}>
              <Segmented options={VOICE_OPTIONS} value={brief.voice} onChange={(voice) => set({ voice })} />
            </Field>
            <Field label="Nhạc nền">
              <div className="flex h-9 items-center gap-2 text-sm">
                <Switch checked={brief.music} onChange={(music) => set({ music })} label="Nhạc nền" disabled={editor.busy !== null} />
                <span className="text-muted-foreground">{brief.music ? 'Có' : 'Không nhạc'}</span>
              </div>
            </Field>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <Field label="Khung hình">
              <Segmented options={ASPECT_OPTIONS} value={brief.aspect} onChange={(aspect) => set({ aspect })} />
            </Field>
            <Field
              label="Thời lượng"
              hint={`Gợi ý ${minScenes === maxScenes ? minScenes : `${minScenes}–${maxScenes}`} cảnh, mỗi cảnh 6–8 giây${
                oneShotAllowed(brief.durationSec) ? '' : ' · video dài hơn 30 giây tạo theo từng cảnh rồi ghép'
              }`}
            >
              <Segmented options={DURATION_OPTIONS} value={`${brief.durationSec}`} onChange={(d) => set({ durationSec: Number(d) as VideoDuration })} />
            </Field>
          </div>
          <ProductSetPicker editor={editor} />
          <Field label={`Ảnh tham khảo khác (tối đa ${VIDEO_REFERENCE_MAX})`} hint="Ảnh sản phẩm thêm hoặc ảnh phong cách. Nhân vật chọn ở bước 3 từ thư viện.">
            <div className="flex flex-wrap items-start gap-3">
              {brief.references.map((r, i) => {
                const url = uploaded[r.assetId] ?? urls.get(r.assetId) ?? null
                return (
                  <div key={r.assetId} className="flex w-24 flex-col gap-1">
                    <div className="relative h-24 w-24 overflow-hidden rounded-md border border-border bg-slate-50">
                      {url ? (
                        <img src={url} alt={`Ảnh ${i + 1}`} className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full items-center justify-center px-1 text-center text-[11px] text-muted-foreground">Ảnh đã bị xoá</span>
                      )}
                      <span className="absolute left-1 top-1 rounded bg-white/90 px-1 text-[11px] font-medium">{i + 1}</span>
                      <button
                        type="button"
                        aria-label="Bỏ ảnh"
                        className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-muted-foreground shadow hover:text-danger"
                        onClick={() => editor.update('brief', (b) => removeBriefRef(b, r.assetId))}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <Select
                      aria-label={`Vai trò ảnh ${i + 1}`}
                      options={r.role === 'character' ? ROLE_OPTIONS : PROJECT_ROLE_OPTIONS}
                      value={r.role}
                      className="h-8 px-2 text-xs"
                      onChange={(e) => editor.update('brief', (b) => setBriefRefRole(b, i, e.target.value as VideoReferenceRole))}
                    />
                    {r.role === 'character' && <span className="text-[11px] leading-tight text-amber-700">Dùng thư viện nhân vật ở bước 3</span>}
                  </div>
                )
              })}
              {canAddReference(brief.references.length) && (
                <Button icon={<ImagePlus size={15} />} disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
                  {upload.isPending ? 'Đang tải…' : 'Thêm ảnh'}
                </Button>
              )}
              <input ref={fileInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={(e) => void onFiles(e)} />
            </div>
            {uploadError && <p className="mt-1 text-sm text-danger">{uploadError}</p>}
          </Field>
        </Editable>
        <AiBusy editor={editor} />
        <ActionErrors editor={editor} />
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          {!ready && <span className="text-sm text-muted-foreground">Nhập tên sản phẩm và thông điệp để duyệt</span>}
          <Button variant="ai" disabled={!ready || editor.busy !== null || upload.isPending} onClick={() => void approve()}>
            {project.story === null && !aiLock.locked ? 'Duyệt & viết cốt truyện' : 'Duyệt brief'}
          </Button>
        </div>
      </div>
    </Card>
  )
}

/** Story 10.4: "Bộ ảnh sản phẩm" của brief (thư viện) — chọn bộ có sẵn hoặc tạo bộ mới (tự chọn). */
function ProductSetPicker({ editor }: { editor: Editor }) {
  const sets = useStudioProductSets()
  const [creating, setCreating] = useState(false)
  const selected = editor.edit!.brief.productSetId
  const list = sets.data?.productSets ?? []
  const chosen = list.find((s) => s.id === selected) ?? null
  const choose = (productSetId: string | null) => editor.update('brief', (b) => ({ ...b, productSetId }))
  const options = [{ value: '', label: '— Không dùng bộ ảnh —' }, ...list.map((s) => ({ value: s.id, label: s.name }))]
  return (
    <Field label="Bộ ảnh sản phẩm" hint="Ảnh chụp thật (mặt trước, mặt bên, cận nhãn) — Muse giữ đúng nhãn và logo. Gửi trước mọi ảnh khác.">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Bộ ảnh sản phẩm"
            options={options}
            value={chosen ? chosen.id : ''}
            className="w-auto min-w-0 max-w-full sm:min-w-[260px]"
            onChange={(e) => choose(e.target.value || null)}
          />
          <Button icon={<Plus size={14} />} onClick={() => setCreating(true)}>
            Bộ ảnh mới
          </Button>
          <Link to={LIBRARY_PATH} className="text-sm text-primary hover:underline">
            Quản lý thư viện
          </Link>
        </div>
        {selected && !chosen && sets.isSuccess && <p className="text-sm text-danger">Bộ ảnh sản phẩm đã bị xoá — chọn bộ khác hoặc bỏ chọn.</p>}
        {chosen && (
          <div className="flex flex-wrap gap-2">
            {VIDEO_PRODUCT_ANGLES.map((a) => (
              <div key={a} className="flex flex-col gap-1">
                <StudioImageTile image={chosen.images[a]} label={VIDEO_PRODUCT_ANGLE_LABEL[a]} className="h-16 w-16" empty="—" />
                <span className="text-[11px] text-muted-foreground">{VIDEO_PRODUCT_ANGLE_LABEL[a]}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <ProductSetDialog open={creating} editing={null} onClose={() => setCreating(false)} onSaved={(set) => choose(set.id)} />
    </Field>
  )
}

/* ---------- Bước 2: Kịch bản (cốt truyện + kịch bản) ---------- */

function ScriptTab({ editor, project, onNext }: { editor: Editor; project: VideoProjectDto; onNext: () => void }) {
  return (
    <>
      <StoryCard editor={editor} project={project} />
      {(project.approved.story || project.script !== null) && <ScriptCard editor={editor} project={project} onNext={onNext} />}
      <ActionErrors editor={editor} />
    </>
  )
}

function StoryCard({ editor, project }: { editor: Editor; project: VideoProjectDto }) {
  const { aiLock } = useApp()
  const story = editor.edit!.story
  const setStory = (fn: (s: VideoStoryDraft) => VideoStoryDraft) => editor.update('story', (s) => (s ? fn(s) : s))
  const removeMember = (index: number) => {
    const edit = editor.edit!
    if (!edit.story) return
    const next = removeCast(edit.story, edit.script, index)
    editor.change('story', next.story)
    if (edit.script) editor.change('script', next.script)
  }
  const approve = async () => {
    const res = await editor.approve('story')
    if (res && res.script === null && !aiLock.locked) await editor.ai('script')
  }

  return (
    <Card>
      <CardHeader
        title="2a · Cốt truyện"
        subtitle="Tiêu đề, ý chính, các nhịp truyện và dàn vai (tối đa 3 người) — sửa tay hoặc góp ý cho AI nhiều vòng"
        action={project.approved.story ? <Chip tone="success">Đã duyệt</Chip> : null}
      />
      <div className="flex flex-col gap-4 p-4 pt-0">
        {project.stale.story && (
          <StaleBanner
            text="brief đã đổi sau khi viết cốt truyện."
            editor={editor}
            onRewrite={() => void editor.ai('story')}
            onKeep={() => void editor.keep('story')}
          />
        )}
        {story === null ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-3 text-sm">
            <span className="text-muted-foreground">Chưa có cốt truyện.</span>
            <div className="flex flex-wrap gap-2">
              <Button disabled={editor.busy !== null} onClick={() => editor.change('story', emptyStory())}>
                Tự viết
              </Button>
              <AiLockHint locked={aiLock.locked}>
                <Button variant="ai" disabled={aiLock.locked || editor.busy !== null} onClick={() => void editor.ai('story')}>
                  AI viết cốt truyện
                </Button>
              </AiLockHint>
            </div>
          </div>
        ) : (
          <>
            <Editable editor={editor}>
              <Field label="Tiêu đề" hint={`${story.title.length}/${VIDEO_STORY_TITLE_MAX}`}>
                <Input maxLength={VIDEO_STORY_TITLE_MAX} value={story.title} onChange={(e) => setStory((s) => ({ ...s, title: e.target.value }))} />
              </Field>
              <Field label="Ý chính" hint={`Một câu tóm tắt · ${story.logline.length}/${VIDEO_STORY_LOGLINE_MAX}`}>
                <Textarea rows={2} maxLength={VIDEO_STORY_LOGLINE_MAX} value={story.logline} onChange={(e) => setStory((s) => ({ ...s, logline: e.target.value }))} />
              </Field>
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className="mb-1.5 text-[13px] font-medium">Các nhịp truyện ({story.beats.length}/{VIDEO_STORY_BEATS_MAX})</legend>
                {story.beats.map((beat, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <span className="mt-2 w-5 shrink-0 text-xs text-muted-foreground">{i + 1}.</span>
                    <Input
                      aria-label={`Nhịp ${i + 1}`}
                      maxLength={VIDEO_STORY_BEAT_MAX}
                      className="min-w-0 flex-1"
                      value={beat}
                      onChange={(e) => setStory((s) => updateBeat(s, i, e.target.value))}
                    />
                    <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={`Xoá nhịp ${i + 1}`} onClick={() => setStory((s) => removeBeat(s, i))} />
                  </div>
                ))}
                <Button size="sm" className="self-start" icon={<Plus size={13} />} disabled={story.beats.length >= VIDEO_STORY_BEATS_MAX} onClick={() => setStory(addBeat)}>
                  Thêm nhịp
                </Button>
              </fieldset>
              <div className="@container flex flex-col gap-2">
                <span className="text-[13px] font-medium">Dàn vai ({story.cast.length}/{VIDEO_CAST_MAX})</span>
                {story.cast.length === 0 && <p className="text-sm text-muted-foreground">Không có người trong video (chỉ sản phẩm / bàn tay).</p>}
                <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3">
                  {story.cast.map((c, i) => (
                    <div key={c.key} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-muted-foreground">Vai {i + 1}</span>
                        <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={`Xoá vai ${i + 1}`} onClick={() => removeMember(i)} />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Tên">
                          <Input maxLength={VIDEO_CAST_NAME_MAX} placeholder="Lan" value={c.name} onChange={(e) => setStory((s) => updateCast(s, i, { name: e.target.value }))} />
                        </Field>
                        <Field label="Vai">
                          <Input maxLength={VIDEO_CAST_ROLE_MAX} placeholder="khách hàng" value={c.role} onChange={(e) => setStory((s) => updateCast(s, i, { role: e.target.value }))} />
                        </Field>
                      </div>
                      <Field label="Ngoại hình">
                        <Textarea
                          rows={2}
                          maxLength={VIDEO_CAST_LOOK_MAX}
                          placeholder="Tuổi, dáng, tóc, trang phục, màu sắc"
                          value={c.look}
                          onChange={(e) => setStory((s) => updateCast(s, i, { look: e.target.value }))}
                        />
                      </Field>
                      <Field label="Giọng">
                        <Input
                          maxLength={VIDEO_CAST_VOICE_MAX}
                          placeholder="nữ, 25 tuổi, giọng miền Nam"
                          value={c.voice}
                          onChange={(e) => setStory((s) => updateCast(s, i, { voice: e.target.value }))}
                        />
                      </Field>
                    </div>
                  ))}
                </div>
                <Button size="sm" className="self-start" icon={<Plus size={13} />} disabled={story.cast.length >= VIDEO_CAST_MAX} onClick={() => setStory(addCast)}>
                  Thêm vai
                </Button>
              </div>
            </Editable>
            <FeedbackBox editor={editor} kind="story" />
            <Versions editor={editor} kind="story" versions={project.storyVersions} />
          </>
        )}
        <AiBusy editor={editor} kind="story" />
        {story !== null && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
            <Button variant="ai" disabled={editor.busy !== null || project.stale.story} onClick={() => void approve()}>
              {project.script === null && !aiLock.locked ? 'Duyệt cốt truyện & viết kịch bản' : 'Duyệt cốt truyện'}
            </Button>
          </div>
        )}
      </div>
    </Card>
  )
}

function ScriptCard({ editor, project, onNext }: { editor: Editor; project: VideoProjectDto; onNext: () => void }) {
  const { aiLock } = useApp()
  const { brief, story, script } = editor.edit!
  const cast = story?.cast ?? []
  const setScript = (fn: (s: VideoScriptDraft) => VideoScriptDraft) => editor.update('script', (s) => (s ? fn(s) : s))
  const approve = async () => {
    if (await editor.approve('script')) onNext()
  }

  return (
    <Card>
      <CardHeader
        title="2b · Kịch bản"
        subtitle="Mỗi cảnh 4–8 giây, tối đa một người nói; số, giá, đơn vị viết bằng chữ"
        action={project.approved.script ? <Chip tone="success">Đã duyệt</Chip> : null}
      />
      <div className="flex flex-col gap-4 p-4 pt-0">
        {project.stale.script && (
          <StaleBanner
            text="brief hoặc cốt truyện đã đổi sau khi viết kịch bản."
            editor={editor}
            onRewrite={() => void editor.ai('script')}
            onKeep={() => void editor.keep('script')}
          />
        )}
        {script === null ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-3 text-sm">
            <span className="text-muted-foreground">Chưa có kịch bản.</span>
            <div className="flex flex-wrap gap-2">
              <Button disabled={editor.busy !== null} onClick={() => editor.change('script', emptyScript(brief.durationSec))}>
                Tự viết
              </Button>
              <AiLockHint locked={aiLock.locked}>
                <Button variant="ai" disabled={aiLock.locked || editor.busy !== null || !project.approved.story} onClick={() => void editor.ai('script')}>
                  AI viết kịch bản
                </Button>
              </AiLockHint>
            </div>
          </div>
        ) : (
          <ScriptEditor editor={editor} script={script} setScript={setScript} cast={cast} />
        )}
        {script !== null && (
          <>
            <FeedbackBox editor={editor} kind="script" />
            <Versions editor={editor} kind="script" versions={project.scriptVersions} />
          </>
        )}
        <AiBusy editor={editor} kind="script" />
        {script !== null && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
            {!project.approved.story && <span className="text-sm text-muted-foreground">Duyệt cốt truyện trước</span>}
            <Button
              variant="primary"
              icon={<Check size={14} />}
              disabled={editor.busy !== null || !project.approved.story || project.stale.script || scriptIssues(brief, story, script).blocking.length > 0}
              onClick={() => void approve()}
            >
              Duyệt kịch bản
            </Button>
          </div>
        )}
      </div>
    </Card>
  )
}

function ScriptEditor({
  editor,
  script,
  setScript,
  cast,
}: {
  editor: Editor
  script: VideoScriptDraft
  setScript: (fn: (s: VideoScriptDraft) => VideoScriptDraft) => void
  cast: VideoStoryDraft['cast']
}) {
  const { brief, story } = editor.edit!
  const hook = selectedHook(script)
  const issues = scriptIssues(brief, story, script)
  const used = scriptSyllables(script)
  const budget = speechBudget(brief.durationSec)
  const silent = brief.voice === 'none'
  const speakers = speakerOptions(brief.voice, cast)

  return (
    <Editable editor={editor}>
      <Field label="Tiêu đề" hint={`${script.title.length}/${VIDEO_SCRIPT_TITLE_MAX}`}>
        <Input maxLength={VIDEO_SCRIPT_TITLE_MAX} value={script.title} onChange={(e) => setScript((s) => ({ ...s, title: e.target.value }))} />
      </Field>
      {script.hookOptions.length > 0 && (
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1.5 text-[13px] font-medium">Cảnh mở đầu — chọn 1</legend>
          {script.hookOptions.map((h, i) => (
            <label
              key={i}
              className={cn('flex cursor-pointer gap-2 rounded-md border p-2 text-sm', hook === i ? 'border-primary bg-primary-soft/40' : 'border-border hover:bg-slate-50')}
            >
              <input type="radio" name="hook" className="mt-1" checked={hook === i} onChange={() => setScript((s) => hookPick(s, i))} />
              <span className="min-w-0">
                <span className="block">{h.shot}</span>
                {h.line && (
                  <span className="block text-muted-foreground">
                    {h.speaker ? `${castLabel(cast, h.speaker)}: ` : ''}“{h.line}”
                  </span>
                )}
              </span>
            </label>
          ))}
          {hook < 0 && <p className="text-xs text-muted-foreground">Cảnh 1 đã sửa tay — chọn lại một phương án sẽ thay mô tả và lời của cảnh 1.</p>}
        </fieldset>
      )}
      <div className="@container">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-medium">
            Các cảnh ({script.scenes.length}/{VIDEO_SCENES_MAX})
          </span>
          <span className={cn('text-xs', used > budget ? 'font-medium text-amber-700' : 'text-muted-foreground')}>
            Tổng lời: {used} / {budget} âm tiết
          </span>
        </div>
        <ol className="flex flex-col gap-2">
          {script.scenes.map((sc, i) => {
            const speech = sceneSpeech(sc)
            return (
              <li key={i} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-5 shrink-0 text-xs text-muted-foreground">{i + 1}.</span>
                  <SecondsInput value={sc.startSec} label={`Cảnh ${i + 1} bắt đầu`} onCommit={(n) => setScript((s) => updateScene(s, i, { startSec: n }))} />
                  <span>–</span>
                  <SecondsInput value={sc.endSec} label={`Cảnh ${i + 1} kết thúc`} onCommit={(n) => setScript((s) => updateScene(s, i, { endSec: n }))} />
                  <span className="text-xs text-muted-foreground">giây</span>
                  {brief.voice === 'dialogue' ? (
                    <Select
                      aria-label={`Cảnh ${i + 1}: người nói`}
                      options={speakers.map((o) => ({ value: o.value, label: o.label }))}
                      value={sc.speaker}
                      className="h-9 w-36"
                      onChange={(e) => setScript((s) => setSceneSpeaker(s, i, e.target.value as VideoSpeaker))}
                    />
                  ) : (
                    <span className="rounded bg-slate-100 px-2 py-1 text-xs text-muted-foreground">{speakers[0]!.label}</span>
                  )}
                  {cast.length > 0 && (
                    <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                      Trong cảnh:
                      {cast.map((c) => {
                        const on = sc.onScreen.includes(c.key)
                        return (
                          <button
                            key={c.key}
                            type="button"
                            aria-pressed={on}
                            title={sc.speaker === c.key ? 'Người nói luôn có trong cảnh' : undefined}
                            onClick={() => setScript((s) => toggleOnScreen(s, i, c.key))}
                            className={cn(
                              'rounded-full border px-2 py-0.5 font-medium',
                              on ? 'border-primary bg-primary-soft text-primary-hover' : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {castLabel(cast, c.key)}
                          </button>
                        )
                      })}
                    </span>
                  )}
                  <span className="ml-auto flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Plus size={13} />}
                      aria-label={`Thêm cảnh sau cảnh ${i + 1}`}
                      title="Thêm cảnh sau"
                      disabled={script.scenes.length >= VIDEO_SCENES_MAX}
                      onClick={() => setScript((s) => addSceneAfter(s, i))}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={13} />}
                      aria-label={`Xoá cảnh ${i + 1}`}
                      title="Xoá cảnh"
                      disabled={script.scenes.length <= 1}
                      onClick={() => setScript((s) => removeScene(s, i, brief.durationSec))}
                    />
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2">
                  <Textarea
                    rows={3}
                    maxLength={VIDEO_SCENE_SHOT_MAX}
                    aria-label={`Cảnh ${i + 1}: mô tả`}
                    placeholder="Bối cảnh, hành động, góc máy"
                    value={sc.shot}
                    onChange={(e) => setScript((s) => updateScene(s, i, { shot: e.target.value }))}
                  />
                  <div className="flex min-w-0 flex-col gap-1">
                    <Textarea
                      rows={3}
                      maxLength={VIDEO_SCENE_LINE_MAX}
                      aria-label={`Cảnh ${i + 1}: lời`}
                      placeholder={silent ? 'Video không lời' : 'Lời nói (trống = không lời)'}
                      disabled={silent}
                      value={sc.line}
                      onChange={(e) => setScript((s) => updateScene(s, i, { line: e.target.value }))}
                    />
                    {!silent && (
                      <span className={cn('text-right text-xs', speech.over ? 'font-medium text-amber-700' : 'text-muted-foreground')}>
                        {speech.used} / {speech.budget} âm tiết
                      </span>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" icon={<RefreshCw size={13} />} onClick={() => setScript((s) => normalizeScript(s, brief.durationSec))}>
            Chia lại thời gian
          </Button>
          {!silent && (
            <Button size="sm" onClick={() => setScript((s) => spellScriptNumbers(s))}>
              Đổi số thành chữ
            </Button>
          )}
        </div>
      </div>
      {(issues.blocking.length > 0 || issues.warnings.length > 0) && (
        <ul className="flex flex-col gap-1 text-sm">
          {issues.blocking.map((m) => (
            <li key={m} className="text-danger">
              • {m}
            </li>
          ))}
          {issues.warnings.map((m) => (
            <li key={m} className="text-amber-700">
              • {m}
            </li>
          ))}
        </ul>
      )}
    </Editable>
  )
}

/* ---------- Bước 3: Nhân vật (Story 10.4) ---------- */

function CharactersTab({ editor, project, onNext }: { editor: Editor; project: VideoProjectDto; onNext: () => void }) {
  const characters = useStudioCharacters()
  const cast = project.story?.cast ?? []
  const byId = new Map((characters.data?.characters ?? []).map((c) => [c.id, c]))
  const approve = async () => {
    if (await editor.approve('characters')) onNext()
  }
  return (
    <Card>
      <CardHeader
        title="3 · Nhân vật"
        subtitle="Gắn mỗi vai với một nhân vật trong thư viện — cùng gương mặt ở mọi cảnh và mọi video"
        action={project.approved.characters ? <Chip tone="success">Đã duyệt</Chip> : null}
      />
      <div className="flex flex-col gap-4 p-4 pt-0">
        {project.stale.characters && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle size={14} /> Bước trước đã đổi — cốt truyện đã đổi sau khi gắn nhân vật. Kiểm tra lại từng vai rồi Giữ nguyên.
            </span>
            <Button size="sm" disabled={editor.busy !== null} onClick={() => void editor.keep('characters')}>
              Giữ nguyên
            </Button>
          </div>
        )}
        {cast.length === 0 ? (
          <p className="rounded-md bg-slate-50 px-3 py-3 text-sm text-muted-foreground">Video không có người — bấm Duyệt để đi tiếp.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {cast.map((member, i) => {
              const linked = project.characterLinks[member.key]
              return (
                <RoleCard
                  key={member.key}
                  editor={editor}
                  project={project}
                  member={member}
                  index={i}
                  character={linked ? (byId.get(linked) ?? null) : null}
                  loading={characters.isLoading}
                />
              )
            })}
          </ul>
        )}
        <ActionErrors editor={editor} />
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          <Button variant="primary" icon={<Check size={14} />} disabled={editor.busy !== null || project.stale.characters} onClick={() => void approve()}>
            Duyệt nhân vật
          </Button>
        </div>
      </div>
    </Card>
  )
}

function RoleCard({
  editor,
  project,
  member,
  index,
  character,
  loading,
}: {
  editor: Editor
  project: VideoProjectDto
  member: VideoCastMemberDraft & { key: VideoCastKey }
  index: number
  character: StudioCharacterDto | null
  loading: boolean
}) {
  const navigate = useNavigate()
  const create = useCreateCharacter()
  const [picking, setPicking] = useState(false)
  const linkedId = project.characterLinks[member.key] ?? null
  const name = member.name.trim() || `Vai ${index + 1}`
  const busy = editor.busy !== null || create.isPending
  const link = (characterId: string | null) => editor.link(withLink(project.characterLinks, member.key, characterId))

  const createFromRole = () =>
    create.mutate(characterFromRole(member, name), {
      onSuccess: async (c) => {
        if (await link(c.id)) navigate(characterPath(c.id, project.id))
      },
    })

  const missing = character ? missingAngles(character) : []
  return (
    <li className="grid grid-cols-1 gap-4 rounded-md border border-border p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium">
          {name}
          {member.role.trim() && <span className="font-normal text-muted-foreground"> · {member.role}</span>}
        </span>
        {member.look.trim() && <span className="text-sm text-muted-foreground">Mô tả vai: {member.look}</span>}
        {member.voice.trim() && <span className="text-sm text-muted-foreground">Giọng: {member.voice}</span>}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        {linkedId && character ? (
          <>
            <div className="flex flex-wrap items-start gap-3">
              <CharacterThumbs character={character} size="sm" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{character.name || 'Chưa đặt tên'}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{character.look || 'Chưa có mô tả nhận dạng'}</span>
              </div>
            </div>
            {!character.ready && <p className="text-xs text-danger">Nhân vật chưa có chân dung chính — mở nhân vật để chọn.</p>}
            {character.ready && missing.length > 0 && (
              <p className="text-xs text-amber-700">
                Thiếu góc: {missing.map((a) => VIDEO_CHARACTER_ANGLE_LABEL[a]).join(', ')} — nên tạo đủ để Muse giữ nhân vật khi đổi góc máy.
              </p>
            )}
            {lookDiffers(member.look, character.look) && <p className="text-xs text-amber-700">Mô tả nhân vật khác mô tả vai — Prompt sẽ dùng mô tả của nhân vật.</p>}
          </>
        ) : linkedId && !loading ? (
          <p className="text-sm text-danger">Nhân vật đã bị xoá — chọn nhân vật khác.</p>
        ) : linkedId ? (
          <p className="text-sm text-muted-foreground">Đang tải…</p>
        ) : (
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <UserRound size={14} /> Chưa gắn nhân vật
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => setPicking(true)}>
            {linkedId ? 'Đổi nhân vật' : 'Chọn từ thư viện'}
          </Button>
          {!linkedId && (
            <Button size="sm" variant="secondary" icon={<Plus size={13} />} disabled={busy} onClick={createFromRole}>
              {create.isPending ? 'Đang tạo…' : 'Tạo nhân vật từ vai này'}
            </Button>
          )}
          {linkedId && character && (
            <Button size="sm" variant="ghost" onClick={() => navigate(characterPath(linkedId, project.id))}>
              Mở nhân vật
            </Button>
          )}
          {linkedId && (
            <Button size="sm" variant="ghost" icon={<X size={13} />} disabled={busy} onClick={() => void link(null)}>
              Bỏ gắn
            </Button>
          )}
        </div>
        {create.error ? <p className="text-xs text-danger">{composerErrorMessage(create.error)}</p> : null}
      </div>
      <CharacterPickerDialog
        open={picking}
        current={linkedId}
        onClose={() => setPicking(false)}
        onPick={(c) => {
          setPicking(false)
          void link(c.id)
        }}
      />
    </li>
  )
}

/** Story 10.4: dải "Ảnh gửi Muse" — đúng thứ tự Image 1…N của prompt. Story 10.5: kèm câu có / chưa có khung mở đầu. */
function MuseImagesStrip({ project }: { project: VideoProjectDto }) {
  const note = <p className="text-xs text-muted-foreground">{museFrameNote(project)}</p>
  if (!project.museImages.length)
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">Không gửi kèm ảnh nào — Muse tự dựng hình theo prompt.</p>
        {note}
      </div>
    )
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">Ảnh gửi Muse ({project.museImages.length})</span>
      {note}
      <ul className="flex flex-wrap gap-3">
        {project.museImages.map((m, i) => (
          <li key={m.assetId} className="flex w-20 flex-col gap-1">
            <div className="relative h-20 w-20 overflow-hidden rounded-md border border-border bg-slate-50">
              {m.url ? (
                <img src={m.url} alt={m.label} className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full items-center justify-center text-[11px] text-muted-foreground">Ảnh không còn</span>
              )}
              <span className="absolute left-1 top-1 rounded bg-white/90 px-1 text-[11px] font-medium">{i + 1}</span>
            </div>
            <span className="line-clamp-2 text-[11px] leading-tight text-muted-foreground">{m.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ---------- Bước 5: Video ---------- */

type VideoMode = 'scenes' | 'once'

/** Story 10.6: chọn cách tạo — "Tạo nhanh 1 lần" mờ khi video dài hơn 30 giây. */
function VideoModeSwitch({ mode, onChange, onceAllowed }: { mode: VideoMode; onChange: (m: VideoMode) => void; onceAllowed: boolean }) {
  const options: { id: VideoMode; label: string; disabled: boolean }[] = [
    { id: 'scenes', label: 'Từng cảnh rồi ghép', disabled: false },
    { id: 'once', label: 'Tạo nhanh 1 lần', disabled: !onceAllowed },
  ]
  return (
    <div className="inline-flex rounded-md border border-border bg-surface p-0.5" role="radiogroup" aria-label="Cách tạo video">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={mode === o.id}
          disabled={o.disabled}
          title={o.disabled ? VIDEO_ONE_SHOT_TOO_LONG : undefined}
          onClick={() => onChange(o.id)}
          className={cn(
            'rounded-[6px] px-3 py-1 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50',
            mode === o.id ? 'bg-primary-soft text-primary-hover' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function VideoTab({ editor, project }: { editor: Editor; project: VideoProjectDto }) {
  const { aiLock, notify } = useApp()
  const status = useStudioStatus()
  const jobs = useVideoJobs()
  const create = useCreateVideoJob()
  const recreate = useCreateVideoJob()
  const navigate = useNavigate()
  const [recreating, setRecreating] = useState<string | null>(null)
  const onceAllowed = oneShotAllowed(project.brief.durationSec)
  const [picked, setMode] = useState<VideoMode>('scenes')
  const mode: VideoMode = onceAllowed ? picked : 'scenes'
  const loggedIn = status.data?.loggedIn === true
  const prompt = editor.edit!.prompt ?? ''
  const issue = promptIssue(prompt)
  // Video ghép hiện ở cuối phần "Từng cảnh rồi ghép" — danh sách này chỉ còn video tạo một lần.
  const mine = (jobs.data?.jobs ?? []).filter((j) => j.projectId === project.id && j.kind === 'full')
  const blocked = !loggedIn || !onceAllowed || !!issue || project.stale.prompt || editor.busy !== null || editor.saveState === 'error' || create.isPending

  const submit = async () => {
    if (!(await editor.save())) return
    create.mutate(
      { projectId: project.id },
      {
        onSuccess: () => {
          notify('Đã gửi yêu cầu tạo video — video hiện bên dưới khi xong')
          editor.jobsChanged()
        },
      },
    )
  }

  return (
    <>
      <Card>
        <CardHeader
          title="5 · Video"
          subtitle="Ghép prompt tiếng Anh từ kịch bản đã duyệt (lời tiếng Việt giữ nguyên văn), rồi tạo từng cảnh và ghép — hoặc tạo cả video một lần"
        />
        <div className="flex flex-col gap-4 p-4 pt-0">
          {project.stale.prompt && (
            <StaleBanner
              text="brief, cốt truyện, kịch bản, nhân vật, storyboard hoặc ảnh gửi Muse đã đổi sau khi ghép prompt. Tạo clip / Tạo nhanh bị khoá tới khi Viết lại hoặc Giữ nguyên."
              editor={editor}
              onRewrite={() => void editor.ai('prompt')}
              onKeep={() => void editor.keep('prompt')}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <VideoModeSwitch mode={mode} onChange={setMode} onceAllowed={onceAllowed} />
              {!onceAllowed && <span className="text-xs text-muted-foreground">{VIDEO_ONE_SHOT_TOO_LONG}</span>}
            </div>
            <AiLockHint locked={aiLock.locked}>
              <Button variant="ai" disabled={aiLock.locked || editor.busy !== null} onClick={() => void editor.ai('prompt')}>
                {project.prompt === null ? 'Ghép từ kịch bản' : 'Ghép lại từ kịch bản'}
              </Button>
            </AiLockHint>
          </div>
          <AiBusy editor={editor} />
          <ActionErrors editor={editor} />
          {mode === 'scenes' ? (
            <SceneClipsStep editor={editor} project={project} loggedIn={loggedIn} />
          ) : (
            <>
              <MuseImagesStrip project={project} />
              <Editable editor={editor}>
                <Field label="Prompt gửi Muse (tiếng Anh)" hint={`${prompt.length}/${VIDEO_PROMPT_MAX}${project.promptManual ? ' · đã sửa tay' : ''}`}>
                  <Textarea
                    rows={14}
                    maxLength={VIDEO_PROMPT_MAX}
                    placeholder='Bấm "Ghép từ kịch bản" để AI dịch từng cảnh sang tiếng Anh, hoặc tự viết.'
                    value={prompt}
                    onChange={(e) => editor.change('prompt', e.target.value)}
                    className="font-mono text-[13px]"
                  />
                </Field>
              </Editable>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <p className="text-xs text-muted-foreground">Tạo cả video trong một lần (Muse thường mất vài phút). Sửa prompt chung không đổi prompt từng cảnh.</p>
                <Button variant="primary" icon={<Clapperboard size={15} />} disabled={blocked} onClick={() => void submit()}>
                  {create.isPending ? 'Đang gửi…' : 'Tạo nhanh 1 lần'}
                </Button>
              </div>
              {loggedIn && prompt.trim() && issue && <p className="text-sm text-muted-foreground">{issue}</p>}
              {create.error ? <p className="text-sm text-danger">{composerErrorMessage(create.error)}</p> : null}
            </>
          )}
          {!loggedIn && (
            <p className="text-sm text-muted-foreground">
              Đăng nhập Muse ở{' '}
              <Link to="/xuong-video" className="font-medium text-primary hover:underline">
                Xưởng video
              </Link>{' '}
              để tạo video.
            </p>
          )}
        </div>
      </Card>
      <Card>
        <CardHeader title="Video tạo một lần của dự án" subtitle={mine.length ? `${mine.length} video` : undefined} />
        <div className="p-4 pt-0">
          {mine.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có video nào từ dự án này.</p>
          ) : (
            <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {mine.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  canRecreate={loggedIn && !recreate.isPending && onceAllowed}
                  error={recreating === job.id && recreate.error ? composerErrorMessage(recreate.error) : null}
                  onRecreate={() => {
                    setRecreating(job.id)
                    recreate.mutate(recreateJobBody(job), { onSuccess: () => notify('Đã gửi tạo lại video — video mới hiện ở Thư viện') })
                  }}
                />
              ))}
            </ul>
          )}
          <Button size="sm" variant="ghost" className="mt-3" onClick={() => navigate('/xuong-video')}>
            Mở Thư viện video
          </Button>
        </div>
      </Card>
    </>
  )
}
