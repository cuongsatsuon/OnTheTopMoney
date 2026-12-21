// Story 10.1 / 10.2 / 10.3 phía web: phần thuần của Xưởng video — polling thư viện, URL tải về, nhãn, lỗi prompt, body
// gửi server (tự viết prompt / tạo lại), tên dự án của video, xoá nháp `sessionStorage` 10.2, trạng thái thẻ Muse; màn dự án
// (studio-project.ts): dấu từng bước + mở bước, body lưu tự động, câu lỗi, ảnh brief, cốt truyện / dàn vai (xoá vai đổi
// khoá trong kịch bản), bảng cảnh (mở đầu, người nói, trong cảnh, thêm / xoá cảnh, âm tiết từng cảnh), ô giây. Story 10.5:
// storyboard (hỏi lại khi còn khung đang tạo, cảnh còn thiếu khung, dòng "Dùng: …", câu khung mở đầu ở bước Video).
// Story 10.6: từng cảnh rồi ghép (hỏi lại khi còn clip / video ghép đang chạy, cảnh còn thiếu clip, trạng thái nút Ghép,
// chỉ video một lần ≤ 30 giây mới Tạo lại, thời lượng thẻ Tự viết prompt).
import {
  CreateVideoJobRequest,
  PatchVideoProjectRequest,
  VIDEO_BRIEF_DRAFT_DEFAULT,
  VIDEO_CAST_MAX,
  VIDEO_PROMPT_MAX,
  VIDEO_REFERENCE_MAX,
  VIDEO_SCENES_MAX,
  VIDEO_STORY_BEATS_MAX,
  type StudioImage,
  type VideoFrameDto,
  type VideoJobDto,
  type VideoProjectDto,
  type VideoSceneClipDto,
  type VideoSceneDraft,
  type VideoScriptDraft,
  type VideoStoryDraft,
} from '@ottm/shared'
import { describe, expect, it } from 'vitest'
import { ApiError } from './api'
import {
  DURATION_OPTIONS,
  EMPTY_MANUAL,
  ONE_SHOT_DURATION_OPTIONS,
  STUDIO_LEGACY_DRAFT_KEY,
  STUDIO_POLL_MS,
  addManualRef,
  canAddReference,
  canRecreateJob,
  canReuseScript,
  clearLegacyDraft,
  formatBytes,
  jobMeta,
  jobProjectName,
  jobsPollInterval,
  manualJobBody,
  museCardState,
  oneShotAllowed,
  projectPath,
  promptIssue,
  recreateJobBody,
  videoDownloadUrl,
  videoFileName,
} from './studio'
import {
  addBeat,
  addBriefRef,
  addCast,
  addSceneAfter,
  canOpenTab,
  castLabel,
  CLIPS_POLL_MS,
  clipsPollInterval,
  clipsToGenerate,
  montageState,
  projectPollInterval,
  sceneListText,
  takeStatusText,
  FRAME_ASPECT_CLASS,
  STORYBOARD_POLL_MS,
  editOf,
  emptyScript,
  frameRefsText,
  framesToGenerate,
  museFrameNote,
  storyboardPollInterval,
  emptyStory,
  errorLines,
  hookPick,
  initialTab,
  parseSecondsInput,
  patchBody,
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
} from './studio-project'

const URL_ = 'https://res.cloudinary.com/demo/video/upload/v17/ottm/public/0190.mp4'
const REF = '0190a0a0-0000-7000-8000-000000000002'
const REF2 = '0190a0a0-0000-7000-8000-000000000003'
const REF3 = '0190a0a0-0000-7000-8000-000000000004'
const PROJECT = '0190a0a0-0000-7000-8000-0000000000bb'
const IMG = 'https://res.cloudinary.com/demo/image/upload/a.jpg'

