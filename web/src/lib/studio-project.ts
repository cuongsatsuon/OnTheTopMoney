// Màn dự án video `/xuong-video/du-an/:id` (Story 10.3) phía web. Dự án lưu trên server (`/studio/projects/:id`):
// - Thanh 6 bước (1 Brief · 2 Kịch bản · 3 Nhân vật · 4 Storyboard · 5 Video · 6 Hoàn thiện; 3, 4, 6 "Sắp có"), dấu từng
//   bước (đã duyệt / cần làm lại / chưa làm), chỉ mở bước sau khi các bước trước đã duyệt.
// - Lưu tự động: sửa xong `AUTOSAVE_MS` thì `PATCH` các phần đã đổi kèm `revision`; 409 → tải lại dự án + báo. Mọi thao
//   tác khác (duyệt, Giữ nguyên, AI, Dùng bản này) lưu nốt phần đang chờ trước, rồi thay bản sửa bằng bản server trả về.
// - Phần thuần (dấu bước, sửa cốt truyện / dàn vai / bảng cảnh, ô giây, ảnh tham khảo) tách khỏi hook để test được
//   (studio.test.ts). Không log nội dung brief / cốt truyện / kịch bản / góp ý / prompt.
// - Story 10.4: bước "3 Nhân vật" mở được — mỗi vai gắn một nhân vật thư viện (`characterLinks`, ghi bằng `PATCH` như
//   một thao tác), duyệt / Giữ nguyên như các bước khác; Video chỉ mở khi nhân vật đã duyệt.
// - Story 10.5: bước "4 Storyboard" (tuỳ chọn, mở cùng lúc với Video) — tạo / tạo lại / sửa / chọn khung đầu từng cảnh;
//   còn ô khung đang tạo → hỏi lại dự án mỗi `STORYBOARD_POLL_MS` (bỏ bản hỏi lại có `revision` cũ hơn bản đang giữ).
// - Story 10.6: bước 5 "Từng cảnh rồi ghép" — tạo clip cảnh, chọn bản, sửa prompt cảnh, tick "Đạt", ghép video; còn clip /
//   video ghép đang chờ / đang tạo → hỏi lại dự án mỗi `CLIPS_POLL_MS`. Mọi thao tác thay cache dự án bằng DTO trả về.
import {
  VIDEO_CAST_KEYS,
  VIDEO_CAST_MAX,
  VIDEO_DURATIONS,
  VIDEO_SCENES_MAX,
  VIDEO_STORY_BEATS_MAX,
  VIDEO_SYLLABLES_PER_SEC,
  VideoProjectDto,
  type VideoAspect,
  type VideoJobDto,
  type VideoSceneClipDto,
  type VideoMuseImage,
  OPENING_FRAME_LABEL,
  countSyllables,
  normalizeScript,
  type VideoBriefDraft,
  type VideoCastKey,
  type VideoCastMemberDraft,
  type VideoCharacterLinks,
  type VideoReferenceRole,
  type VideoSceneDraft,
  type VideoScriptDraft,
  type VideoSpeaker,
  type VideoStoryDraft,
  type VideoVersionSource,
  type VideoVoice,
} from '@ottm/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch, isApiError } from './api'
import { composerErrorMessage } from './composer'
import { canAddReference, STUDIO_JOBS_KEY, STUDIO_PROJECTS_KEY, studioProjectKey } from './studio'

/** Sửa xong bấy nhiêu ms thì lưu. */
export const AUTOSAVE_MS = 800
export const PROJECT_CONFLICT_TEXT = 'Dự án vừa đổi ở nơi khác — đã tải lại'

/* ---------- Thanh 6 bước ---------- */

/** Bước làm được (`script` = bước "2 Kịch bản", gồm cốt truyện + kịch bản; `characters` từ Story 10.4; `storyboard` 10.5). */
export type ProjectTab = 'brief' | 'script' | 'characters' | 'storyboard' | 'video'
export type StepMark = 'done' | 'redo' | 'todo'

export const PROJECT_BAR: readonly { n: number; label: string; tab: ProjectTab | null }[] = [
  { n: 1, label: 'Brief', tab: 'brief' },
  { n: 2, label: 'Kịch bản', tab: 'script' },
  { n: 3, label: 'Nhân vật', tab: 'characters' },
  { n: 4, label: 'Storyboard', tab: 'storyboard' },
  { n: 5, label: 'Video', tab: 'video' },
  { n: 6, label: 'Hoàn thiện', tab: null },
]

