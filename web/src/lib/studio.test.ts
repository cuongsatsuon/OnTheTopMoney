// Story 10.1 / 10.2 phía web: phần thuần của Xưởng video — polling thư viện, URL tải về, nhãn, lỗi prompt, body gửi
// server (kịch bản / ghép prompt / tạo / tạo lại), sửa kịch bản (chọn mở đầu, thêm / xoá cảnh, đếm âm tiết), nháp
// `sessionStorage`, dựng nháp từ video cũ, trạng thái thẻ Tài khoản Muse.
import {
  CreateVideoJobRequest,
  VIDEO_PROMPT_MAX,
  VIDEO_REFERENCE_MAX,
  VIDEO_SCENES_MAX,
  VideoPromptRequest,
  VideoScriptRequest,
  type VideoJobDto,
  type VideoScript,
} from '@ottm/shared'
import { describe, expect, it } from 'vitest'
import {
  EMPTY_DRAFT,
  STUDIO_DRAFT_KEY,
  STUDIO_POLL_MS,
  addRef,
  addSceneAfter,
  briefIssue,
  canAddReference,
  canReuseScript,
  createJobBody,
  draftFromJob,
  formatBytes,
  hookPick,
  jobMeta,
  jobsPollInterval,
  loadDraft,
  museCardState,
  promptBody,
  promptIssue,
  recreateJobBody,
  removeScene,
  saveDraft,
  scriptBody,
  scriptIssue,
  selectedHook,
  promptFingerprint,
  promptStale,
  setRefRole,
  speechCount,
  updateScene,
  videoDownloadUrl,
  videoFileName,
  type StudioDraft,
} from './studio'

const URL_ = 'https://res.cloudinary.com/demo/video/upload/v17/ottm/public/0190.mp4'
const PAGE = '0190a0a0-0000-7000-8000-000000000001'
const REF = '0190a0a0-0000-7000-8000-000000000002'
const REF2 = '0190a0a0-0000-7000-8000-000000000003'
const IMG = 'https://res.cloudinary.com/demo/image/upload/a.jpg'

const SCRIPT: VideoScript = {
  title: 'Serum cứu da khô',
  hookOptions: [
    { startSec: 0, endSec: 3, shot: 'Hỏi', line: 'Da khô hả?' },
    { startSec: 0, endSec: 3, shot: 'Kết quả', line: 'Mịn liền nè' },
  ],
  scenes: [
    { startSec: 0, endSec: 3, shot: 'Hỏi', line: 'Da khô hả?' },
    { startSec: 3, endSec: 8, shot: 'Giới thiệu', line: 'Serum B5 nè' },
    { startSec: 8, endSec: 15, shot: 'Kêu gọi', line: 'Nhắn shop nha' },
  ],
}
const DRAFT: StudioDraft = {
  ...EMPTY_DRAFT,
  productName: ' Serum B5 ',
  idea: '  Serum buổi sáng ',
  refs: [
    { assetId: REF, url: IMG, role: 'product' },
    { assetId: REF2, url: IMG, role: 'character' },
  ],
  script: SCRIPT,
  prompt: ' 0.0–3.0 s: A close-up ',
}