const S = (startSec: number, endSec: number, shot: string, line = '', speaker: VideoSceneDraft['speaker'] = '', onScreen: VideoSceneDraft['onScreen'] = []): VideoSceneDraft => ({
  startSec,
  endSec,
  shot,
  line,
  speaker,
  onScreen,
})
const SCRIPT: VideoScriptDraft = {
  title: 'Serum cứu da khô',
  hookOptions: [S(0, 5, 'Hỏi', 'Da khô hả?', 'c1', ['c1']), S(0, 5, 'Kết quả', 'Mịn liền nè', 'c2', ['c2'])],
  scenes: [S(0, 5, 'Hỏi', 'Da khô hả?', 'c1', ['c1']), S(5, 10, 'Giới thiệu', 'Serum B5 nè', 'c2', ['c1', 'c2']), S(10, 15, 'Kêu gọi', 'Nhắn shop nha', 'c3', ['c3'])],
}
const STORY: VideoStoryDraft = {
  title: 'Serum cứu da khô',
  logline: 'Lan da khô, thử serum',
  beats: ['Mở', 'Giữa'],
  cast: [
    { key: 'c1', name: 'Lan', role: 'khách', look: 'Cô gái 25 tuổi', voice: '' },
    { key: 'c2', name: 'Minh', role: 'bạn', look: 'Nam 27 tuổi', voice: '' },
    { key: 'c3', name: '', role: '', look: 'Chủ shop', voice: '' },
  ],
}
const JOB = {
  id: '0190a0a0-0000-7000-8000-0000000000aa',
  kind: 'full',
  sceneIndex: null,
  idea: 'Serum buổi sáng',
  prompt: 'Prompt cũ dài đủ',
  aspect: '9:16',
  durationSec: 15,
  referenceCount: 2,
  references: [
    { assetId: REF, url: IMG },
    { assetId: REF2, url: null },
  ],
  status: 'done',
  errorCode: null,
  videos: [],
  createdAt: '2026-12-20T03:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  brief: {
    ...VIDEO_BRIEF_DRAFT_DEFAULT,
    productName: 'Serum B5',
    idea: 'Serum buổi sáng',
    references: [
      { assetId: REF, role: 'product' },
      { assetId: REF2, role: 'character' },
    ],
  },
  script: { title: 'Cũ', hookOptions: [S(0, 15, 'a')], scenes: [S(0, 15, 'a')] },
  projectId: null,
} as VideoJobDto

const state = (patch: Partial<Pick<VideoProjectDto, 'approved' | 'stale' | 'story' | 'script' | 'prompt'>> = {}) => ({
  approved: { brief: false, story: false, script: false, characters: false, storyboard: false },
  stale: { story: false, script: false, characters: false, storyboard: false, prompt: false },
  story: null,
  script: null,
  prompt: null,
  ...patch,
})