type MarkInput = Pick<VideoProjectDto, 'approved' | 'stale' | 'story' | 'script' | 'prompt'>

/** Story 10.4: gắn nhân vật `characterId` cho vai `key` (null = bỏ gắn). */
export function withLink(links: VideoCharacterLinks, key: VideoCastKey, characterId: string | null): VideoCharacterLinks {
  const next: VideoCharacterLinks = { ...links }
  if (characterId) next[key] = characterId
  else delete next[key]
  return next
}

/**
 * Dấu từng bước: đã duyệt / cần làm lại (bước trước đã đổi, hoặc sửa sau khi đã đi tiếp) / chưa làm. Brief chưa duyệt mà đã
 * có cốt truyện = đã sửa sau khi duyệt → cần làm lại.
 */
export function stepMarks(p: MarkInput): Record<ProjectTab, StepMark> {
  const brief: StepMark = p.approved.brief ? 'done' : p.story !== null ? 'redo' : 'todo'
  const script: StepMark =
    p.stale.story || p.stale.script ? 'redo' : p.approved.story && p.approved.script ? 'done' : p.prompt !== null ? 'redo' : 'todo'
  // Nhân vật: cốt truyện đổi sau khi gắn → làm lại; đã duyệt → xong; chưa duyệt mà đã có prompt (nhân vật sửa ở thư viện /
  // bị xoá sau khi đi tiếp) → làm lại.
  const characters: StepMark = p.stale.characters ? 'redo' : p.approved.characters ? 'done' : p.prompt !== null ? 'redo' : 'todo'
  // Storyboard (tuỳ chọn): khung cũ → làm lại; đã duyệt → xong; còn lại chưa làm.
  const storyboard: StepMark = p.stale.storyboard ? 'redo' : p.approved.storyboard ? 'done' : 'todo'
  const video: StepMark = p.stale.prompt ? 'redo' : p.prompt !== null && p.prompt.trim() !== '' ? 'done' : 'todo'
  return { brief, script, characters, storyboard, video }
}

/**
 * Mở được bước: Brief luôn; Kịch bản khi brief đã duyệt; Nhân vật khi brief + cốt truyện + kịch bản đã duyệt; Storyboard
 * và Video khi thêm nhân vật đã duyệt (storyboard tuỳ chọn — Video không cần).
 */
export function canOpenTab(p: Pick<VideoProjectDto, 'approved'>, tab: ProjectTab): boolean {
  if (tab === 'brief') return true
  if (tab === 'script') return p.approved.brief
  const scripted = p.approved.brief && p.approved.story && p.approved.script
  return tab === 'characters' ? scripted : scripted && p.approved.characters
}

/** Bước mở sẵn khi vào dự án: bước đầu tiên chưa xong (mở được). */
export function initialTab(p: Pick<VideoProjectDto, 'approved'>): ProjectTab {
  if (!p.approved.brief) return 'brief'
  if (!p.approved.story || !p.approved.script) return 'script'
  if (!p.approved.characters) return 'characters'
  return 'video'
}

/* ---------- Bản sửa tại chỗ + lưu tự động ---------- */

/** Phần sửa được của dự án (lưu tự động bằng `PATCH`). */
export interface ProjectEdit {
  brief: VideoBriefDraft
  story: VideoStoryDraft | null
  script: VideoScriptDraft | null
  prompt: string | null
}
export type EditField = keyof ProjectEdit

export const editOf = (p: VideoProjectDto): ProjectEdit => ({ brief: p.brief, story: p.story, script: p.script, prompt: p.prompt })

/** Body `PATCH`: chỉ các phần đã đổi (cốt truyện / kịch bản / prompt chưa có thì không gửi). */
export function patchBody(edit: ProjectEdit, fields: Iterable<EditField>, revision: number): Record<string, unknown> {
  const body: Record<string, unknown> = { revision }
  for (const f of fields) if (edit[f] !== null) body[f] = edit[f]
  return body
}

/** Các câu lỗi của một yêu cầu: `VALIDATION_FAILED` → mọi câu trong `details` (không trùng), còn lại một câu. */
export function errorLines(err: unknown): string[] {
  if (isApiError(err) && err.code === 'VALIDATION_FAILED' && Array.isArray(err.details)) {
    const lines = err.details.map((d) => (d as { message?: unknown }).message).filter((m): m is string => typeof m === 'string' && m !== '')
    if (lines.length) return [...new Set(lines)]
  }
  return [composerErrorMessage(err)]
}

/** Huỷ bằng nút "Dừng" thì không báo lỗi. */
export const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError'

