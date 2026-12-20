import {
  AlertTriangle,
  Bell,
  BotMessageSquare,
  CalendarDays,
  ChartLine,
  Check,
  ChevronDown,
  Clapperboard,
  Inbox,
  LayoutDashboard,
  Layers,
  LogOut,
  Megaphone,
  PenSquare,
  Plus,
  Search,
  Settings,
  Users,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { groups, pages, pagesInGroup } from '../data/mock'
import { BUDGET_BANNER_ACTION, BUDGET_BANNER_TEXT, budgetView, useAiBudget, useAiBudgetToasts } from '../lib/ai-budget'
import { useApp, type Scope } from '../lib/app-context'
import { matchesQuery } from '../lib/scope'
import { usePages } from '../lib/connections'
import { useLogout } from '../lib/session'
import { errorMessageOf } from '../lib/error-messages'
import { useNeedsHumanCount } from '../lib/inbox'
import { useNotificationToasts, useNotifications } from '../lib/notifications'
import { usePublishedToasts } from '../lib/publish'
import { WELCOME_PATH, shouldOpenWelcome, welcomeOpenedThisLoad } from '../lib/onboarding'
import { useRealtimeStatus } from '../lib/realtime'
import { isPaletteShortcut, shortcutLabel } from '../lib/search'
import { CommandPalette } from './CommandPalette'
import { NotificationsDrawer } from './NotificationsDrawer'
import { Avatar, Button, PageAvatar, cn } from './ui'

const nav = [
  { to: '/', label: 'Tổng quan', icon: LayoutDashboard, end: true },
  // Badge "Cần xử lý" (AD-9) tính từ hội thoại thật trong phạm vi — gắn trong `Sidebar`.
  { to: '/hop-thu', label: 'Hộp thư', icon: Inbox, needsBadge: true },
  { to: '/khach-hang', label: 'Khách hàng', icon: Users },
  { to: '/soan-bai', label: 'Soạn bài AI', icon: PenSquare },
  { to: '/lich', label: 'Lịch nội dung', icon: CalendarDays },
  { to: '/chien-dich', label: 'Chiến dịch nuôi page', icon: Megaphone },
  { to: '/hieu-suat', label: 'Hiệu suất', icon: ChartLine },
  { to: '/xuong-video', label: 'Xưởng video', icon: Clapperboard },
  { to: '/trang-nhom', label: 'Trang & Nhóm', icon: Layers },
  { to: '/ai-tra-loi', label: 'AI trả lời tự động', icon: BotMessageSquare },
  { to: '/cai-dat', label: 'Cài đặt', icon: Settings },
]

function LogoutButton() {
  const { notify } = useApp()
  const logout = useLogout()
  return (
    <button
      type="button"
      onClick={() => logout.mutate(undefined, { onError: (err) => notify(errorMessageOf(err)) })}
      disabled={logout.isPending}
      className="mx-3 mb-3 flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
    >
      <LogOut size={18} />
      <span>{logout.isPending ? 'Đang đăng xuất…' : 'Đăng xuất'}</span>
    </button>
  )
}

function Sidebar() {
  const { scope } = useApp()
  const needsYou = useNeedsHumanCount(scope)
  return (
    <aside className="flex w-60 shrink-0 flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center gap-2.5 px-5">
        <span className="flex size-8 items-center justify-center rounded-md bg-primary font-bold text-white">O</span>
        <span className="text-[15px] font-bold tracking-tight text-white">OnTheTopMoney</span>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3" aria-label="Điều hướng chính">
        {nav.map(({ to, label, icon: Icon, end, needsBadge }) => {
          const badge = needsBadge ? needsYou : 0
          return (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                isActive ? 'bg-sidebar-active text-white' : 'hover:bg-white/5 hover:text-white',
              )
            }
          >
            {({ isActive }) => (
              <>
                {isActive && <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r bg-primary-soft" />}
                <Icon size={18} />
                <span className="flex-1">{label}</span>
                {badge ? <span className="rounded-full bg-warning px-1.5 text-[11px] font-semibold text-white">{badge}</span> : null}
              </>
            )}
          </NavLink>
          )
        })}
      </nav>
      <AiBudgetChip />
      <LogoutButton />
    </aside>
  )
}

