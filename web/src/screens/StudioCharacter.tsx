// Màn nhân vật `/xuong-video/nhan-vat/:id` (Story 10.4): khoá một nhân vật để mọi video dùng cùng gương mặt.
// - Tên, mô tả nhận dạng cố định, giọng — lưu tự động sau 800 ms ("Đang lưu… / Đã lưu"); 409 → tải lại + báo.
// - Chân dung chính: "AI tạo 4 chân dung" (lưới phương án, ô đang tạo / lỗi) → "Chọn làm chân dung chính"; hoặc "Tải ảnh
//   người thật" (bắt buộc tick xác nhận đã có đồng ý của người trong ảnh).
// - 4 góc phụ (¾ trái, ¾ phải, nghiêng, toàn thân): mỗi ô Tạo bằng AI / Tạo lại / Tải lên / Bỏ + "Tạo cả 4 góc" (cần chân
//   dung chính). Còn ô đang tạo → hỏi lại mỗi 3 giây. Sửa mô tả không tự vẽ lại ảnh đã có.
// - Mở từ dự án (`?du-an=`) → "← Quay lại dự án".
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, ImagePlus, RefreshCw, Sparkles, Upload, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  StudioCharacterDto,
  VIDEO_CHARACTER_ANGLE_LABEL,
  VIDEO_CHARACTER_EXTRA_ANGLES,
  VIDEO_CHARACTER_NAME_MAX,
  VIDEO_CHARACTER_VOICE_MAX,
  VIDEO_CONSENT_TEXT,
  VIDEO_LOOK_MAX,
  VIDEO_PORTRAIT_CANDIDATES,
  type VideoCharacterAngle,
  type VideoCharacterExtraAngle,
} from '@ottm/shared'
import { AiLockHint } from '../components/AiLockHint'
import { Content } from '../components/AppShell'
import { ScreenSkeleton } from '../components/Skeleton'
import { StudioImageTile } from '../components/StudioLibraryParts'
import { Button, Card, CardHeader, Chip, EmptyState, Field, Input, PageHeader, Textarea, cn } from '../components/ui'
import { apiFetch, isApiError } from '../lib/api'
import { useApp } from '../lib/app-context'
import { IMAGE_ACCEPT, composerErrorMessage, imageFileIssue, useUploadPostImage } from '../lib/composer'
import { projectPath } from '../lib/studio'
import { AUTOSAVE_MS, errorLines } from '../lib/studio-project'
import { CHARACTER_EDIT_NOTE, LIBRARY_PATH, STUDIO_CHARACTERS_KEY, invalidateStudioLibrary, studioCharacterKey, useStudioCharacter } from '../lib/studio-library'

const CONFLICT_TEXT = 'Nhân vật vừa đổi ở nơi khác — đã tải lại'
type Fields = { name: string; look: string; voice: string }
type SaveState = 'saved' | 'pending' | 'saving' | 'error'