export type SaveState = 'saved' | 'pending' | 'saving' | 'error'
/** Việc đang chạy của dự án: AI (ô sửa chỉ đọc) hoặc thao tác nhanh (duyệt, Giữ nguyên, Dùng bản này). */
export type ProjectBusy = 'story' | 'script' | 'prompt' | 'action' | null

const PROJECT_AI_PATHS = { story: '/story', script: '/script', prompt: '/prompt' } as const
export type ProjectAiKind = keyof typeof PROJECT_AI_PATHS

/* ---------- Storyboard (Story 10.5) ---------- */

/** Còn ô khung đang tạo → hỏi lại dự án mỗi 3 giây. */
export const STORYBOARD_POLL_MS = 3_000

type FramesHolder = Pick<VideoProjectDto, 'storyboard'>

/** `refetchInterval` của dự án: còn ô khung `pending` (đang chọn hoặc phương án) → `STORYBOARD_POLL_MS`, không thì tắt. */
export function storyboardPollInterval(p: FramesHolder | undefined): number | false {
  if (!p) return false
  return p.storyboard.frames.some((f) => f.image?.status === 'pending' || f.candidates.some((c) => c.status === 'pending')) ? STORYBOARD_POLL_MS : false
}

/* ---------- Story 10.6: từng cảnh rồi ghép ---------- */

/** Còn clip cảnh / video ghép đang chờ / đang tạo → hỏi lại dự án mỗi 5 giây. */
export const CLIPS_POLL_MS = 5_000

type ClipsHolder = Pick<VideoProjectDto, 'clips'>

const activeJob = (j: Pick<VideoJobDto, 'status'>) => j.status === 'queued' || j.status === 'running'

/** Cảnh còn lượt đang chờ / đang tạo. */
export const clipActive = (clip: Pick<VideoSceneClipDto, 'takes'>) => clip.takes.some(activeJob)

/** `refetchInterval` phần clip: còn clip / video ghép đang chạy → `CLIPS_POLL_MS`, không thì tắt. */
export function clipsPollInterval(p: ClipsHolder | undefined): number | false {
  if (!p) return false
  return p.clips.scenes.some(clipActive) || p.clips.montages.some(activeJob) ? CLIPS_POLL_MS : false
}

/** `refetchInterval` của dự án: khung đang tạo (3 giây) ưu tiên, rồi clip / video ghép đang chạy (5 giây). */
export function projectPollInterval(p: (FramesHolder & ClipsHolder) | undefined): number | false {
  return storyboardPollInterval(p) || clipsPollInterval(p)
}

/** Cảnh cần "Tạo clip cho N cảnh còn thiếu": chưa có clip đã chọn và không còn lượt đang chạy. */
export const clipsToGenerate = (p: ClipsHolder): number[] => p.clips.scenes.filter((c) => !c.ready && !clipActive(c)).map((c) => c.index)

/** Trạng thái nút "Ghép video": mọi cảnh có clip đã chọn (≥ 2 cảnh); cảnh chưa tick / clip cũ chỉ là cảnh báo. */
export function montageState(p: ClipsHolder): { ready: boolean; missing: number[]; unchecked: number[]; stale: number[]; running: boolean } {
  const scenes = p.clips.scenes
  return {
    ready: scenes.length >= 2 && scenes.every((c) => c.ready),
    missing: scenes.filter((c) => !c.ready).map((c) => c.index),
    unchecked: scenes.filter((c) => c.ready && !c.checked).map((c) => c.index),
    stale: scenes.filter((c) => c.ready && c.stale).map((c) => c.index),
    running: p.clips.montages.some(activeJob),
  }
}

/** Danh sách cảnh dễ đọc: "1, 3, 4" (1-based). */
export const sceneListText = (indexes: readonly number[]) => indexes.map((i) => i + 1).join(', ')

/** Câu trạng thái một lượt clip (chờ / đang tạo); xong hoặc lỗi → `null` (thẻ hiện video / câu lỗi). */
export function takeStatusText(job: Pick<VideoJobDto, 'status'>): string | null {
  if (job.status === 'queued') return 'Đang chờ tới lượt…'
  if (job.status === 'running') return 'Muse đang tạo clip… thường mất vài phút'
  return null
}

/** Cảnh cần "Tạo khung cho N cảnh còn thiếu": chưa có khung hoặc khung lỗi (không tính khung đang tạo). */
export const framesToGenerate = (p: FramesHolder): number[] =>
  p.storyboard.frames.filter((f) => f.image === null || f.image.status === 'failed').map((f) => f.index)