describe('lib/studio', () => {
  it('hỏi lại thư viện chỉ khi còn video đang chờ / đang tạo', () => {
    expect(jobsPollInterval(undefined)).toBe(false)
    expect(jobsPollInterval([])).toBe(false)
    expect(jobsPollInterval([{ status: 'done' }, { status: 'failed' }])).toBe(false)
    expect(jobsPollInterval([{ status: 'done' }, { status: 'queued' }])).toBe(STUDIO_POLL_MS)
    expect(jobsPollInterval([{ status: 'running' }])).toBe(STUDIO_POLL_MS)
  })

  it('URL tải về chèn fl_attachment đúng một lần; URL khác giữ nguyên', () => {
    expect(videoDownloadUrl(URL_)).toBe('https://res.cloudinary.com/demo/video/upload/fl_attachment/v17/ottm/public/0190.mp4')
    expect(videoDownloadUrl(videoDownloadUrl(URL_))).toBe(videoDownloadUrl(URL_))
    expect(videoDownloadUrl('https://example.com/a.mp4')).toBe('https://example.com/a.mp4')
    expect(videoFileName({ createdAt: '2026-12-20T03:00:00.000Z' }, 0, 'mp4')).toBe('xuong-video-2026-12-20-1.mp4')
    expect(videoFileName({ createdAt: '2026-12-20T03:00:00.000Z' }, 1, '')).toBe('xuong-video-2026-12-20-2.mp4')
  })

  it('nhãn phụ và kích thước file', () => {
    expect(jobMeta({ aspect: '9:16', durationSec: 10, referenceCount: 0 })).toBe('9:16 · 10 giây')
    expect(jobMeta({ aspect: '1:1', durationSec: 5, referenceCount: 2 })).toBe('1:1 · 5 giây · 2 ảnh tham khảo')
    expect(jobMeta({ aspect: '9:16', durationSec: 30, referenceCount: 0, brief: { format: 'ugc_review' } })).toBe('Khách review · 9:16 · 30 giây')
    expect(formatBytes(500)).toBe('1 KB')
    expect(formatBytes(3.24 * 1024 * 1024)).toBe('3,2 MB')
  })

  it('lỗi sớm của prompt; trần ảnh tham khảo', () => {
    expect(promptIssue('')).toMatch(/tối thiểu/)
    expect(promptIssue('   short   ')).toMatch(/tối thiểu/)
    expect(promptIssue('A slow orbit shot')).toBeNull()
    expect(promptIssue('x'.repeat(VIDEO_PROMPT_MAX + 1))).toMatch(/tối đa/)
    expect(canAddReference(VIDEO_REFERENCE_MAX - 1)).toBe(true)
    expect(canAddReference(VIDEO_REFERENCE_MAX)).toBe(false)
  })

  it('Tự viết prompt: body biến thể cũ (không brief / kịch bản), ảnh không trùng + trần', () => {
    let refs = addManualRef([], { id: REF, url: IMG })
    refs = addManualRef(refs, { id: REF, url: IMG })
    expect(refs).toEqual([{ assetId: REF, url: IMG }])
    const body = manualJobBody({ ...EMPTY_MANUAL, prompt: '  A slow orbit shot ', refs })
    expect(body).toEqual({ prompt: 'A slow orbit shot', aspect: '9:16', durationSec: 15, referenceAssetIds: [REF] })
    expect(CreateVideoJobRequest.safeParse(body).success).toBe(true)
    const full = Array.from({ length: VIDEO_REFERENCE_MAX }, (_, i) => ({ assetId: `${i}`, url: IMG }))
    expect(addManualRef(full, { id: 'x', url: IMG })).toHaveLength(VIDEO_REFERENCE_MAX)
  })

  it('Tạo lại giữ như 10.2; Dùng lại kịch bản chỉ cho video cũ có brief + kịch bản; tên dự án của video', () => {
    const again = recreateJobBody(JOB)
    expect(again).toMatchObject({ idea: 'Serum buổi sáng', prompt: 'Prompt cũ dài đủ', referenceAssetIds: [REF, REF2], script: JOB.script })
    expect(CreateVideoJobRequest.safeParse(again).success).toBe(true)
    // Story 10.4: video từ dự án gửi ảnh Muse khác brief.references → bỏ brief / kịch bản, giữ prompt + ảnh.
    const fromProject = recreateJobBody({ ...JOB, references: [{ assetId: REF2, url: IMG }, { assetId: REF, url: IMG }] })
    expect(fromProject).toEqual({ idea: 'Serum buổi sáng', prompt: 'Prompt cũ dài đủ', aspect: '9:16', durationSec: 15, referenceAssetIds: [REF2, REF] })
    expect(CreateVideoJobRequest.safeParse(fromProject).success).toBe(true)
    expect(canReuseScript(JOB)).toBe(true)
    expect(canReuseScript({ ...JOB, script: null })).toBe(false)
    expect(canReuseScript({ ...JOB, projectId: PROJECT })).toBe(false)
    expect(recreateJobBody({ ...JOB, brief: null, script: null })).toEqual({
      idea: 'Serum buổi sáng',
      prompt: 'Prompt cũ dài đủ',
      aspect: '9:16',
      durationSec: 15,
      referenceAssetIds: [REF, REF2],
    })
    expect(jobProjectName(JOB, [])).toBeNull()
    expect(jobProjectName({ projectId: PROJECT }, [{ id: PROJECT, title: 'Serum cứu da' }])).toBe('Serum cứu da')
    expect(jobProjectName({ projectId: PROJECT }, undefined)).toBe('Dự án video')
    expect(projectPath(PROJECT)).toBe(`/xuong-video/du-an/${PROJECT}`)
  })

  it('xoá nháp sessionStorage 10.2; lỗi bộ nhớ bỏ qua', () => {
    const map = new Map([[STUDIO_LEGACY_DRAFT_KEY, '{}']])
    clearLegacyDraft({ removeItem: (k: string) => void map.delete(k) })
    expect(map.has('ottm.studio.draft')).toBe(false)
    expect(() =>
      clearLegacyDraft({
        removeItem: () => {
          throw new Error('denied')
        },
      }),
    ).not.toThrow()
    expect(() => clearLegacyDraft(undefined)).not.toThrow()
  })

  it('trạng thái thẻ Tài khoản Muse', () => {
    const base = { configured: true, reachable: true, loggedIn: false, pendingLogin: null }
    expect(museCardState(undefined, false)).toBe('loading')
    expect(museCardState(undefined, true)).toBe('unreachable')
    expect(museCardState({ ...base, configured: false, reachable: false }, false)).toBe('not_configured')
    expect(museCardState({ ...base, reachable: false }, false)).toBe('unreachable')
    expect(museCardState({ ...base, loggedIn: true }, false)).toBe('logged_in')
    expect(museCardState({ ...base, pendingLogin: { contactHint: 'c***@x.vn', expiresAt: '2026-12-20T03:10:00.000Z' } }, false)).toBe('awaiting_otp')
    expect(museCardState(base, false)).toBe('logged_out')
  })
})

