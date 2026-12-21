// Phần giao diện dùng chung của thư viện Xưởng video (Story 10.4): ô ảnh (sẵn sàng / đang tạo / lỗi), ảnh nhân vật thu
// nhỏ (chân dung + 4 góc), hộp "Bộ ảnh sản phẩm" (tên + 3 ô tải ảnh chụp thật, mặt trước bắt buộc) và hộp "Chọn từ thư
// viện" (nhân vật đã có chân dung chính). Dùng ở `/xuong-video/thu-vien`, `/xuong-video/nhan-vat/:id` và bước 1 / 3 của
// dự án video.
import { ImagePlus, Loader2, UserRound, X } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  VIDEO_CHARACTER_ANGLE_LABEL,
  VIDEO_CHARACTER_EXTRA_ANGLES,
  VIDEO_PRODUCT_ANGLE_LABEL,
  VIDEO_PRODUCT_ANGLES,
  VIDEO_PRODUCT_SET_NAME_MAX,
  type StudioCharacterDto,
  type StudioImage,
  type StudioProductSetDto,
  type VideoProductAngle,
} from '@ottm/shared'
import { IMAGE_ACCEPT, composerErrorMessage, imageFileIssue, useUploadPostImage } from '../lib/composer'
import { portraitOf, studioImageFailure, useCreateProductSet, usePatchProductSet, useStudioCharacters } from '../lib/studio-library'
import { Button, EmptyState, Field, Input, Modal, cn } from './ui'

/* ---------- Ô ảnh ---------- */

/** Một ô ảnh của thư viện: ảnh / "Đang tạo…" / câu lỗi / trống. */
export function StudioImageTile({ image, label, className, empty = 'Chưa có ảnh' }: { image: StudioImage | null; label: string; className?: string; empty?: string }) {
  return (
    <div className={cn('relative overflow-hidden rounded-md border border-border bg-slate-50', className)}>
      {image?.status === 'ready' && image.url ? (
        <img src={image.url} alt={label} className="h-full w-full object-cover" />
      ) : image?.status === 'pending' ? (
        <span className="flex h-full flex-col items-center justify-center gap-1 px-1 text-center text-[11px] text-muted-foreground">
          <Loader2 size={16} className="animate-spin" /> Đang tạo…
        </span>
      ) : image ? (
        <span className="flex h-full items-center justify-center px-2 text-center text-[11px] text-danger">{studioImageFailure(image)}</span>
      ) : (
        <span className="flex h-full items-center justify-center px-1 text-center text-[11px] text-muted-foreground">{empty}</span>
      )}
    </div>
  )
}

/** Chân dung chính + 4 góc phụ thu nhỏ của một nhân vật. */
export function CharacterThumbs({ character, size = 'md' }: { character: Pick<StudioCharacterDto, 'angles' | 'name'>; size?: 'sm' | 'md' }) {
  const big = size === 'md' ? 'h-24 w-24' : 'h-16 w-16'
  const small = size === 'md' ? 'h-11 w-11' : 'h-8 w-8'
  return (
    <div className="flex items-start gap-2">
      <StudioImageTile image={portraitOf(character)} label={`${character.name} — chân dung`} className={cn('shrink-0', big)} empty="Chưa có chân dung" />
      <div className="grid grid-cols-2 gap-1">
        {VIDEO_CHARACTER_EXTRA_ANGLES.map((a) => (
          <StudioImageTile key={a} image={character.angles[a]} label={`${character.name} — ${VIDEO_CHARACTER_ANGLE_LABEL[a]}`} className={small} empty="" />
        ))}
      </div>
    </div>
  )
}

/* ---------- Bộ ảnh sản phẩm ---------- */

type SlotImage = { assetId: string; url: string | null } | null

/**
 * Hộp tạo / sửa bộ ảnh sản phẩm: tên + 3 ô (Mặt trước bắt buộc, Mặt bên, Cận nhãn) — chỉ ảnh chụp thật tải lên.
 * `editing` = bộ đang sửa (null = tạo mới). `onSaved` nhận bộ vừa lưu (bước 1 tự chọn bộ mới).
 */
