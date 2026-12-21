// Thư viện Xưởng video (Story 10.4) phía web: nhân vật (`/studio/characters`) + bộ ảnh sản phẩm thật
// (`/studio/product-sets`). Màn `/xuong-video/thu-vien` (2 tab), màn nhân vật `/xuong-video/nhan-vat/:id` (lưu tự động
// 800 ms, 409 → tải lại; hỏi lại mỗi `LIBRARY_POLL_MS` khi còn ô ảnh đang tạo) và bước 3 "Nhân vật" của dự án dùng chung.
// Phần thuần (đường dẫn, polling, câu xác nhận, cảnh báo của vai, body tạo nhân vật từ vai) tách khỏi hook để test được
// (studio-library.test.ts). Không log mô tả nhân vật.
import {
  StudioCharacterDto,
  StudioCharactersResponse,
  StudioProductSetDto,
  StudioProductSetsResponse,
  VIDEO_CHARACTER_EXTRA_ANGLES,
  VIDEO_CHARACTER_NAME_MAX,
  VIDEO_CHARACTER_VOICE_MAX,
  VIDEO_LOOK_MAX,
  type CreateStudioCharacterRequest,
  type CreateStudioProductSetRequest,
  type PatchStudioProductSetRequest,
  type StudioImage,
  type VideoCastMemberDraft,
  type VideoCharacterExtraAngle,
} from '@ottm/shared'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiFetch } from './api'
import { imageFailureText } from './composer'

export const STUDIO_CHARACTERS_KEY = ['studio', 'characters'] as const
export const STUDIO_PRODUCT_SETS_KEY = ['studio', 'product-sets'] as const
export const studioCharacterKey = (id: string) => ['studio', 'character', id] as const
/** Còn ô ảnh đang tạo → hỏi lại mỗi 3 giây. */
export const LIBRARY_POLL_MS = 3_000
export const LIBRARY_PATH = '/xuong-video/thu-vien'
export const CHARACTER_EDIT_NOTE = 'Sửa mô tả sau khi đã có ảnh không tự vẽ lại — bấm Tạo lại nếu muốn ảnh theo mô tả mới'

/** Màn nhân vật; mở từ dự án → kèm `?du-an=` để có nút "← Quay lại dự án". */
export const characterPath = (id: string, projectId?: string | null) => `/xuong-video/nhan-vat/${id}${projectId ? `?du-an=${projectId}` : ''}`

/* ---------- Phần thuần ---------- */

type ImageHolder = Pick<StudioCharacterDto, 'candidates' | 'angles'>

/** Mọi ô ảnh của nhân vật (phương án + 5 góc). */
export const characterImages = (c: ImageHolder): StudioImage[] => [...c.candidates, ...Object.values(c.angles).filter((a): a is StudioImage => a !== null)]

/** `refetchInterval`: còn ô `pending` → `LIBRARY_POLL_MS`, không thì tắt. */
export function libraryPollInterval(items: readonly ImageHolder[] | ImageHolder | undefined): number | false {
  if (!items) return false
  const list = Array.isArray(items) ? items : [items as ImageHolder]
  return list.some((c) => characterImages(c).some((i) => i.status === 'pending')) ? LIBRARY_POLL_MS : false
}

/** Câu cho ô ảnh lỗi. */
export const studioImageFailure = (image: Pick<StudioImage, 'url' | 'errorCode'>) =>
  image.url === null && image.errorCode === 'IMAGE_FAILED' ? 'Ảnh không còn hoặc AI gặp lỗi — tạo lại.' : imageFailureText(image.errorCode ?? 'IMAGE_FAILED')

/** Góc phụ chưa có ảnh `ready` (cảnh báo ở bước 3). */
export const missingAngles = (c: Pick<StudioCharacterDto, 'angles'>): VideoCharacterExtraAngle[] =>
  VIDEO_CHARACTER_EXTRA_ANGLES.filter((a) => c.angles[a]?.status !== 'ready')

const norm = (text: string) => text.replace(/\s+/g, ' ').trim().toLocaleLowerCase('vi')
/** Mô tả của vai khác mô tả nhân vật đã gắn (cả hai có chữ) → prompt sẽ dùng mô tả của nhân vật. */
export const lookDiffers = (roleLook: string, characterLook: string) => norm(roleLook) !== '' && norm(characterLook) !== '' && norm(roleLook) !== norm(characterLook)

/** Câu xác nhận xoá nhân vật (nêu số dự án đang dùng). */
export function deleteCharacterText(c: Pick<StudioCharacterDto, 'name' | 'usedBy'>): string {
  const name = c.name.trim() || 'Nhân vật chưa đặt tên'
  return c.usedBy > 0
    ? `«${name}» đang dùng trong ${c.usedBy} dự án — các dự án đó phải chọn lại nhân vật và duyệt lại. Không khôi phục được.`
    : `«${name}» bị xoá khỏi thư viện, không khôi phục được.`
}