describe('lib/studio-project: thanh bước, lưu tự động, lỗi', () => {
  it('dấu bước: chưa làm / đã duyệt / cần làm lại; mở bước sau khi các bước trước đã duyệt', () => {
    expect(stepMarks(state())).toEqual({ brief: 'todo', script: 'todo', characters: 'todo', storyboard: 'todo', video: 'todo' })
    const all = { brief: true, story: true, script: true, characters: true, storyboard: false }
    const fresh = { story: false, script: false, characters: false, storyboard: false, prompt: false }
    const ok = state({ approved: all, story: STORY, script: SCRIPT, prompt: 'Prompt đủ dài' })
    // Story 10.5: storyboard tuỳ chọn — chưa duyệt vẫn "chưa làm", Video vẫn mở.
    expect(stepMarks(ok)).toEqual({ brief: 'done', script: 'done', characters: 'done', storyboard: 'todo', video: 'done' })
    expect(stepMarks({ ...ok, approved: { ...all, storyboard: true } }).storyboard).toBe('done')
    expect(stepMarks({ ...ok, stale: { ...fresh, storyboard: true } }).storyboard).toBe('redo')
    // Sửa brief sau khi đã có cốt truyện → brief cần làm lại; duyệt lại → cốt truyện "đã đổi".
    expect(stepMarks({ ...ok, approved: { ...all, brief: false } }).brief).toBe('redo')
    expect(stepMarks({ ...ok, stale: { ...fresh, story: true } }).script).toBe('redo')
    expect(stepMarks({ ...ok, stale: { ...fresh, prompt: true } }).video).toBe('redo')
    // Story 10.4: cốt truyện đổi sau khi gắn → nhân vật làm lại; nhân vật sửa ở thư viện sau khi có prompt → làm lại.
    expect(stepMarks({ ...ok, stale: { ...fresh, characters: true } }).characters).toBe('redo')
    expect(stepMarks({ ...ok, approved: { ...all, characters: false } }).characters).toBe('redo')
    expect(stepMarks({ ...ok, approved: { ...all, characters: false }, prompt: null }).characters).toBe('todo')
    expect(canOpenTab(state(), 'brief')).toBe(true)
    expect(canOpenTab(state(), 'script')).toBe(false)
    expect(canOpenTab(state({ approved: { ...all, story: false, script: false, characters: false } }), 'script')).toBe(true)
    expect(canOpenTab(state({ approved: { ...all, script: false, characters: false } }), 'characters')).toBe(false)
    expect(canOpenTab(state({ approved: { ...all, characters: false } }), 'characters')).toBe(true)
    expect(canOpenTab(state({ approved: { ...all, characters: false } }), 'video')).toBe(false)
    expect(canOpenTab(ok, 'video')).toBe(true)
    expect(canOpenTab(state({ approved: { ...all, characters: false } }), 'storyboard')).toBe(false)
    expect(canOpenTab(ok, 'storyboard')).toBe(true)
    expect([
      initialTab(state()),
      initialTab(state({ approved: { ...all, story: false, script: false, characters: false } })),
      initialTab(state({ approved: { ...all, characters: false } })),
      initialTab(ok),
    ]).toEqual(['brief', 'script', 'characters', 'video'])
  })

  it('body PATCH chỉ gồm phần đã đổi (bỏ phần chưa có) + revision, khớp schema server', () => {
    const edit = editOf({ brief: VIDEO_BRIEF_DRAFT_DEFAULT, story: STORY, script: null, prompt: null } as unknown as VideoProjectDto)
    const body = patchBody(edit, ['brief', 'story', 'script', 'prompt'], 3)
    expect(body).toEqual({ revision: 3, brief: VIDEO_BRIEF_DRAFT_DEFAULT, story: STORY })
    expect(PatchVideoProjectRequest.safeParse(body).success).toBe(true)
    expect(patchBody({ ...edit, prompt: '' }, ['prompt'], 0)).toEqual({ revision: 0, prompt: '' })
  })

  it('câu lỗi: VALIDATION_FAILED → mọi câu (không trùng); mã khác → một câu tiếng Việt', () => {
    const err = new ApiError('VALIDATION_FAILED', 400, 'x', [{ message: 'Tối đa 7 cảnh cho 30 giây' }, { message: 'Cảnh 2: chọn người nói' }, { message: 'Tối đa 7 cảnh cho 30 giây' }])
    expect(errorLines(err)).toEqual(['Tối đa 7 cảnh cho 30 giây', 'Cảnh 2: chọn người nói'])
    expect(errorLines(new ApiError('VERSION_CONFLICT', 409, 'x'))).toEqual(['Dữ liệu vừa được thay đổi ở nơi khác. Tải lại để xem bản mới nhất.'])
    expect(errorLines(new ApiError('AI_PROVIDER_ERROR', 502, 'x'))[0]).toMatch(/\p{L}/u)
  })

  it('ô giây: giữ số cũ khi rỗng / sai; dấu phẩy; làm tròn 0,1; kẹp 0…30', () => {
    expect(parseSecondsInput('', 4)).toBe(4)
    expect(parseSecondsInput('  ', 4)).toBe(4)
    expect(parseSecondsInput('abc', 4)).toBe(4)
    expect(parseSecondsInput('6,5', 4)).toBe(6.5)
    expect(parseSecondsInput('7.25', 4)).toBe(7.3)
    expect(parseSecondsInput('-2', 4)).toBe(0)
    expect(parseSecondsInput('99', 4)).toBe(60)
    expect(parseSecondsInput('0', 4)).toBe(0)
  })
})