/** Lưu tự động tên / mô tả / giọng + thao tác ảnh (lưu nốt phần chờ trước, gửi `revision` mới nhất). */
function useCharacterEditor(id: string, notify: (msg: string) => void) {
  const qc = useQueryClient()
  const query = useStudioCharacter(id)
  const [fields, setFields] = useState<Fields | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string[] | null>(null)
  const fieldsRef = useRef<Fields | null>(null)
  const dtoRef = useRef<StudioCharacterDto | undefined>(undefined)
  const dirty = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saving = useRef<Promise<boolean> | null>(null)
  const refetchRef = useRef(query.refetch)
  const notifyRef = useRef(notify)
  useEffect(() => {
    refetchRef.current = query.refetch
    notifyRef.current = notify
  })

  useEffect(() => {
    // Lượt hỏi lại (đang có ô `pending`) gửi trước một lần lưu có thể về sau nó → bỏ bản cũ hơn, kẻo lần lưu kế 409 giả.
    if (query.data && dtoRef.current && query.data.revision < dtoRef.current.revision) return
    dtoRef.current = query.data
    if (query.data && fieldsRef.current === null) {
      fieldsRef.current = { name: query.data.name, look: query.data.look, voice: query.data.voice }
      setFields(fieldsRef.current)
    }
  }, [query.data])

  const setDto = useCallback(
    (dto: StudioCharacterDto) => {
      dtoRef.current = dto
      qc.setQueryData(studioCharacterKey(id), dto)
      invalidateStudioLibrary(qc, STUDIO_CHARACTERS_KEY)
    },
    [id, qc],
  )

  const reload = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    dirty.current = false
    const res = await refetchRef.current()
    if (res.data) {
      dtoRef.current = res.data
      fieldsRef.current = { name: res.data.name, look: res.data.look, voice: res.data.voice }
      setFields(fieldsRef.current)
    }
    setSaveState('saved')
    notifyRef.current(CONFLICT_TEXT)
  }, [])

  const save = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    while (saving.current) await saving.current
    const current = fieldsRef.current
    const dto = dtoRef.current
    if (!dirty.current || !current || !dto) return true
    dirty.current = false
    setSaveState('saving')
    const run = (async () => {
      try {
        const res = await apiFetch(`/studio/characters/${id}`, { method: 'PATCH', body: { revision: dto.revision, ...current }, schema: StudioCharacterDto })
        setDto(res)
        if (!dirty.current) setSaveState('saved')
        return true
      } catch (err) {
        if (isApiError(err) && err.code === 'VERSION_CONFLICT') {
          await reload()
          return false
        }
        dirty.current = true
        setSaveState('error')
        setActionError(errorLines(err))
        return false
      }
    })()
    saving.current = run
    try {
      return await run
    } finally {
      saving.current = null
    }
  }, [id, reload, setDto])

  const change = (patch: Partial<Fields>) => {
    if (!fieldsRef.current) return
    fieldsRef.current = { ...fieldsRef.current, ...patch }
    setFields(fieldsRef.current)
    dirty.current = true
    setSaveState('pending')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), AUTOSAVE_MS)
  }

  // Rời màn: lưu nốt.
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  }, [save])
  useEffect(
    () => () => {
      if (dirty.current) void saveRef.current()
    },
    [],
  )

  /** Thao tác ảnh: lưu nốt → gọi server với `revision` mới nhất → thay bản trên màn. */
  const act = async (kind: string, call: (revision: number) => Promise<StudioCharacterDto>): Promise<boolean> => {
    if (busy) return false
    setActionError(null)
    setBusy(kind)
    try {
      if (!(await save())) return false
      const dto = dtoRef.current
      if (!dto) return false
      setDto(await call(dto.revision))
      return true
    } catch (err) {
      if (isApiError(err) && err.code === 'VERSION_CONFLICT') await reload()
      else setActionError(errorLines(err))
      return false
    } finally {
      setBusy(null)
    }
  }

  const post = (path: string, body: Record<string, unknown>) => apiFetch(`/studio/characters/${id}${path}`, { method: 'POST', body, schema: StudioCharacterDto })
  const patch = (body: Record<string, unknown>) => apiFetch(`/studio/characters/${id}`, { method: 'PATCH', body, schema: StudioCharacterDto })

  return {
    query,
    character: query.data,
    fields,
    saveState,
    busy,
    actionError,
    change,
    portraits: () => act('portraits', (revision) => post('/portraits', { revision })),
    angles: (angles: VideoCharacterExtraAngle[]) => act(angles.length > 1 ? 'angles' : `angle:${angles[0]}`, (revision) => post('/angles', { revision, angles })),
    assign: (angle: VideoCharacterAngle, assetId: string | null, consent = false) =>
      act(`assign:${angle}`, (revision) => patch({ revision, angles: { [angle]: assetId }, ...(consent ? { consent: true } : {}) })),
  }
}

type Editor = ReturnType<typeof useCharacterEditor>