/** Dòng "Dùng: …" — ảnh tham khảo sẽ dùng khi tạo khung. */
export const frameRefsText = (refs: readonly Pick<VideoMuseImage, 'label'>[]): string =>
  refs.length ? `Dùng: ${refs.map((r) => r.label).join(', ')}` : 'Không có ảnh tham khảo — AI tự dựng cảnh'

/** Câu trạng thái dưới dải "Ảnh gửi Muse" của bước Video. */
export const museFrameNote = (p: Pick<VideoProjectDto, 'approved' | 'museImages'>): string => {
  if (!p.approved.storyboard) return 'Chưa duyệt storyboard → Muse tự dựng cảnh'
  // Đã duyệt nhưng khung cảnh 1 chưa dùng được (mất / chưa sẵn sàng) → server không đưa vào ảnh gửi Muse.
  return p.museImages[0]?.label === OPENING_FRAME_LABEL
    ? 'Có storyboard đã duyệt → khung cảnh 1 được gửi làm khung mở đầu'
    : 'Khung cảnh 1 chưa dùng được → Muse tự dựng cảnh; tạo lại khung cảnh 1'
}

/** Tỉ lệ ô khung theo khung hình video (lớp Tailwind viết đủ để trình quét thấy). */
export const FRAME_ASPECT_CLASS: Record<VideoAspect, string> = {
  '9:16': 'aspect-[9/16]',
  '1:1': 'aspect-square',
  '16:9': 'aspect-video',
}

/**
 * Một dự án (`staleTime: Infinity`: bản trên màn chỉ đổi qua lưu / thao tác / 409 — không tự tải lại khi quay lại tab).
 * Story 10.5: còn khung đang tạo → hỏi lại mỗi `STORYBOARD_POLL_MS`. Story 10.6: còn clip / video ghép đang chạy → mỗi
 * `CLIPS_POLL_MS`.
 */
export function useVideoProject(id: string) {
  return useQuery({
    queryKey: studioProjectKey(id),
    queryFn: ({ signal }) => apiFetch(`/studio/projects/${id}`, { schema: VideoProjectDto, signal }),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => projectPollInterval(q.state.data),
  })
}

/**
 * Bộ sửa dự án: bản sửa tại chỗ (`edit`), lưu tự động, các thao tác server. `notify` báo 409 ("đã tải lại").
 * - `change(field, value)` / `update(field, fn)`: sửa + hẹn lưu sau `AUTOSAVE_MS`.
 * - `act(call)`: lưu nốt phần đang chờ → gọi server với `revision` mới nhất → thay bản sửa bằng DTO trả về.
 * - `ai(kind, feedback?)`: như `act`, huỷ được bằng `stop()`; trong lúc chạy `busy` = kind (màn khoá ô sửa).
 */