describe('lib/studio-project: brief, cốt truyện, bảng cảnh', () => {
  it('ảnh brief: mặc định sản phẩm, không trùng, trần; chỉ một ảnh nhân vật; bỏ ảnh', () => {
    let brief = addBriefRef(VIDEO_BRIEF_DRAFT_DEFAULT, REF)
    brief = addBriefRef(brief, REF)
    brief = addBriefRef(brief, REF2)
    expect(brief.references).toEqual([
      { assetId: REF, role: 'product' },
      { assetId: REF2, role: 'product' },
    ])
    brief = setBriefRefRole(brief, 0, 'character')
    brief = setBriefRefRole(brief, 1, 'character')
    expect(brief.references.map((r) => r.role)).toEqual(['product', 'character'])
    expect(removeBriefRef(brief, REF).references).toEqual([{ assetId: REF2, role: 'character' }])
    const full = [REF, REF2, REF3, '0190a0a0-0000-7000-8000-000000000005'].reduce(addBriefRef, VIDEO_BRIEF_DRAFT_DEFAULT)
    expect(addBriefRef(full, '0190a0a0-0000-7000-8000-000000000006').references).toHaveLength(VIDEO_REFERENCE_MAX)
  })

  it('cốt truyện: nhịp thêm / sửa / xoá (≤ 6); vai thêm theo khoá c1, c2, c3 (≤ 3)', () => {
    let story = emptyStory()
    expect(story).toEqual({ title: '', logline: '', beats: [''], cast: [] })
    story = updateBeat(addBeat(story), 1, 'Nhịp 2')
    expect(story.beats).toEqual(['', 'Nhịp 2'])
    expect(removeBeat(story, 0).beats).toEqual(['Nhịp 2'])
    const six = { ...story, beats: Array.from({ length: VIDEO_STORY_BEATS_MAX }, () => 'x') }
    expect(addBeat(six)).toBe(six)
    story = addCast(addCast(story))
    expect(story.cast.map((c) => c.key)).toEqual(['c1', 'c2'])
    story = updateCast(story, 1, { name: 'Minh' })
    expect(story.cast[1]).toEqual({ key: 'c2', name: 'Minh', role: '', look: '', voice: '' })
    const full = addCast(story)
    expect(full.cast).toHaveLength(VIDEO_CAST_MAX)
    expect(addCast(full)).toBe(full)
  })

  it('xoá vai: vai sau dồn khoá; kịch bản bỏ người nói / trong cảnh của vai đã xoá, đổi khoá vai sau', () => {
    const out = removeCast(STORY, SCRIPT, 0)
    expect(out.story.cast.map((c) => [c.key, c.name])).toEqual([
      ['c1', 'Minh'],
      ['c2', ''],
    ])
    expect(out.script!.scenes.map((s) => [s.speaker, s.onScreen])).toEqual([
      ['', []],
      ['c1', ['c1']],
      ['c2', ['c2']],
    ])
    expect(out.script!.hookOptions.map((s) => s.speaker)).toEqual(['', 'c1'])
    expect(removeCast(STORY, null, 2)).toEqual({ story: { ...STORY, cast: STORY.cast.slice(0, 2) }, script: null })
    expect(removeCast(STORY, SCRIPT, 5)).toEqual({ story: STORY, script: SCRIPT })
  })

  it('mở đầu: chọn phương án thay mô tả / lời / người nói, giữ mốc giây; sửa tay → -1', () => {
    expect(selectedHook(SCRIPT)).toBe(0)
    const picked = hookPick(SCRIPT, 1)
    expect(picked.scenes[0]).toEqual(S(0, 5, 'Kết quả', 'Mịn liền nè', 'c2', ['c2']))
    expect(selectedHook(picked)).toBe(1)
    expect(selectedHook(updateScene(SCRIPT, 0, { line: 'Sửa tay' }))).toBe(-1)
    expect(hookPick(SCRIPT, 9)).toBe(SCRIPT)
  })

  it('người nói luôn trong cảnh; không bỏ được người nói khỏi "Trong cảnh"; bật / tắt vai khác theo thứ tự', () => {
    const s1 = setSceneSpeaker(SCRIPT, 2, 'c1')
    expect(s1.scenes[2]).toMatchObject({ speaker: 'c1', onScreen: ['c1', 'c3'] })
    expect(toggleOnScreen(s1, 2, 'c1')).toBe(s1)
    expect(toggleOnScreen(s1, 2, 'c3').scenes[2]!.onScreen).toEqual(['c1'])
    expect(toggleOnScreen(s1, 2, 'c2').scenes[2]!.onScreen).toEqual(['c1', 'c2', 'c3'])
    expect(setSceneSpeaker(SCRIPT, 0, '').scenes[0]).toMatchObject({ speaker: '', onScreen: ['c1'] })
  })

  it('thêm cảnh chia đôi (≤ 8); xoá cảnh chia lại thời gian; âm tiết từng cảnh; kịch bản trống', () => {
    const added = addSceneAfter(SCRIPT, 1)
    expect(added.scenes.map((s) => [s.startSec, s.endSec])).toEqual([
      [0, 5],
      [5, 7.5],
      [7.5, 10],
      [10, 15],
    ])
    expect(added.scenes[2]).toMatchObject({ shot: '', line: '', speaker: '', onScreen: [] })
    const eight = { ...SCRIPT, scenes: Array.from({ length: VIDEO_SCENES_MAX }, (_, i) => S(i, i + 1, 'x')) }
    expect(addSceneAfter(eight, 0)).toBe(eight)
    const removed = removeScene(SCRIPT, 1, 15)
    expect(removed.scenes.map((s) => [s.startSec, s.endSec])).toEqual([
      [0, 7.5],
      [7.5, 15],
    ])
    expect(removeScene({ ...SCRIPT, scenes: [S(0, 15, 'a')] }, 0, 15).scenes).toHaveLength(1)
    expect(sceneSpeech(S(0, 4, 'a', 'mua '.repeat(18).trim()))).toEqual({ used: 18, budget: 18, over: false })
    expect(sceneSpeech(S(0, 4, 'a', 'mua '.repeat(19).trim()))).toEqual({ used: 19, budget: 18, over: true })
    expect(emptyScript(20)).toEqual({ title: '', hookOptions: [], scenes: [S(0, 20, '')] })
  })

  it('cột Người nói theo kiểu giọng; tên ngắn của vai', () => {
    expect(speakerOptions('dialogue', STORY.cast)).toEqual([
      { value: '', label: 'Không lời' },
      { value: 'c1', label: 'Lan' },
      { value: 'c2', label: 'Minh' },
      { value: 'c3', label: 'Vai 3' },
    ])
    expect(speakerOptions('voiceover', STORY.cast)).toEqual([{ value: '', label: 'Giọng đọc' }])
    expect(speakerOptions('none', [])).toEqual([{ value: '', label: 'Không lời' }])
    expect(castLabel(STORY.cast, 'c2')).toBe('Minh')
    expect(castLabel(STORY.cast, 'c3')).toBe('Vai 3')
    expect(castLabel([], 'c1')).toBe('c1')
  })
})