export function ProductSetDialog({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean
  editing: StudioProductSetDto | null
  onClose: () => void
  onSaved?: (set: StudioProductSetDto) => void
}) {
  const create = useCreateProductSet()
  const patch = usePatchProductSet()
  const upload = useUploadPostImage()
  const [name, setName] = useState('')
  const [slots, setSlots] = useState<Record<VideoProductAngle, SlotImage>>({ front: null, side: null, label: null })
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState<VideoProductAngle | null>(null)
  const inputs = useRef<Partial<Record<VideoProductAngle, HTMLInputElement | null>>>({})

  useEffect(() => {
    if (!open) return
    setName(editing?.name ?? '')
    const of = (i: StudioImage | null): SlotImage => (i ? { assetId: i.assetId, url: i.url } : null)
    setSlots({ front: of(editing?.images.front ?? null), side: of(editing?.images.side ?? null), label: of(editing?.images.label ?? null) })
    setError(null)
    create.reset()
    patch.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ đặt lại khi mở hộp
  }, [open, editing])

  const onFile = async (angle: VideoProductAngle, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const problem = imageFileIssue(file)
    if (problem) return setError(problem)
    setError(null)
    setUploading(angle)
    try {
      const asset = await upload.mutateAsync(file)
      setSlots((s) => ({ ...s, [angle]: { assetId: asset.id, url: asset.url } }))
    } catch (err) {
      setError(composerErrorMessage(err))
    } finally {
      setUploading(null)
    }
  }

  const busy = create.isPending || patch.isPending || uploading !== null
  const ready = name.trim() !== '' && slots.front !== null
  const save = () => {
    const done = (set: StudioProductSetDto) => {
      onSaved?.(set)
      onClose()
    }
    if (editing) {
      patch.mutate(
        {
          id: editing.id,
          body: {
            revision: editing.revision,
            name: name.trim(),
            images: { front: slots.front!.assetId, side: slots.side?.assetId ?? null, label: slots.label?.assetId ?? null },
          },
        },
        { onSuccess: done },
      )
    } else {
      const images = Object.fromEntries(VIDEO_PRODUCT_ANGLES.flatMap((a) => (slots[a] ? [[a, slots[a].assetId]] : []))) as { front: string }
      create.mutate({ name: name.trim(), images }, { onSuccess: done })
    }
  }
  const saveError = create.error ?? patch.error

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={editing ? 'Sửa bộ ảnh sản phẩm' : 'Bộ ảnh sản phẩm mới'}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Huỷ
          </Button>
          <Button variant="primary" disabled={!ready || busy} onClick={save}>
            {create.isPending || patch.isPending ? 'Đang lưu…' : 'Lưu bộ ảnh'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Tên bộ ảnh" hint={`${name.length}/${VIDEO_PRODUCT_SET_NAME_MAX}`}>
          <Input maxLength={VIDEO_PRODUCT_SET_NAME_MAX} placeholder="Vd: Serum B5 chai 30 ml" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Ảnh chụp thật của sản phẩm" hint="Muse giữ đúng nhãn, logo theo ảnh này — không dùng ảnh AI vẽ. Mặt trước bắt buộc.">
          <div className="flex flex-wrap gap-3">
            {VIDEO_PRODUCT_ANGLES.map((angle) => {
              const slot = slots[angle]
              return (
                <div key={angle} className="flex w-28 flex-col gap-1">
                  <div className="relative h-28 w-28 overflow-hidden rounded-md border border-dashed border-border bg-slate-50">
                    {slot?.url ? (
                      <img src={slot.url} alt={VIDEO_PRODUCT_ANGLE_LABEL[angle]} className="h-full w-full object-cover" />
                    ) : (
                      <button
                        type="button"
                        className="flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                        disabled={busy}
                        onClick={() => inputs.current[angle]?.click()}
                      >
                        {uploading === angle ? <Loader2 size={16} className="animate-spin" /> : <ImagePlus size={16} />}
                        {slot ? 'Ảnh không còn — tải lại' : 'Tải ảnh lên'}
                      </button>
                    )}
                    {slot && (
                      <button
                        type="button"
                        aria-label={`Bỏ ảnh ${VIDEO_PRODUCT_ANGLE_LABEL[angle]}`}
                        className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-muted-foreground shadow hover:text-danger"
                        disabled={busy}
                        onClick={() => setSlots((s) => ({ ...s, [angle]: null }))}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {VIDEO_PRODUCT_ANGLE_LABEL[angle]}
                    {angle === 'front' ? ' *' : ' (tuỳ chọn)'}
                  </span>
                  <input ref={(el) => void (inputs.current[angle] = el)} type="file" accept={IMAGE_ACCEPT} hidden onChange={(e) => void onFile(angle, e)} />
                </div>
              )
            })}
          </div>
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        {saveError ? <p className="text-sm text-danger">{composerErrorMessage(saveError)}</p> : null}
      </div>
    </Modal>
  )
}

/* ---------- Chọn nhân vật ---------- */

/** Hộp "Chọn từ thư viện": nhân vật đã có chân dung chính; nhân vật chưa sẵn sàng hiện mờ. */
export function CharacterPickerDialog({ open, onClose, onPick, current }: { open: boolean; onClose: () => void; onPick: (c: StudioCharacterDto) => void; current?: string | null }) {
  const list = useStudioCharacters()
  const characters = list.data?.characters ?? []
  return (
    <Modal open={open} onClose={onClose} title="Chọn nhân vật từ thư viện" width={640}>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Đang tải…</p>
      ) : list.isError ? (
        <p className="text-sm text-danger">{composerErrorMessage(list.error)}</p>
      ) : characters.length === 0 ? (
        <EmptyState icon={<UserRound size={20} />} title="Thư viện chưa có nhân vật">
          Dùng "Tạo nhân vật từ vai này" hoặc mở Thư viện nhân vật & sản phẩm.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {characters.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={!c.ready}
                onClick={() => onPick(c)}
                className={cn(
                  'flex w-full items-start gap-3 rounded-md border p-2 text-left hover:border-primary disabled:cursor-not-allowed disabled:opacity-50',
                  c.id === current ? 'border-primary bg-primary-soft' : 'border-border',
                )}
              >
                <StudioImageTile image={portraitOf(c)} label={c.name} className="h-14 w-14 shrink-0" empty="Chưa có" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">{c.name || 'Chưa đặt tên'}</span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{c.ready ? c.look || 'Chưa có mô tả' : 'Chưa có chân dung chính'}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