export function useProjectEditor(id: string, notify: (msg: string) => void) {
  const qc = useQueryClient()
  const query = useVideoProject(id)
  const [edit, setEdit] = useState<ProjectEdit | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState<ProjectBusy>(null)
  const [actionError, setActionError] = useState<string[] | null>(null)
  const editRef = useRef<ProjectEdit | null>(null)
  const dtoRef = useRef<VideoProjectDto | undefined>(undefined)
  const dirty = useRef(new Set<EditField>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saving = useRef<Promise<boolean> | null>(null)
  const abort = useRef<AbortController | null>(null)

  // Hàm qua ref: `save` / `reload` giữ nguyên danh tính giữa các lần vẽ (effect rời màn không chạy lại giữa chừng).
  const refetchRef = useRef(query.refetch)
  const notifyRef = useRef(notify)
  useEffect(() => {
    refetchRef.current = query.refetch
    notifyRef.current = notify
  })

  useEffect(() => {
    // Lượt hỏi lại (còn khung đang tạo) gửi trước một lần lưu / thao tác có thể về sau nó → giữ bản mới hơn (kẻo lần lưu kế
    // 409 giả và màn lùi về bản cũ).
    const held = dtoRef.current
    if (query.data && held && query.data.id === held.id && query.data.revision < held.revision) {
      qc.setQueryData(studioProjectKey(id), held)
      return
    }
    dtoRef.current = query.data
    if (query.data && editRef.current === null) {
      editRef.current = editOf(query.data)
      setEdit(editRef.current)
    }
  }, [id, qc, query.data])

  const setProject = useCallback(
    (dto: VideoProjectDto, replaceEdit: boolean) => {
      dtoRef.current = dto
      qc.setQueryData(studioProjectKey(id), dto)
      void qc.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY })
      if (replaceEdit) {
        editRef.current = editOf(dto)
        setEdit(editRef.current)
      }
    },
    [id, qc],
  )

  /** 409: bỏ phần chưa lưu, tải lại dự án, báo. */
  const reload = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    dirty.current.clear()
    const res = await refetchRef.current()
    if (res.data) setProject(res.data, true)
    setSaveState('saved')
    setSaveError(null)
    notifyRef.current(PROJECT_CONFLICT_TEXT)
  }, [setProject])

  /** Lưu các phần đã đổi (nối tiếp lượt đang lưu). `true` = không còn gì chờ. */
  const save = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    while (saving.current) await saving.current
    const fields = [...dirty.current]
    const current = editRef.current
    const dto = dtoRef.current
    if (!fields.length || !current || !dto) return true
    dirty.current.clear()
    setSaveState('saving')
    const run = (async () => {
      try {
        const res = await apiFetch(`/studio/projects/${id}`, { method: 'PATCH', body: patchBody(current, fields, dto.revision), schema: VideoProjectDto })
        setProject(res, false)
        setSaveError(null)
        if (!dirty.current.size) setSaveState('saved')
        return true
      } catch (err) {
        if (isApiError(err) && err.code === 'VERSION_CONFLICT') {
          await reload()
          return false
        }
        for (const f of fields) dirty.current.add(f)
        setSaveState('error')
        setSaveError(composerErrorMessage(err))
        return false
      }
    })()
    saving.current = run
    try {
      return await run
    } finally {
      saving.current = null
    }
  }, [id, reload, setProject])

  const change = useCallback(
    <F extends EditField>(field: F, value: ProjectEdit[F]) => {
      if (!editRef.current) return
      editRef.current = { ...editRef.current, [field]: value }
      setEdit(editRef.current)
      dirty.current.add(field)
      setSaveState('pending')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => void save(), AUTOSAVE_MS)
    },
    [save],
  )

  /** Sửa theo giá trị mới nhất (an toàn khi gọi nối tiếp, vd nhiều ảnh tải lên liền nhau). */
  const update = useCallback(
    <F extends EditField>(field: F, fn: (value: ProjectEdit[F]) => ProjectEdit[F]) => {
      if (editRef.current) change(field, fn(editRef.current[field]))
    },
    [change],
  )

  // Rời màn: lưu nốt phần đang chờ, huỷ AI đang chạy.
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  }, [save])
  useEffect(
    () => () => {
      abort.current?.abort()
      if (dirty.current.size) void saveRef.current()
    },
    [],
  )

  const running = useRef(false)
  /** Thao tác server trên bản đã lưu; lỗi → `actionError` (409 → tải lại). Trả DTO hoặc `null`. */
  const run = useCallback(
    async (kind: Exclude<ProjectBusy, null>, call: (revision: number, signal: AbortSignal) => Promise<VideoProjectDto>): Promise<VideoProjectDto | null> => {
      // Bấm đúp / bấm nút khác khi thao tác trước chưa xong → bỏ qua (tránh 2 lượt AI và 409 giả).
      if (running.current) return null
      running.current = true
      setActionError(null)
      let controller: AbortController | null = null
      try {
        if (!(await save())) return null
        const dto = dtoRef.current
        if (!dto) return null
        controller = new AbortController()
        abort.current = controller
        setBusy(kind)
        const res = await call(dto.revision, controller.signal)
        setProject(res, true)
        return res
      } catch (err) {
        if (isApiError(err) && err.code === 'VERSION_CONFLICT') await reload()
        else if (!isAbort(err)) setActionError(errorLines(err))
        return null
      } finally {
        if (controller && abort.current === controller) abort.current = null
        setBusy(null)
        running.current = false
      }
    },
    [reload, save, setProject],
  )

  const post = (path: string, body: Record<string, unknown>, signal: AbortSignal) =>
    apiFetch(`/studio/projects/${id}${path}`, { method: 'POST', body, schema: VideoProjectDto, signal })

  return {
    query,
    project: query.data,
    edit,
    saveState,
    saveError,
    busy,
    actionError,
    clearError: () => setActionError(null),
    change,
    update,
    save,
    approve: (step: 'brief' | 'story' | 'script' | 'characters' | 'storyboard') => run('action', (revision, signal) => post('/approve', { revision, step }, signal)),
    keep: (step: 'story' | 'script' | 'characters' | 'storyboard' | 'prompt') => run('action', (revision, signal) => post('/keep', { revision, step }, signal)),
    /** Story 10.5: "Tạo khung" / "Tạo lại" / "Tạo khung cho N cảnh còn thiếu" (index cảnh 0-based). */
    frames: (scenes: number[]) => run('action', (revision, signal) => post('/storyboard/frames', { revision, scenes }, signal)),
    /** Story 10.5: "Sửa khung" theo một câu góp ý. */
    editFrame: (index: number, instruction: string) =>
      run('action', (revision, signal) => post(`/storyboard/frames/${index}/edit`, { revision, instruction: instruction.trim() }, signal)),
    /** Story 10.5: chọn một phương án làm khung. */
    pickFrame: (index: number, assetId: string) => run('action', (revision, signal) => post(`/storyboard/frames/${index}/pick`, { revision, assetId }, signal)),
    /** Story 10.6: "Tạo clip" / "Tạo lại" / "Tạo clip cho N cảnh còn thiếu" (index cảnh 0-based). */
    clips: (scenes: number[]) => run('action', (revision, signal) => post('/clips', { revision, scenes }, signal)),
    /** Story 10.6: chọn một video của một lượt làm clip của cảnh. */
    pickClip: (index: number, jobId: string, video: number) => run('action', (revision, signal) => post(`/clips/${index}/pick`, { revision, jobId, video }, signal)),
    /** Story 10.6: lưu bản sửa tay prompt cảnh (`null` = dùng lại bản ghép). */
    clipPrompt: (index: number, prompt: string | null) =>
      run('action', (revision, signal) => post(`/clips/${index}/prompt`, { revision, prompt: prompt === null ? null : prompt.trim() }, signal)),
    /** Story 10.6: tick / bỏ tick "Đạt". */
    checkClip: (index: number, checked: boolean) => run('action', (revision, signal) => post(`/clips/${index}/check`, { revision, checked }, signal)),
    /** Story 10.6: "Ghép video" — video ghép cũng hiện ở Thư viện. */
    montage: async () => {
      const res = await run('action', (revision, signal) => post('/montage', { revision }, signal))
      if (res) void qc.invalidateQueries({ queryKey: STUDIO_JOBS_KEY })
      return res
    },
    /** Story 10.4: gắn / bỏ nhân vật cho vai (thay cả bảng `characterLinks`). */
    link: (links: VideoCharacterLinks) =>
      run('action', (revision, signal) =>
        apiFetch(`/studio/projects/${id}`, { method: 'PATCH', body: { revision, characterLinks: links }, schema: VideoProjectDto, signal }),
      ),
    restore: (kind: 'story' | 'script', versionId: string) => run('action', (revision, signal) => post('/restore', { revision, kind, versionId }, signal)),
    ai: (kind: ProjectAiKind, feedback?: string) =>
      run(kind, (revision, signal) => post(PROJECT_AI_PATHS[kind], { revision, ...(feedback?.trim() ? { feedback: feedback.trim() } : {}) }, signal)),
    stop: () => abort.current?.abort(),
    /** Sau khi tạo video từ dự án: thư viện hỏi lại. */
    jobsChanged: () => void qc.invalidateQueries({ queryKey: STUDIO_JOBS_KEY }),
  }
}