function memoryStorage() {
  const map = new Map<string, string>()
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), map }
}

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

  it('brief / body kịch bản / ghép prompt / tạo video khớp schema server; ảnh theo đúng thứ tự brief', () => {
    expect(briefIssue(EMPTY_DRAFT)).toMatch(/tên sản phẩm/)
    expect(briefIssue({ productName: 'x', idea: ' ' })).toMatch(/ý tưởng/)
    expect(briefIssue(DRAFT)).toBeNull()
    const script = scriptBody(DRAFT, [PAGE])
    expect(script.brief).toMatchObject({ productName: 'Serum B5', idea: 'Serum buổi sáng', pageIds: [PAGE], references: [{ assetId: REF, role: 'product' }, { assetId: REF2, role: 'character' }] })
    expect(VideoScriptRequest.safeParse(script).success).toBe(true)
    expect(scriptBody(DRAFT, []).brief).not.toHaveProperty('pageIds')
    const prompt = promptBody({ ...DRAFT, script: SCRIPT }, [])
    expect(VideoPromptRequest.safeParse(prompt).success).toBe(true)
    const body = createJobBody(DRAFT, [PAGE])
    expect(body).toMatchObject({ idea: 'Serum buổi sáng', prompt: '0.0–3.0 s: A close-up', aspect: '9:16', durationSec: 15, referenceAssetIds: [REF, REF2], script: SCRIPT })
    expect(body.brief?.references?.map((r) => r.assetId)).toEqual(body.referenceAssetIds)
    expect(CreateVideoJobRequest.safeParse(body).success).toBe(true)
    // Tự viết prompt: như 10.1, không brief / kịch bản; ý tưởng trống bỏ khoá.
    const manual = createJobBody({ ...DRAFT, manual: true, idea: '  ' }, [PAGE])
    expect(manual).toEqual({ prompt: '0.0–3.0 s: A close-up', aspect: '9:16', durationSec: 15, referenceAssetIds: [REF, REF2] })
    expect(CreateVideoJobRequest.safeParse(manual).success).toBe(true)
  })

  it('ảnh tham khảo: mặc định sản phẩm, không trùng, trần; chỉ một ảnh nhân vật', () => {
    let refs = addRef([], { id: REF, url: IMG })
    expect(refs).toEqual([{ assetId: REF, url: IMG, role: 'product' }])
    expect(addRef(refs, { id: REF, url: IMG })).toHaveLength(1)
    refs = addRef(refs, { id: REF2, url: IMG })
    refs = setRefRole(refs, 0, 'character')
    expect(refs.map((r) => r.role)).toEqual(['character', 'product'])
    refs = setRefRole(refs, 1, 'character')
    expect(refs.map((r) => r.role)).toEqual(['product', 'character'])
    const full = Array.from({ length: VIDEO_REFERENCE_MAX }, (_, i) => ({ assetId: `0190a0a0-0000-7000-8000-00000000001${i}`, url: IMG, role: 'product' as const }))
    expect(addRef(full, { id: REF, url: IMG })).toHaveLength(VIDEO_REFERENCE_MAX)
  })

  it('sửa kịch bản: chọn mở đầu giữ mốc giây; thêm cảnh chia đôi; xoá cảnh chia lại thời gian; lỗi mốc lệch', () => {
    expect(selectedHook(SCRIPT)).toBe(0)
    const picked = hookPick(SCRIPT, 1)
    expect(picked.scenes[0]).toEqual({ startSec: 0, endSec: 3, shot: 'Kết quả', line: 'Mịn liền nè' })
    expect(selectedHook(picked)).toBe(1)
    expect(selectedHook(updateScene(picked, 0, { line: 'khác' }))).toBe(-1)
    const added = addSceneAfter(SCRIPT, 1)
    expect(added.scenes.map((s) => [s.startSec, s.endSec, s.shot])).toEqual([
      [0, 3, 'Hỏi'],
      [3, 5.5, 'Giới thiệu'],
      [5.5, 8, ''],
      [8, 15, 'Kêu gọi'],
    ])
    expect(scriptIssue(added, 15)).toMatch(/mô tả cảnh/i)
    const full = { ...SCRIPT, scenes: Array.from({ length: VIDEO_SCENES_MAX }, (_, i) => ({ startSec: i, endSec: i + 1, shot: 'x', line: '' })) }
    expect(addSceneAfter(full, 0)).toBe(full)
    const removed = removeScene(SCRIPT, 1, 15)
    expect(removed.scenes.map((s) => [s.startSec, s.endSec])).toEqual([
      [0, 4.5],
      [4.5, 15],
    ])
    expect(removeScene({ ...SCRIPT, scenes: SCRIPT.scenes.slice(0, 1) }, 0, 15).scenes).toHaveLength(1)
    expect(scriptIssue(SCRIPT, 15)).toBeNull()
    expect(scriptIssue(SCRIPT, 30)).toMatch(/Chia lại thời gian/)
    expect(scriptIssue(updateScene(SCRIPT, 1, { startSec: 4 }), 15)).toMatch(/nối liền/)
    expect(scriptIssue(null, 15)).toMatch(/Chưa có/)
  })

  it('cảnh ngắn hơn 1,5 giây → báo (server sẽ gộp), không để kịch bản đổi ngầm', () => {
    const short = { ...SCRIPT, scenes: [SCRIPT.scenes[0]!, { ...SCRIPT.scenes[1]!, endSec: 4 }, { ...SCRIPT.scenes[2]!, startSec: 4 }] }
    expect(scriptIssue(short, 15)).toMatch(/Cảnh 2 ngắn hơn 1.5 giây/)
  })

  it('prompt cũ: đổi kịch bản / ảnh / giọng sau khi ghép → promptStale; ghép lại hoặc tự viết → không', () => {
    const fresh: StudioDraft = { ...DRAFT, promptSource: promptFingerprint(DRAFT) }
    expect(promptStale(fresh)).toBe(false)
    expect(promptStale(DRAFT)).toBe(true) // nháp cũ chưa có dấu vân tay
    expect(promptStale({ ...fresh, script: updateScene(SCRIPT, 1, { line: 'Lời mới' }) })).toBe(true)
    expect(promptStale({ ...fresh, refs: fresh.refs.slice(0, 1) })).toBe(true)
    expect(promptStale({ ...fresh, voice: 'none' })).toBe(true)
    expect(promptStale({ ...fresh, prompt: 'sửa tay prompt' })).toBe(false)
    expect(promptStale({ ...fresh, manual: true, script: null })).toBe(false)
  })

  it('bộ đếm lời: X / Y âm tiết, vượt thì báo', () => {
    expect(speechCount(SCRIPT, 15)).toEqual({ used: 9, budget: 67, over: false })
    const long = updateScene(SCRIPT, 2, { line: 'nha '.repeat(70) })
    expect(speechCount(long, 15).over).toBe(true)
  })

  it('nháp sessionStorage: lưu / nạp lại; JSON hỏng, sai shape, lỗi bộ nhớ → null / bỏ qua', () => {
    const store = memoryStorage()
    expect(loadDraft(store)).toBeNull()
    const editing = { ...DRAFT, step: 2 as const, script: addSceneAfter(SCRIPT, 0) }
    saveDraft(store, editing)
    expect(loadDraft(store)).toEqual(editing)
    saveDraft(store, { ...DRAFT, step: 2, script: null })
    expect(loadDraft(store)?.step).toBe(1)
    store.map.set(STUDIO_DRAFT_KEY, '{hỏng')
    expect(loadDraft(store)).toBeNull()
    store.map.set(STUDIO_DRAFT_KEY, JSON.stringify({ ...DRAFT, format: 'tiktok' }))
    expect(loadDraft(store)).toBeNull()
    store.map.set(STUDIO_DRAFT_KEY, JSON.stringify({ ...DRAFT, refs: [{ assetId: REF }] }))
    expect(loadDraft(store)).toBeNull()
    expect(loadDraft({ getItem: () => { throw new Error('private') } })).toBeNull()
    expect(() => saveDraft({ setItem: () => { throw new Error('quota') } }, DRAFT)).not.toThrow()
  })

  it('Tạo lại / Dùng lại kịch bản từ video cũ; ảnh đã xoá bỏ khỏi brief', () => {
    const brief = scriptBody(DRAFT, []).brief
    const job = {
      id: '0190a0a0-0000-7000-8000-0000000000aa',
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
      brief: { ...brief, benefits: '', offer: '', character: '', music: true, references: brief.references ?? [] },
      script: SCRIPT,
    } as VideoJobDto
    const again = recreateJobBody(job)
    expect(again).toMatchObject({ idea: 'Serum buổi sáng', prompt: 'Prompt cũ dài đủ', referenceAssetIds: [REF, REF2], script: SCRIPT })
    expect(CreateVideoJobRequest.safeParse(again).success).toBe(true)
    expect(canReuseScript(job)).toBe(true)
    const loaded = draftFromJob(job)!
    expect(loaded.dropped).toBe(1)
    expect(loaded.draft).toMatchObject({ step: 2, manual: false, productName: 'Serum B5', script: SCRIPT, prompt: '', refs: [{ assetId: REF, url: IMG, role: 'product' }] })
    const plain = { ...job, brief: null, script: null }
    expect(canReuseScript(plain)).toBe(false)
    expect(draftFromJob(plain)).toBeNull()
    expect(recreateJobBody(plain)).toEqual({ idea: 'Serum buổi sáng', prompt: 'Prompt cũ dài đủ', aspect: '9:16', durationSec: 15, referenceAssetIds: [REF, REF2] })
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