describe('lib/studio-project: storyboard (Story 10.5)', () => {
  const img = (assetId: string, status: StudioImage['status']): StudioImage => ({
    assetId,
    url: status === 'ready' ? IMG : null,
    status,
    errorCode: status === 'failed' ? 'IMAGE_FAILED' : null,
  })
  const frame = (index: number, image: StudioImage | null, candidates: StudioImage[] = image ? [image] : []): VideoFrameDto => ({
    index,
    image,
    candidates,
    stale: false,
    refs: [],
  })
  const board = (frames: VideoFrameDto[]) => ({ storyboard: { frames } })

  it('hỏi lại mỗi 3 giây khi còn khung / phương án đang tạo; cảnh còn thiếu = chưa có khung hoặc khung lỗi', () => {
    expect(storyboardPollInterval(undefined)).toBe(false)
    expect(storyboardPollInterval(board([]))).toBe(false)
    expect(storyboardPollInterval(board([frame(0, img(REF, 'ready'))]))).toBe(false)
    expect(storyboardPollInterval(board([frame(0, img(REF, 'pending'))]))).toBe(STORYBOARD_POLL_MS)
    expect(storyboardPollInterval(board([frame(0, img(REF, 'ready'), [img(REF, 'ready'), img(REF2, 'pending')])]))).toBe(STORYBOARD_POLL_MS)
    const frames = [frame(0, img(REF, 'ready')), frame(1, null), frame(2, img(REF2, 'failed')), frame(3, img(REF3, 'pending'))]
    expect(framesToGenerate(board(frames))).toEqual([1, 2])
  })

  it('dòng "Dùng: …", câu khung mở đầu ở bước Video, tỉ lệ ô khung', () => {
    expect(frameRefsText([{ label: 'Sản phẩm — mặt trước' }, { label: 'Lan — chân dung' }])).toBe('Dùng: Sản phẩm — mặt trước, Lan — chân dung')
    expect(frameRefsText([])).toBe('Không có ảnh tham khảo — AI tự dựng cảnh')
    const opening = { assetId: REF, url: null, label: 'Khung mở đầu (cảnh 1)' }
    const approved = (storyboard: boolean, museImages = [opening]) => ({ approved: { ...state().approved, storyboard }, museImages })
    expect(museFrameNote(approved(true))).toBe('Có storyboard đã duyệt → khung cảnh 1 được gửi làm khung mở đầu')
    expect(museFrameNote(approved(true, []))).toBe('Khung cảnh 1 chưa dùng được → Muse tự dựng cảnh; tạo lại khung cảnh 1')
    expect(museFrameNote(approved(false))).toBe('Chưa duyệt storyboard → Muse tự dựng cảnh')
    expect(FRAME_ASPECT_CLASS).toEqual({ '9:16': 'aspect-[9/16]', '1:1': 'aspect-square', '16:9': 'aspect-video' })
  })
})