/* ---------- Brief: ảnh tham khảo ---------- */

/** Thêm ảnh vào brief: mặc định `product`, không trùng, trần `VIDEO_REFERENCE_MAX`. */
export function addBriefRef(brief: VideoBriefDraft, assetId: string): VideoBriefDraft {
  if (!canAddReference(brief.references.length) || brief.references.some((r) => r.assetId === assetId)) return brief
  return { ...brief, references: [...brief.references, { assetId, role: 'product' }] }
}

/** Đổi vai trò một ảnh; chỉ một ảnh `character` — ảnh nhân vật cũ về `product`. */
export function setBriefRefRole(brief: VideoBriefDraft, index: number, role: VideoReferenceRole): VideoBriefDraft {
  const references = brief.references.map((r, i) =>
    i === index ? { ...r, role } : role === 'character' && r.role === 'character' ? { ...r, role: 'product' as const } : r,
  )
  return { ...brief, references }
}

export const removeBriefRef = (brief: VideoBriefDraft, assetId: string): VideoBriefDraft => ({
  ...brief,
  references: brief.references.filter((r) => r.assetId !== assetId),
})

/* ---------- Cốt truyện + dàn vai ---------- */

/** Cốt truyện trống để "Tự viết". */
export const emptyStory = (): VideoStoryDraft => ({ title: '', logline: '', beats: [''], cast: [] })