/** Chi phí AI tháng này ở sidebar (số thật): vàng khi sắp chạm hạn mức, đỏ khi đã hết; luôn kèm chữ. */
function AiBudgetChip() {
  const budget = useAiBudget()
  const view = budget.data ? budgetView(budget.data) : null
  return (
    <Link
      to="/cai-dat"
      aria-label={
        view
          ? `Chi phí AI tháng này: ${view.percent}% hạn mức, ${view.usedText}${view.status ? `, ${view.status}` : ''}. Mở Cài đặt`
          : budget.isError
            ? 'Chi phí AI tháng này: chưa tải được. Mở Cài đặt'
            : 'Chi phí AI tháng này. Mở Cài đặt'
      }
      className={cn(
        'm-3 block rounded-md p-3 text-xs transition-colors',
        view?.tone === 'warn' && 'bg-amber-400/15 ring-1 ring-amber-400/50 hover:bg-amber-400/20',
        view?.tone === 'blocked' && 'bg-red-500/15 ring-1 ring-red-400/60 hover:bg-red-500/20',
        (!view || view.tone === 'normal') && 'bg-white/5 hover:bg-white/10',
      )}
    >
      <div className="mb-1.5 flex justify-between">
        <span>Chi phí AI tháng này</span>
        {view ? (
          <span className={cn('font-semibold', view.tone === 'warn' ? 'text-amber-300' : view.tone === 'blocked' ? 'text-red-300' : 'text-white')}>
            {view.percent}%
          </span>
        ) : budget.isError ? (
          <span className="font-semibold text-white">—</span>
        ) : (
          <span aria-hidden className="h-3.5 w-8 animate-pulse rounded bg-white/10" />
        )}
      </div>
      <div className="h-1.5 rounded-full bg-white/10">
        {view && (
          <div
            className={cn('h-full rounded-full', view.tone === 'warn' ? 'bg-amber-400' : view.tone === 'blocked' ? 'bg-red-500' : 'bg-primary-soft')}
            style={{ width: `${view.barPercent}%` }}
          />
        )}
      </div>
      <div className="mt-1.5 text-sidebar-foreground/70">
        {view ? view.usedText : budget.isError ? 'Chưa tải được chi phí (tự thử lại sau 1 phút)' : <span aria-hidden className="inline-block h-3 w-28 animate-pulse rounded bg-white/10" />}
      </div>
      {view?.status && (
        <div className={cn('mt-1.5 flex items-center gap-1 font-semibold', view.tone === 'blocked' ? 'text-red-300' : 'text-amber-300')}>
          <AlertTriangle size={12} aria-hidden />
          {view.status}
        </div>
      )}
    </Link>
  )
}