export default function StudioCharacter() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const projectId = params.get('du-an')
  const { notify } = useApp()
  const editor = useCharacterEditor(id, notify)
  const { character, fields, query } = editor

  const back = projectId ? (
    <Link to={projectPath(projectId)} className="inline-flex items-center gap-1 hover:text-foreground">
      <ArrowLeft size={13} /> Quay lại dự án
    </Link>
  ) : (
    <Link to={LIBRARY_PATH} className="inline-flex items-center gap-1 hover:text-foreground">
      <ArrowLeft size={13} /> Thư viện nhân vật & sản phẩm
    </Link>
  )

  if (query.isError && !character) {
    const gone = isApiError(query.error) && (query.error.code === 'NOT_FOUND' || query.error.code === 'VALIDATION_FAILED')
    return (
      <Content>
        <EmptyState title={gone ? 'Nhân vật không còn' : 'Chưa tải được nhân vật'} action={back}>
          {gone ? 'Nhân vật đã bị xoá hoặc đường dẫn không đúng.' : composerErrorMessage(query.error)}
        </EmptyState>
      </Content>
    )
  }
  if (!character || !fields) return <ScreenSkeleton label="Đang tải nhân vật…" />

  const saveText =
    editor.saveState === 'pending' || editor.saveState === 'saving' ? 'Đang lưu…' : editor.saveState === 'error' ? 'Chưa lưu được — thử sửa lại' : 'Đã lưu'

  return (
    <Content>
      <PageHeader
        breadcrumb={back}
        title={fields.name.trim() || 'Nhân vật chưa đặt tên'}
        subtitle={<span className={cn('text-sm', editor.saveState === 'error' ? 'text-danger' : 'text-muted-foreground')}>{saveText}</span>}
      />
      <div className="flex min-w-0 flex-col gap-6">
        <InfoCard editor={editor} />
        {editor.actionError && (
          <ul className="flex flex-col gap-1 rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
            {editor.actionError.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        <PortraitCard editor={editor} />
        <AnglesCard editor={editor} />
      </div>
    </Content>
  )
}

/* ---------- Thông tin ---------- */

function InfoCard({ editor }: { editor: Editor }) {
  const fields = editor.fields!
  return (
    <Card>
      <CardHeader title="Thông tin nhân vật" subtitle="Mô tả nhận dạng cố định — dùng cho mọi video và mọi ảnh AI của nhân vật" />
      <div className="flex flex-col gap-4 p-4 pt-0">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Tên" hint={`${fields.name.length}/${VIDEO_CHARACTER_NAME_MAX}`}>
            <Input maxLength={VIDEO_CHARACTER_NAME_MAX} placeholder="Vd: Lan" value={fields.name} onChange={(e) => editor.change({ name: e.target.value })} />
          </Field>
          <Field label="Giọng (tuỳ chọn)" hint={`${fields.voice.length}/${VIDEO_CHARACTER_VOICE_MAX}`}>
            <Input maxLength={VIDEO_CHARACTER_VOICE_MAX} placeholder="Vd: nữ, 25 tuổi, giọng miền Nam" value={fields.voice} onChange={(e) => editor.change({ voice: e.target.value })} />
          </Field>
        </div>
        <Field label="Mô tả nhận dạng" hint={`Tuổi, khuôn mặt, tóc, trang phục… · ${fields.look.length}/${VIDEO_LOOK_MAX}`}>
          <Textarea
            rows={3}
            maxLength={VIDEO_LOOK_MAX}
            placeholder="Vd: Cô gái khoảng 25 tuổi, mặt trái xoan, tóc đen ngang vai, áo len trắng, trang điểm nhẹ"
            value={fields.look}
            onChange={(e) => editor.change({ look: e.target.value })}
          />
        </Field>
        <p className="text-xs text-muted-foreground">{CHARACTER_EDIT_NOTE}</p>
      </div>
    </Card>
  )
}

/* ---------- Chân dung chính ---------- */

function PortraitCard({ editor }: { editor: Editor }) {
  const { aiLock } = useApp()
  const character = editor.character!
  const upload = useUploadPostImage()
  const [consent, setConsent] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const front = character.angles.front
  const canConsent = character.consent || consent
  const noLook = !(editor.fields?.look.trim() ?? '')
  const busy = editor.busy !== null || upload.isPending

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const problem = imageFileIssue(file)
    if (problem) return setUploadError(problem)
    setUploadError(null)
    try {
      const asset = await upload.mutateAsync(file)
      await editor.assign('front', asset.id, !character.consent)
    } catch (err) {
      setUploadError(composerErrorMessage(err))
    }
  }

  return (
    <Card>
      <CardHeader
        title="Chân dung chính"
        subtitle="Ảnh gốc của nhân vật — 4 góc phụ và mọi video lấy gương mặt từ ảnh này"
        action={front?.status === 'ready' ? <Chip tone="success">Đã chọn</Chip> : null}
      />
      <div className="flex flex-col gap-4 p-4 pt-0">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex flex-col gap-1">
            <StudioImageTile image={front} label="Chân dung chính" className="h-40 w-40" empty="Chưa chọn chân dung" />
            {front && (
              <Button size="sm" variant="ghost" icon={<X size={13} />} disabled={busy} onClick={() => void editor.assign('front', null)}>
                Bỏ
              </Button>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <AiLockHint locked={aiLock.locked}>
                <Button variant="ai" icon={<Sparkles size={14} />} disabled={aiLock.locked || busy || noLook} onClick={() => void editor.portraits()}>
                  {editor.busy === 'portraits' ? 'Đang gửi…' : `AI tạo ${VIDEO_PORTRAIT_CANDIDATES} chân dung`}
                </Button>
              </AiLockHint>
              {noLook && <span className="text-sm text-muted-foreground">Nhập mô tả nhận dạng trước</span>}
            </div>
            <div className="flex flex-col gap-2 rounded-md border border-border bg-slate-50/60 p-3">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={canConsent} disabled={character.consent || busy} onChange={(e) => setConsent(e.target.checked)} />
                <span>{VIDEO_CONSENT_TEXT}</span>
              </label>
              <div>
                <Button icon={<ImagePlus size={14} />} disabled={!canConsent || busy} onClick={() => fileInput.current?.click()}>
                  {upload.isPending ? 'Đang tải…' : 'Tải ảnh người thật'}
                </Button>
                <input ref={fileInput} type="file" accept={IMAGE_ACCEPT} hidden onChange={(e) => void onFile(e)} />
              </div>
              {uploadError && <p className="text-sm text-danger">{uploadError}</p>}
            </div>
          </div>
        </div>
        {character.candidates.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Phương án AI ({character.candidates.length})</span>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {character.candidates.map((c, i) => {
                const chosen = front?.assetId === c.assetId
                return (
                  <li key={c.assetId} className="flex flex-col gap-1">
                    <StudioImageTile image={c} label={`Phương án ${i + 1}`} className={cn('aspect-square w-full', chosen && 'ring-2 ring-primary')} />
                    {chosen ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                        <Check size={12} /> Chân dung chính
                      </span>
                    ) : (
                      <Button size="sm" disabled={c.status !== 'ready' || busy} onClick={() => void editor.assign('front', c.assetId)}>
                        Chọn làm chân dung chính
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </Card>
  )
}

/* ---------- 4 góc phụ ---------- */

function AnglesCard({ editor }: { editor: Editor }) {
  const { aiLock } = useApp()
  const character = editor.character!
  const frontReady = character.angles.front?.status === 'ready'
  return (
    <Card>
      <CardHeader
        title="4 góc phụ"
        subtitle="AI vẽ từ chân dung chính: cùng mặt, tóc, trang phục — giúp Muse giữ nhân vật khi đổi góc máy"
        action={
          <AiLockHint locked={aiLock.locked}>
            <Button variant="ai" size="sm" icon={<Sparkles size={13} />} disabled={aiLock.locked || !frontReady || editor.busy !== null} onClick={() => void editor.angles([...VIDEO_CHARACTER_EXTRA_ANGLES])}>
              {editor.busy === 'angles' ? 'Đang gửi…' : 'Tạo cả 4 góc'}
            </Button>
          </AiLockHint>
        }
      />
      <div className="flex flex-col gap-3 p-4 pt-0">
        {!frontReady && <p className="text-sm text-muted-foreground">Chọn chân dung chính trước để AI vẽ các góc.</p>}
        <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {VIDEO_CHARACTER_EXTRA_ANGLES.map((angle) => (
            <AngleCell key={angle} editor={editor} angle={angle} frontReady={frontReady} />
          ))}
        </ul>
      </div>
    </Card>
  )
}

function AngleCell({ editor, angle, frontReady }: { editor: Editor; angle: VideoCharacterExtraAngle; frontReady: boolean }) {
  const { aiLock } = useApp()
  const character = editor.character!
  const image = character.angles[angle]
  const upload = useUploadPostImage()
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const busy = editor.busy !== null || upload.isPending

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const problem = imageFileIssue(file)
    if (problem) return setError(problem)
    setError(null)
    try {
      const asset = await upload.mutateAsync(file)
      await editor.assign(angle, asset.id)
    } catch (err) {
      setError(composerErrorMessage(err))
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-2">
      <span className="text-sm font-medium">{VIDEO_CHARACTER_ANGLE_LABEL[angle]}</span>
      <StudioImageTile image={image} label={VIDEO_CHARACTER_ANGLE_LABEL[angle]} className={cn('w-full', angle === 'body' ? 'aspect-[2/3]' : 'aspect-square')} />
      <div className="flex flex-wrap gap-1">
        <AiLockHint locked={aiLock.locked}>
          <Button size="sm" variant="ai" icon={image ? <RefreshCw size={12} /> : <Sparkles size={12} />} disabled={aiLock.locked || !frontReady || busy} onClick={() => void editor.angles([angle])}>
            {image ? 'Tạo lại' : 'Tạo bằng AI'}
          </Button>
        </AiLockHint>
        <Button
          size="sm"
          icon={<Upload size={12} />}
          disabled={busy || !character.consent}
          title={character.consent ? undefined : 'Tải ảnh người thật ở phần Chân dung chính trước (cần xác nhận đồng ý)'}
          onClick={() => fileInput.current?.click()}
        >
          Tải lên
        </Button>
        {image && (
          <Button size="sm" variant="ghost" icon={<X size={12} />} disabled={busy} onClick={() => void editor.assign(angle, null)}>
            Bỏ
          </Button>
        )}
      </div>
      <input ref={fileInput} type="file" accept={IMAGE_ACCEPT} hidden onChange={(e) => void onFile(e)} />
      {error && <p className="text-xs text-danger">{error}</p>}
    </li>
  )
}