export const addBeat = (story: VideoStoryDraft): VideoStoryDraft =>
  story.beats.length >= VIDEO_STORY_BEATS_MAX ? story : { ...story, beats: [...story.beats, ''] }
export const updateBeat = (story: VideoStoryDraft, index: number, text: string): VideoStoryDraft => ({
  ...story,
  beats: story.beats.map((b, i) => (i === index ? text : b)),
})
export const removeBeat = (story: VideoStoryDraft, index: number): VideoStoryDraft => ({ ...story, beats: story.beats.filter((_, i) => i !== index) })

/** Thêm vai trống (khoá kế tiếp theo thứ tự c1, c2, c3; tối đa 3). */
export function addCast(story: VideoStoryDraft): VideoStoryDraft {
  if (story.cast.length >= VIDEO_CAST_MAX) return story
  const key = VIDEO_CAST_KEYS[story.cast.length]!
  return { ...story, cast: [...story.cast, { key, name: '', role: '', look: '', voice: '' }] }
}

export function updateCast(story: VideoStoryDraft, index: number, patch: Partial<Omit<VideoCastMemberDraft, 'key'>>): VideoStoryDraft {
  return { ...story, cast: story.cast.map((c, i) => (i === index ? { ...c, ...patch } : c)) }
}

/**
 * Xoá vai `index`: các vai sau dồn lên (khoá đánh lại c1, c2…); kịch bản đổi theo — cảnh vai đó nói thì bỏ người nói, vai
 * đó bỏ khỏi "Trong cảnh", khoá của vai sau đổi theo.
 */
export function removeCast(story: VideoStoryDraft, script: VideoScriptDraft | null, index: number): { story: VideoStoryDraft; script: VideoScriptDraft | null } {
  const removed = story.cast[index]?.key
  if (!removed) return { story, script }
  const remap = new Map<VideoCastKey, VideoCastKey>()
  const cast = story.cast
    .filter((_, i) => i !== index)
    .map((c, i) => {
      const key = VIDEO_CAST_KEYS[i]!
      remap.set(c.key, key)
      return { ...c, key }
    })
  const fix = (s: VideoSceneDraft): VideoSceneDraft => ({
    ...s,
    speaker: s.speaker === '' ? '' : (remap.get(s.speaker) ?? ''),
    onScreen: s.onScreen.flatMap((k) => (remap.has(k) ? [remap.get(k)!] : [])),
  })
  return { story: { ...story, cast }, script: script ? { ...script, hookOptions: script.hookOptions.map(fix), scenes: script.scenes.map(fix) } : null }
}

/** Nhãn nguồn một phiên bản. */
export const VERSION_SOURCE_LABEL: Record<VideoVersionSource, string> = {
  ai: 'AI viết',
  revise: 'AI sửa theo góp ý',
  manual: 'Bản sửa tay',
  restore: 'Lấy lại bản cũ',
}

/* ---------- Kịch bản: bảng cảnh ---------- */

/** Kịch bản trống để "Tự viết": một cảnh phủ hết thời lượng. */
export function emptyScript(durationSec: number): VideoScriptDraft {
  const scene: VideoSceneDraft = { startSec: 0, endSec: durationSec, shot: '', line: '', speaker: '', onScreen: [] }
  return { title: '', hookOptions: [], scenes: [scene] }
}

const sameScene = (a: Pick<VideoSceneDraft, 'shot' | 'line'>, b: Pick<VideoSceneDraft, 'shot' | 'line'>) => a.shot === b.shot && a.line === b.line

/** Phương án mở đầu đang chọn (trùng `scenes[0]`); sửa tay cảnh đầu → -1. */
export function selectedHook(script: VideoScriptDraft): number {
  const head = script.scenes[0]
  return head ? script.hookOptions.findIndex((h) => sameScene(h, head)) : -1
}

/** Chọn phương án mở đầu: thay mô tả + lời + người nói + vai trong cảnh của `scenes[0]`, giữ mốc giây. */
export function hookPick(script: VideoScriptDraft, index: number): VideoScriptDraft {
  const hook = script.hookOptions[index]
  const head = script.scenes[0]
  if (!hook || !head) return script
  return { ...script, scenes: [{ ...head, shot: hook.shot, line: hook.line, speaker: hook.speaker, onScreen: hook.onScreen }, ...script.scenes.slice(1)] }
}