/** Bộ chọn phạm vi; `open` do thanh trên giữ để lệnh "Đổi phạm vi" của bảng lệnh ⌘K mở được nó. */
function ScopeSwitcher({ open, setOpen }: { open: boolean; setOpen: (open: boolean | ((o: boolean) => boolean)) => void }) {
  const { scope, setScope, scopeLabel } = useApp()
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onClick = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [setOpen])

  const choose = (s: Scope) => {
    setScope(s)
    setOpen(false)
    setQ('')
  }
  const isSel = (s: Scope) => JSON.stringify(s) === JSON.stringify(scope)
  // Tìm KHÔNG DẤU: gõ "my pham" khớp "Mỹ phẩm" (chuẩn hoá cả nhãn lẫn truy vấn).
  const match = (name: string) => matchesQuery(name, q)

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm hover:bg-slate-50"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="text-muted-foreground">Phạm vi:</span>
        <span className="font-semibold">{scopeLabel}</span>
        <ChevronDown size={16} className="text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute top-11 left-0 z-30 w-80 rounded-lg border border-border bg-surface p-2 shadow-lg" role="listbox">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tìm trang hoặc nhóm…"
            className="mb-2 h-8 w-full rounded-sm border border-border px-2.5 text-sm focus:border-primary focus:outline-none"
          />
          <ScopeItem selected={isSel({ kind: 'all' })} onClick={() => choose({ kind: 'all' })}>
            <Layers size={16} className="text-muted-foreground" /> Tất cả trang <span className="ml-auto text-xs text-muted-foreground">{pages.length}</span>
          </ScopeItem>
          <div className="mt-2 px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Nhóm</div>
          {groups.filter((g) => match(g.name)).map((g) => (
            <ScopeItem key={g.id} selected={isSel({ kind: 'group', id: g.id })} onClick={() => choose({ kind: 'group', id: g.id })}>
              <span className="size-2.5 rounded-full" style={{ backgroundColor: g.color }} /> {g.name}
              <span className="ml-auto text-xs text-muted-foreground">{pagesInGroup(g.id).length} trang</span>
            </ScopeItem>
          ))}
          <div className="mt-2 px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Trang</div>
          <div className="max-h-56 overflow-y-auto">
            {pages.filter((p) => match(p.name)).map((p) => (
              <ScopeItem key={p.id} selected={isSel({ kind: 'page', id: p.id })} onClick={() => choose({ kind: 'page', id: p.id })}>
                <PageAvatar page={p} size={22} /> <span className="truncate">{p.name}</span>
              </ScopeItem>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ScopeItem({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn('flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm', selected ? 'bg-primary-soft/60' : 'hover:bg-slate-50')}
    >
      {children}
      {selected && <Check size={15} className="ml-1 text-primary" />}
    </button>
  )
}

function NotificationBell() {
  const [open, setOpen] = useState(false)
  const list = useNotifications()
  const unread = list.data?.unreadCount ?? 0
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative rounded-md p-2 text-muted-foreground hover:bg-slate-100"
        aria-label={unread > 0 ? `Thông báo, ${unread} chưa đọc` : 'Thông báo'}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Bell size={19} />
        {unread > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-danger" />}
      </button>
      <NotificationsDrawer open={open} onClose={() => setOpen(false)} />
    </>
  )
}

/** Dải xám đầu vùng nội dung khi mất kết nối realtime (tự ẩn khi nối lại). Dính đầu cùng banner hạn mức. */
function ReconnectingBanner() {
  const status = useRealtimeStatus()
  if (status !== 'reconnecting') return null
  return (
    <div role="status" className="bg-slate-200 px-6 py-1.5 text-center text-[13px] text-slate-700">
      Đang kết nối lại…
    </div>
  )
}

/** Banner đỏ toàn app khi đã dùng hết hạn mức AI tháng này; tăng hạn mức thì tự mất. */
function AiBudgetBanner() {
  const budget = useAiBudget()
  if (!budget.data || !budgetView(budget.data).banner) return null
  return (
    <div role="alert" className="flex items-center justify-center gap-2 bg-danger px-6 py-2 text-center text-[13px] font-medium text-white">
      <AlertTriangle size={15} aria-hidden />
      <span>{BUDGET_BANNER_TEXT} —</span>
      <Link to="/cai-dat" className="font-semibold underline underline-offset-2 hover:no-underline">
        {BUDGET_BANNER_ACTION}
      </Link>
    </div>
  )
}

/** Nhãn phím tắt theo hệ điều hành (⌘K trên Mac, Ctrl K nơi khác). */
const SHORTCUT = shortcutLabel(typeof navigator === 'undefined' ? '' : `${navigator.platform} ${navigator.userAgent}`)

function Topbar() {
  const navigate = useNavigate()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [scopeOpen, setScopeOpen] = useState(false)
  // ⌘K / Ctrl+K ở mọi màn (bắt ở pha capture để ô nhập đang focus không nuốt mất), bấm lại thì đóng.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPaletteShortcut(e)) return
      e.preventDefault()
      setPaletteOpen((o) => !o)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-6">
      <ScopeSwitcher open={scopeOpen} setOpen={setScopeOpen} />
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="relative ml-2 flex h-9 max-w-md flex-1 items-center rounded-md border border-border bg-background pr-14 pl-9 text-left text-sm text-muted-foreground hover:border-slate-300 focus-visible:border-primary focus-visible:outline-none"
        aria-haspopup="dialog"
        aria-expanded={paletteOpen}
        aria-keyshortcuts="Meta+K Control+K"
      >
        <Search size={16} className="absolute top-1/2 left-3 -translate-y-1/2" aria-hidden />
        Tìm trang, nhóm, khách hàng…
        <kbd className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-border bg-surface px-1.5 text-[11px]">{SHORTCUT}</kbd>
      </button>
      <div className="ml-auto flex items-center gap-2">
        <Button variant="primary" icon={<Plus size={16} />} onClick={() => navigate('/soan-bai')}>
          Tạo bài viết
        </Button>
        <NotificationBell />
        <Avatar name="Chủ shop" color="#99F6E4" size={32} />
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onChangeScope={() => setScopeOpen(true)} />
    </header>
  )
}

export default function AppShell() {
  const { notify } = useApp()
  // Tải trang thật (và chép vào kho mẫu) ở mọi màn để bộ chọn phạm vi và màn chi tiết thấy chúng (Story 2.2).
  const realPages = usePages()
  // Story 5.7: mở app ở Tổng quan khi chưa có trang nào → Màn chào (một lần mỗi lần tải app, xem `shouldOpenWelcome`).
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => {
    if (shouldOpenWelcome({ pathname, pages: realPages.data, opened: welcomeOpenedThisLoad() })) navigate(WELCOME_PATH, { replace: true })
  }, [pathname, realPages.data, navigate])
  useNotificationToasts(notify)
  useAiBudgetToasts(notify)
  // Story 6.4: toast "Đã đăng lên <trang>" khi job đăng xong (SSE `post_target.published`).
  usePublishedToasts(notify)
  return (
    <div className="flex h-full">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="flex-1 overflow-y-auto">
          <div className="sticky top-0 z-20">
            <ReconnectingBanner />
            <AiBudgetBanner />
          </div>
          <Outlet />
        </main>
      </div>
    </div>
  )
}

/** Vùng nội dung chuẩn: lề 24px, rộng tối đa 1440px. */
export function Content({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('mx-auto max-w-[1440px] p-6', className)}>{children}</div>
}
