// Story 10.1 phía web: phần thuần của Xưởng video — polling thư viện, URL tải về, nhãn, lỗi prompt, body gửi server,
// trạng thái thẻ Tài khoản Muse.
import { CreateVideoJobRequest, VIDEO_PROMPT_MAX, VIDEO_REFERENCE_MAX, VideoPromptRequest } from '@ottm/shared'
import { describe, expect, it } from 'vitest'
import {
  EMPTY_STUDIO_FORM,
  STUDIO_POLL_MS,
  canAddReference,
  createJobBody,
  formatBytes,
  jobMeta,
  jobsPollInterval,
  museCardState,
  promptBody,
  promptIssue,
  videoDownloadUrl,
  videoFileName,
} from './studio'

const URL_ = 'https://res.cloudinary.com/demo/video/upload/v17/ottm/public/0190.mp4'
const PAGE = '0190a0a0-0000-7000-8000-000000000001'
const REF = '0190a0a0-0000-7000-8000-000000000002'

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

  it('body tạo video / AI viết prompt khớp schema server; ý tưởng trống bỏ khoá', () => {
    const form = { ...EMPTY_STUDIO_FORM, idea: '  Serum buổi sáng ', prompt: ' A slow orbit shot ', referenceAssetIds: [REF] }
    const body = createJobBody(form)
    expect(body).toEqual({ idea: 'Serum buổi sáng', prompt: 'A slow orbit shot', aspect: '9:16', durationSec: 10, referenceAssetIds: [REF] })
    expect(CreateVideoJobRequest.safeParse(body).success).toBe(true)
    expect(createJobBody({ ...form, idea: '  ' })).not.toHaveProperty('idea')
    const prompt = promptBody(form, [PAGE])
    expect(prompt).toEqual({ idea: 'Serum buổi sáng', aspect: '9:16', durationSec: 10, hasReference: true, pageIds: [PAGE] })
    expect(VideoPromptRequest.safeParse(prompt).success).toBe(true)
    expect(promptBody({ ...form, referenceAssetIds: [] }, [])).toEqual({ idea: 'Serum buổi sáng', aspect: '9:16', durationSec: 10, hasReference: false })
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