/** Sửa một ô của cảnh `index`. */
export function updateScene(script: VideoScriptDraft, index: number, patch: Partial<VideoSceneDraft>): VideoScriptDraft {
  return { ...script, scenes: script.scenes.map((s, i) => (i === index ? { ...s, ...patch } : s)) }
}

/** Chọn người nói của cảnh; người nói luôn có mặt trong cảnh (thêm vào "Trong cảnh" theo thứ tự c1, c2, c3). */
export function setSceneSpeaker(script: VideoScriptDraft, index: number, speaker: VideoSpeaker): VideoScriptDraft {
  const scene = script.scenes[index]
  if (!scene) return script
  const onScreen = speaker === '' ? scene.onScreen : VIDEO_CAST_KEYS.filter((k) => k === speaker || scene.onScreen.includes(k))
  return updateScene(script, index, { speaker, onScreen })
}

/** Bật / tắt một vai trong cảnh; không bỏ được người nói của cảnh. */
export function toggleOnScreen(script: VideoScriptDraft, index: number, key: VideoCastKey): VideoScriptDraft {
  const scene = script.scenes[index]
  if (!scene || scene.speaker === key) return script
  const has = scene.onScreen.includes(key)
  const onScreen = VIDEO_CAST_KEYS.filter((k) => (k === key ? !has : scene.onScreen.includes(k)))
  return updateScene(script, index, { onScreen })
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Thêm cảnh trống sau cảnh `index` bằng cách chia đôi thời gian của cảnh đó (tối đa `VIDEO_SCENES_MAX`). */
export function addSceneAfter(script: VideoScriptDraft, index: number): VideoScriptDraft {
  const s = script.scenes[index]
  if (!s || script.scenes.length >= VIDEO_SCENES_MAX) return script
  const mid = round1((s.startSec + s.endSec) / 2)
  const added: VideoSceneDraft = { startSec: mid, endSec: s.endSec, shot: '', line: '', speaker: '', onScreen: [] }
  return { ...script, scenes: [...script.scenes.slice(0, index), { ...s, endSec: mid }, added, ...script.scenes.slice(index + 1)] }
}

/** Xoá cảnh `index` (còn ít nhất 1) rồi chia lại thời gian để vẫn phủ hết thời lượng. */
export function removeScene(script: VideoScriptDraft, index: number, durationSec: number): VideoScriptDraft {
  if (script.scenes.length <= 1) return script
  return normalizeScript({ ...script, scenes: script.scenes.filter((_, i) => i !== index) }, durationSec)
}

/** Bộ đếm âm tiết một cảnh: lời đang có / trần `floor(giây × 4,5)`. */
export function sceneSpeech(scene: Pick<VideoSceneDraft, 'startSec' | 'endSec' | 'line'>): { used: number; budget: number; over: boolean } {
  const used = countSyllables(scene.line)
  const budget = Math.floor(Math.max(0, scene.endSec - scene.startSec) * VIDEO_SYLLABLES_PER_SEC)
  return { used, budget, over: used > budget }
}

/** Lựa chọn cột "Người nói" theo kiểu giọng: hai người nói → tên vai + "Không lời"; giọng đọc / không lời → cố định. */
export function speakerOptions(voice: VideoVoice, cast: readonly Pick<VideoCastMemberDraft, 'key' | 'name'>[]): { value: VideoSpeaker; label: string }[] {
  if (voice === 'voiceover') return [{ value: '', label: 'Giọng đọc' }]
  if (voice === 'none') return [{ value: '', label: 'Không lời' }]
  return [{ value: '', label: 'Không lời' }, ...cast.map((c, i) => ({ value: c.key, label: c.name.trim() || `Vai ${i + 1}` }))]
}

/** Tên ngắn của một vai (chip "Trong cảnh"). */
export const castLabel = (cast: readonly Pick<VideoCastMemberDraft, 'key' | 'name'>[], key: VideoCastKey) => {
  const i = cast.findIndex((c) => c.key === key)
  return i < 0 ? key : cast[i]!.name.trim() || `Vai ${i + 1}`
}

/**
 * Ô giây: người gõ giữ chuỗi tới khi rời ô; lúc rời ô đọc số (chấp nhận dấu phẩy), làm tròn 0,1, kẹp 0…30. Rỗng / không
 * phải số → giữ giá trị cũ (10.2 biến `''` thành 0).
 */
export function parseSecondsInput(raw: string, fallback: number): number {
  const text = raw.trim().replace(',', '.')
  if (text === '') return fallback
  const n = Number(text)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(...VIDEO_DURATIONS), Math.max(0, round1(n)))
}
