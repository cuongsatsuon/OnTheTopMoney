// Màn "Thư viện nhân vật & sản phẩm" `/xuong-video/thu-vien` (Story 10.4). Hai tab:
// - Nhân vật: thẻ (chân dung + 4 góc, tên, số dự án đang dùng), "Nhân vật mới" (tạo rồi mở màn nhân vật), xoá có xác nhận
//   nêu số dự án đang dùng.
// - Sản phẩm: bộ ảnh chụp thật (mặt trước / mặt bên / cận nhãn) — tạo / sửa trong hộp, xoá có xác nhận.
// Thư viện dùng lại cho mọi dự án video; còn ô ảnh đang tạo thì hỏi lại mỗi 3 giây.
import { ArrowLeft, Package, Pencil, Plus, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { VIDEO_PRODUCT_ANGLE_LABEL, VIDEO_PRODUCT_ANGLES, type StudioCharacterDto, type StudioProductSetDto } from '@ottm/shared'
import { Content } from '../components/AppShell'
import { CharacterThumbs, ProductSetDialog, StudioImageTile } from '../components/StudioLibraryParts'
import { Button, Card, Chip, EmptyState, Modal, PageHeader, Tabs } from '../components/ui'
import { useApp } from '../lib/app-context'
import { composerErrorMessage } from '../lib/composer'
import {
  characterPath,
  deleteCharacterText,
  deleteProductSetText,
  useCreateCharacter,
  useDeleteCharacter,
  useDeleteProductSet,
  useStudioCharacters,
  useStudioProductSets,
} from '../lib/studio-library'

type LibraryTab = 'characters' | 'products'

export default function StudioLibrary() {
  const [tab, setTab] = useState<LibraryTab>('characters')
  const characters = useStudioCharacters()
  const sets = useStudioProductSets()
  return (
    <Content>
      <PageHeader
        breadcrumb={
          <Link to="/xuong-video" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft size={13} /> Xưởng video
          </Link>
        }
        title="Thư viện nhân vật & sản phẩm"
        subtitle="Khoá nhân vật (5 góc + mô tả cố định) và bộ ảnh sản phẩm thật — dùng lại cho mọi video"
      />
      <Tabs
        tabs={[
          { id: 'characters', label: 'Nhân vật', ...(characters.data ? { count: characters.data.characters.length } : {}) },
          { id: 'products', label: 'Sản phẩm', ...(sets.data ? { count: sets.data.productSets.length } : {}) },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="mt-6">{tab === 'characters' ? <CharactersPanel /> : <ProductsPanel />}</div>
    </Content>
  )
}

/* ---------- Nhân vật ---------- */

function CharactersPanel() {
  const { notify } = useApp()
  const navigate = useNavigate()
  const list = useStudioCharacters()
  const create = useCreateCharacter()
  const remove = useDeleteCharacter()
  const [confirming, setConfirming] = useState<StudioCharacterDto | null>(null)
  const characters = list.data?.characters ?? []

  const addNew = () =>
    create.mutate({ name: 'Nhân vật mới', look: '' }, { onSuccess: (c) => navigate(characterPath(c.id)) })

  const doRemove = () => {
    if (!confirming) return
    remove.mutate(confirming.id, {
      onSuccess: () => {
        notify('Đã xoá nhân vật')
        setConfirming(null)
      },
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Mỗi nhân vật: mô tả nhận dạng cố định + chân dung chính + 4 góc (¾ trái, ¾ phải, nghiêng, toàn thân).</p>
        <Button variant="primary" icon={<Plus size={15} />} disabled={create.isPending} onClick={addNew}>
          {create.isPending ? 'Đang tạo…' : 'Nhân vật mới'}
        </Button>
      </div>
      {create.error ? <p className="text-sm text-danger">{composerErrorMessage(create.error)}</p> : null}
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Đang tải…</p>
      ) : list.isError ? (
        <p className="text-sm text-danger">{composerErrorMessage(list.error)}</p>
      ) : characters.length === 0 ? (
        <EmptyState icon={<UserRound size={20} />} title="Chưa có nhân vật">
          Tạo nhân vật để dùng cùng một gương mặt cho mọi video.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {characters.map((c) => (
            <li key={c.id}>
              <Card className="flex h-full flex-col gap-3 p-4">
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <Link to={characterPath(c.id)} className="min-w-0">
                    <span className="block truncate font-medium hover:text-primary">{c.name || 'Chưa đặt tên'}</span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{c.look || 'Chưa có mô tả nhận dạng'}</span>
                  </Link>
                  <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={`Xoá nhân vật ${c.name}`} onClick={() => setConfirming(c)} />
                </div>
                <Link to={characterPath(c.id)}>
                  <CharacterThumbs character={c} />
                </Link>
                <div className="mt-auto flex flex-wrap gap-2">
                  {c.ready ? <Chip tone="success">Có chân dung</Chip> : <Chip tone="warning">Chưa có chân dung</Chip>}
                  {c.consent && <Chip>Ảnh người thật</Chip>}
                  {c.usedBy > 0 && <Chip tone="info">{c.usedBy} dự án</Chip>}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Modal
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title="Xoá nhân vật?"
        footer={
          <>
            <Button onClick={() => setConfirming(null)}>Huỷ</Button>
            <Button variant="danger" disabled={remove.isPending} onClick={doRemove}>
              Xoá
            </Button>
          </>
        }
      >
        <p className="text-sm">{confirming ? deleteCharacterText(confirming) : ''}</p>
        {remove.error ? <p className="mt-2 text-sm text-danger">{composerErrorMessage(remove.error)}</p> : null}
      </Modal>
    </div>
  )
}

/* ---------- Sản phẩm ---------- */

function ProductsPanel() {
  const { notify } = useApp()
  const list = useStudioProductSets()
  const remove = useDeleteProductSet()
  const [dialog, setDialog] = useState<{ editing: StudioProductSetDto | null } | null>(null)
  const [confirming, setConfirming] = useState<StudioProductSetDto | null>(null)
  const sets = list.data?.productSets ?? []

  const doRemove = () => {
    if (!confirming) return
    remove.mutate(confirming.id, {
      onSuccess: () => {
        notify('Đã xoá bộ ảnh sản phẩm')
        setConfirming(null)
      },
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Ảnh chụp thật: mặt trước (bắt buộc), mặt bên, cận nhãn — Muse giữ đúng nhãn và logo.</p>
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setDialog({ editing: null })}>
          Bộ ảnh mới
        </Button>
      </div>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Đang tải…</p>
      ) : list.isError ? (
        <p className="text-sm text-danger">{composerErrorMessage(list.error)}</p>
      ) : sets.length === 0 ? (
        <EmptyState icon={<Package size={20} />} title="Chưa có bộ ảnh sản phẩm">
          Tạo bộ ảnh để chọn nhanh ở bước Brief của dự án.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {sets.map((s) => (
            <li key={s.id}>
              <Card className="flex h-full flex-col gap-3 p-4">
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <span className="truncate font-medium">{s.name}</span>
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="ghost" icon={<Pencil size={13} />} aria-label={`Sửa bộ ${s.name}`} onClick={() => setDialog({ editing: s })} />
                    <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={`Xoá bộ ${s.name}`} onClick={() => setConfirming(s)} />
                  </div>
                </div>
                <div className="flex gap-2">
                  {VIDEO_PRODUCT_ANGLES.map((a) => (
                    <div key={a} className="flex flex-col gap-1">
                      <StudioImageTile image={s.images[a]} label={VIDEO_PRODUCT_ANGLE_LABEL[a]} className="h-20 w-20" empty="—" />
                      <span className="text-[11px] text-muted-foreground">{VIDEO_PRODUCT_ANGLE_LABEL[a]}</span>
                    </div>
                  ))}
                </div>
                {s.usedBy > 0 && (
                  <div className="mt-auto">
                    <Chip tone="info">{s.usedBy} dự án</Chip>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ProductSetDialog open={dialog !== null} editing={dialog?.editing ?? null} onClose={() => setDialog(null)} onSaved={() => notify('Đã lưu bộ ảnh sản phẩm')} />
      <Modal
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title="Xoá bộ ảnh sản phẩm?"
        footer={
          <>
            <Button onClick={() => setConfirming(null)}>Huỷ</Button>
            <Button variant="danger" disabled={remove.isPending} onClick={doRemove}>
              Xoá
            </Button>
          </>
        }
      >
        <p className="text-sm">{confirming ? deleteProductSetText(confirming) : ''}</p>
        {remove.error ? <p className="mt-2 text-sm text-danger">{composerErrorMessage(remove.error)}</p> : null}
      </Modal>
    </div>
  )
}
