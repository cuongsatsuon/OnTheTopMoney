// Story 10.4 — phần thuần của thư viện Xưởng video phía web: đường dẫn màn nhân vật (`?du-an=`), hỏi lại khi còn ô ảnh
// đang tạo, câu ô ảnh lỗi, góc còn thiếu, mô tả vai khác nhân vật, câu xác nhận xoá, body "Tạo nhân vật từ vai này" (khớp
// schema server), gắn / bỏ nhân vật cho vai, vai trò ảnh của brief dự án.
import { describe, expect, it } from 'vitest'
import { CreateStudioCharacterRequest, PatchVideoProjectRequest, VIDEO_CHARACTER_NAME_MAX, type StudioCharacterDto, type StudioImage } from '@ottm/shared'
import { PROJECT_ROLE_OPTIONS } from './studio'
import {
  LIBRARY_POLL_MS,
  characterFromRole,
  characterImages,
  characterPath,
  deleteCharacterText,
  deleteProductSetText,
  libraryPollInterval,
  lookDiffers,
  missingAngles,
  studioImageFailure,
} from './studio-library'
import { withLink } from './studio-project'

const ID = '0190a0a0-0000-7000-8000-0000000000c1'
const ID2 = '0190a0a0-0000-7000-8000-0000000000c2'
const PROJECT = '0190a0a0-0000-7000-8000-0000000000aa'
const img = (n: number, status: StudioImage['status'] = 'ready'): StudioImage => ({
  assetId: `0190a0a0-0000-7000-8000-00000000000${n}`,
  url: status === 'ready' ? `https://res.cloudinary.com/demo/image/upload/${n}.jpg` : null,
  status,
  errorCode: status === 'failed' ? 'IMAGE_FAILED' : null,
})
const character = (patch: Partial<Pick<StudioCharacterDto, 'candidates' | 'angles'>> = {}) => ({
  candidates: [],
  angles: { front: null, left: null, right: null, profile: null, body: null },
  ...patch,
})

describe('lib/studio-library', () => {
  it('đường dẫn màn nhân vật: mở từ dự án → kèm ?du-an=', () => {
    expect(characterPath(ID)).toBe(`/xuong-video/nhan-vat/${ID}`)
    expect(characterPath(ID, PROJECT)).toBe(`/xuong-video/nhan-vat/${ID}?du-an=${PROJECT}`)
    expect(characterPath(ID, null)).toBe(`/xuong-video/nhan-vat/${ID}`)
  })

  it('hỏi lại mỗi 3 giây chỉ khi còn ô ảnh đang tạo (phương án hoặc góc)', () => {
    expect(libraryPollInterval(undefined)).toBe(false)
    expect(libraryPollInterval([])).toBe(false)
    expect(libraryPollInterval(character({ candidates: [img(1), img(2, 'failed')] }))).toBe(false)
    expect(libraryPollInterval(character({ candidates: [img(1, 'pending')] }))).toBe(LIBRARY_POLL_MS)
    const angles = { ...character().angles, front: img(1), body: img(2, 'pending') }
    expect(libraryPollInterval([character(), character({ angles })])).toBe(LIBRARY_POLL_MS)
    expect(characterImages(character({ candidates: [img(3)], angles })).map((i) => i.assetId)).toEqual([img(3).assetId, img(1).assetId, img(2).assetId])
  })

  it('câu ô ảnh lỗi: ảnh không còn / AI lỗi / OpenAI từ chối', () => {
    expect(studioImageFailure({ url: null, errorCode: 'IMAGE_FAILED' })).toMatch(/không còn/)
    expect(studioImageFailure({ url: null, errorCode: 'IMAGE_REJECTED' })).toBe('OpenAI từ chối mô tả này.')
  })

  it('góc còn thiếu (chưa ready); mô tả vai khác mô tả nhân vật (bỏ qua hoa thường, khoảng trắng, ô trống)', () => {
    const angles = { front: img(1), left: img(2), right: img(3, 'pending'), profile: null, body: img(4, 'failed') }
    expect(missingAngles({ angles })).toEqual(['right', 'profile', 'body'])
    expect(missingAngles({ angles: { front: img(1), left: img(2), right: img(3), profile: img(5), body: img(6) } })).toEqual([])
    expect(lookDiffers('Cô gái  tóc ngắn', 'cô gái tóc ngắn')).toBe(false)
    expect(lookDiffers('', 'Cô gái tóc ngắn')).toBe(false)
    expect(lookDiffers('Cô gái tóc ngắn', '')).toBe(false)
    expect(lookDiffers('Cô gái tóc ngắn', 'Chàng trai đeo kính')).toBe(true)
  })

  it('câu xác nhận xoá nêu số dự án đang dùng', () => {
    expect(deleteCharacterText({ name: 'Lan', usedBy: 2 })).toMatch(/«Lan» đang dùng trong 2 dự án/)
    expect(deleteCharacterText({ name: '  ', usedBy: 0 })).toMatch(/«Nhân vật chưa đặt tên» bị xoá/)
    expect(deleteProductSetText({ name: 'Serum', usedBy: 1 })).toMatch(/đang dùng trong 1 dự án/)
    expect(deleteProductSetText({ name: 'Serum', usedBy: 0 })).toBe('«Serum» bị xoá khỏi thư viện.')
  })

  it('"Tạo nhân vật từ vai này": tên / mô tả / giọng của vai, tên trống → tên dự phòng, cắt theo trần — khớp schema server', () => {
    const body = characterFromRole({ name: ' Lan ', look: ' Cô gái 25 tuổi ', voice: 'nữ' }, 'Vai 1')
    expect(body).toEqual({ name: 'Lan', look: 'Cô gái 25 tuổi', voice: 'nữ' })
    expect(CreateStudioCharacterRequest.safeParse(body).success).toBe(true)
    const fallback = characterFromRole({ name: '', look: '', voice: '' }, 'Vai 2')
    expect(fallback.name).toBe('Vai 2')
    expect(CreateStudioCharacterRequest.safeParse(fallback).success).toBe(true)
    expect(characterFromRole({ name: 'x'.repeat(80), look: '', voice: '' }, 'Vai 1').name).toHaveLength(VIDEO_CHARACTER_NAME_MAX)
  })

  it('gắn / đổi / bỏ nhân vật cho vai — body PATCH khớp schema; vai trò ảnh của brief dự án không còn "nhân vật"', () => {
    const one = withLink({}, 'c1', ID)
    const two = withLink(one, 'c2', ID2)
    expect(two).toEqual({ c1: ID, c2: ID2 })
    expect(withLink(two, 'c1', null)).toEqual({ c2: ID2 })
    expect(one).toEqual({ c1: ID })
    expect(PatchVideoProjectRequest.safeParse({ revision: 3, characterLinks: two }).success).toBe(true)
    expect(PROJECT_ROLE_OPTIONS.map((o) => o.value)).toEqual(['product', 'style'])
  })
})