describe('lib/studio-project: từng cảnh rồi ghép (Story 10.6)', () => {
  const take = (status: VideoJobDto['status'], id = JOB.id): VideoJobDto => ({ ...(JOB as VideoJobDto), id, kind: 'scene', sceneIndex: 0, status })
  const clip = (index: number, over: Partial<VideoSceneClipDto> = {}): VideoSceneClipDto => ({
    index,
    prompt: 'Prompt cảnh đủ dài',
    promptManual: false,
    images: [],
    takes: [],
    pick: null,
    checked: false,
    stale: false,
    ready: false,
    ...over,
  })
  const holder = (scenes: VideoSceneClipDto[], montages: VideoJobDto[] = []) => ({ clips: { scenes, montages }, storyboard: { frames: [] } })
  const done = (index: number, over: Partial<VideoSceneClipDto> = {}) =>
    clip(index, { takes: [take('done')], pick: { jobId: JOB.id, video: 0 }, ready: true, ...over })

  it('hỏi lại mỗi 5 giây khi còn clip / video ghép đang chờ / đang tạo; khung đang tạo (3 giây) ưu tiên', () => {
    expect(clipsPollInterval(undefined)).toBe(false)
    expect(clipsPollInterval(holder([done(0)]))).toBe(false)
    expect(clipsPollInterval(holder([clip(0, { takes: [take('queued')] })]))).toBe(CLIPS_POLL_MS)
    expect(clipsPollInterval(holder([done(0)], [{ ...take('running'), kind: 'montage', sceneIndex: null }]))).toBe(CLIPS_POLL_MS)
    expect(projectPollInterval(holder([clip(0, { takes: [take('running')] })]))).toBe(CLIPS_POLL_MS)
    const pendingFrame = { index: 0, image: { assetId: REF, url: null, status: 'pending' as const, errorCode: null }, candidates: [], stale: false, refs: [] }
    expect(projectPollInterval({ ...holder([clip(0, { takes: [take('running')] })]), storyboard: { frames: [pendingFrame] } })).toBe(STORYBOARD_POLL_MS)
    expect(projectPollInterval(undefined)).toBe(false)
  })

  it('cảnh còn thiếu = chưa có clip đã chọn và không còn lượt đang chạy; nút Ghép cần mọi cảnh có clip (≥ 2 cảnh)', () => {
    const scenes = [done(0, { checked: true }), clip(1), clip(2, { takes: [take('running')] }), clip(3, { takes: [take('failed')] }), done(4, { stale: true })]
    expect(clipsToGenerate(holder(scenes))).toEqual([1, 3])
    expect(montageState(holder(scenes))).toEqual({ ready: false, missing: [1, 2, 3], unchecked: [4], stale: [4], running: false })
    expect(montageState(holder([done(0, { checked: true }), done(1)]))).toMatchObject({ ready: true, missing: [], unchecked: [1] })
    expect(montageState(holder([done(0)])).ready).toBe(false)
    expect(sceneListText([0, 2, 3])).toBe('1, 3, 4')
    expect(takeStatusText({ status: 'queued' })).toBe('Đang chờ tới lượt…')
    expect(takeStatusText({ status: 'running' })).toContain('Muse đang tạo clip')
    expect(takeStatusText({ status: 'done' })).toBeNull()
  })

  it('một lần chỉ tới 30 giây: thẻ Tự viết prompt, Tạo lại; video ghép / clip cảnh không Tạo lại', () => {
    expect(DURATION_OPTIONS.map((o) => o.id)).toEqual(['5', '10', '15', '20', '30', '45', '60'])
    expect(ONE_SHOT_DURATION_OPTIONS.map((o) => o.id)).toEqual(['5', '10', '15', '20', '30'])
    expect([oneShotAllowed(30), oneShotAllowed(45)]).toEqual([true, false])
    const job = JOB as VideoJobDto
    expect(canRecreateJob(job)).toBe(true)
    expect(canRecreateJob({ ...job, kind: 'montage' })).toBe(false)
    expect(canRecreateJob({ ...job, kind: 'scene' })).toBe(false)
    expect(canRecreateJob({ ...job, durationSec: 45 })).toBe(false)
    expect(jobMeta({ aspect: '9:16', durationSec: 29.5, referenceCount: 0 })).toBe('9:16 · 29,5 giây')
  })
})