/** Câu xác nhận xoá bộ ảnh sản phẩm. */
export function deleteProductSetText(s: Pick<StudioProductSetDto, 'name' | 'usedBy'>): string {
  return s.usedBy > 0
    ? `«${s.name}» đang dùng trong ${s.usedBy} dự án — brief của các dự án đó phải chọn bộ khác. Ảnh đã tải vẫn giữ trong dự án.`
    : `«${s.name}» bị xoá khỏi thư viện.`
}

/** "Tạo nhân vật từ vai này": tên + mô tả + giọng của vai (cắt theo trần của thư viện). */
export function characterFromRole(member: Pick<VideoCastMemberDraft, 'name' | 'look' | 'voice'>, fallbackName: string): CreateStudioCharacterRequest {
  return {
    name: (member.name.trim() || fallbackName).slice(0, VIDEO_CHARACTER_NAME_MAX),
    look: member.look.trim().slice(0, VIDEO_LOOK_MAX),
    voice: member.voice.trim().slice(0, VIDEO_CHARACTER_VOICE_MAX),
  }
}

/** Ảnh chân dung chính (để hiện ở thẻ / bước 3). */
export const portraitOf = (c: Pick<StudioCharacterDto, 'angles'>) => c.angles.front

/* ---------- Hook ---------- */

export function useStudioCharacters() {
  return useQuery({
    queryKey: STUDIO_CHARACTERS_KEY,
    queryFn: ({ signal }) => apiFetch('/studio/characters', { schema: StudioCharactersResponse, signal }),
    refetchInterval: (q) => libraryPollInterval(q.state.data?.characters),
  })
}

/** Một nhân vật (`staleTime: Infinity`: bản trên màn chỉ đổi qua lưu / 409 / hỏi lại khi còn ảnh đang tạo). */
export function useStudioCharacter(id: string) {
  return useQuery({
    queryKey: studioCharacterKey(id),
    queryFn: ({ signal }) => apiFetch(`/studio/characters/${id}`, { schema: StudioCharacterDto, signal }),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => libraryPollInterval(q.state.data),
  })
}

export function useStudioProductSets() {
  return useQuery({
    queryKey: STUDIO_PRODUCT_SETS_KEY,
    queryFn: ({ signal }) => apiFetch('/studio/product-sets', { schema: StudioProductSetsResponse, signal }),
  })
}

/**
 * Sửa / xoá nhân vật hoặc bộ ảnh sản phẩm làm đổi trạng thái duyệt / "đã đổi" / ảnh gửi Muse của dự án đang dùng chúng
 * (dấu bước chứa `revision` của nhân vật) → đánh dấu cũ cả cache dự án (`['studio','project',id]`, `staleTime: Infinity`)
 * để quay lại dự án thì tải lại. Tiền tố `['studio','project']` không trùng danh sách `['studio','projects']`.
 */
export function invalidateStudioLibrary(qc: QueryClient, key: readonly unknown[]): void {
  void qc.invalidateQueries({ queryKey: key })
  void qc.invalidateQueries({ queryKey: ['studio', 'project'] })
}

export function useCreateCharacter() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateStudioCharacterRequest) => apiFetch('/studio/characters', { method: 'POST', body, schema: StudioCharacterDto }),
    onSuccess: (dto) => {
      qc.setQueryData(studioCharacterKey(dto.id), dto)
      void qc.invalidateQueries({ queryKey: STUDIO_CHARACTERS_KEY })
    },
  })
}

export function useDeleteCharacter() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/studio/characters/${id}`, { method: 'DELETE' }),
    onSuccess: () => invalidateStudioLibrary(qc, STUDIO_CHARACTERS_KEY),
  })
}

export function useCreateProductSet() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateStudioProductSetRequest) => apiFetch('/studio/product-sets', { method: 'POST', body, schema: StudioProductSetDto }),
    onSuccess: () => invalidateStudioLibrary(qc, STUDIO_PRODUCT_SETS_KEY),
  })
}

export function usePatchProductSet() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PatchStudioProductSetRequest }) =>
      apiFetch(`/studio/product-sets/${id}`, { method: 'PATCH', body, schema: StudioProductSetDto }),
    onSuccess: () => invalidateStudioLibrary(qc, STUDIO_PRODUCT_SETS_KEY),
  })
}

export function useDeleteProductSet() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/studio/product-sets/${id}`, { method: 'DELETE' }),
    onSuccess: () => invalidateStudioLibrary(qc, STUDIO_PRODUCT_SETS_KEY),
  })
}
