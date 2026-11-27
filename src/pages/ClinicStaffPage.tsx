import { useCallback, useEffect, useState } from 'react'
import type { SubmitEvent } from 'react'
import QRCode from 'qrcode'
import { Alert, Badge, Button, Card, FormField, Input, PageContainer } from '../components/ui.tsx'
import { isSupabaseConfigured, supabase } from '../lib/supabase.ts'
import type {
  ClinicQueueState,
  StaffSessionInfo,
  Ticket,
  TicketStatus,
} from '../types/queue.ts'

interface ClinicStaffPageProps {
  slug: string
  onNavigate: (path: string) => void
}

const STATUS_LABELS: Record<TicketStatus, string> = {
  waiting: '待機中',
  calling: '呼び出し中',
  done: '完了',
  cancelled: 'キャンセル',
}

const STATUS_BADGE_VARIANT: Record<TicketStatus, 'neutral' | 'warning' | 'success'> = {
  waiting: 'neutral',
  calling: 'warning',
  done: 'success',
  cancelled: 'neutral',
}

export function ClinicStaffPage({ slug, onNavigate }: ClinicStaffPageProps) {
  const normalizedSlug = slug.toLowerCase()
  const storageKey = `clinic-staff-token:${normalizedSlug}`

  const [clinicInfo, setClinicInfo] = useState<ClinicQueueState | null>(null)
  const [clinicLoading, setClinicLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  const [staffSession, setStaffSession] = useState<StaffSessionInfo | null>(null)
  const [sessionLoading, setSessionLoading] = useState(true)

  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState<string | null>(null)

  const [tickets, setTickets] = useState<Ticket[]>([])
  const [filter, setFilter] = useState<'active' | 'all'>('active')
  const [latestIssued, setLatestIssued] = useState<Ticket | null>(null)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [qrDataUrl, setQrDataUrl] = useState<string>('')
  const [copied, setCopied] = useState(false)

  // クリニック公開情報の取得（存在確認・クリニック名表示用）
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setClinicLoading(false)
      setSessionLoading(false)
      return
    }
    setClinicLoading(true)
    supabase
      .from('clinic_queue_state')
      .select('*')
      .eq('slug', normalizedSlug)
      .maybeSingle<ClinicQueueState>()
      .then(({ data, error }) => {
        if (error || !data) {
          setNotFound(true)
          setClinicInfo(null)
        } else {
          setClinicInfo(data)
          setNotFound(false)
        }
        setClinicLoading(false)
      })
  }, [normalizedSlug])

  // 保存済みスタッフトークンの復元・検証
  useEffect(() => {
    if (!isSupabaseConfigured) return
    const savedToken = sessionStorage.getItem(storageKey)
    if (!savedToken) {
      setSessionLoading(false)
      return
    }

    supabase
      .rpc('staff_get_session_info', { p_token: savedToken })
      .then(({ data, error }) => {
        const info = data as StaffSessionInfo | null
        if (error || !info || info.clinic.slug !== normalizedSlug) {
          sessionStorage.removeItem(storageKey)
          setStaffSession(null)
        } else {
          setStaffSession(info)
        }
        setSessionLoading(false)
      })
  }, [normalizedSlug, storageKey])

  const clearExpiredSession = useCallback(() => {
    sessionStorage.removeItem(storageKey)
    setStaffSession(null)
    setTickets([])
    setLatestIssued(null)
    setAuthError('セッションの有効期限が切れました。再度ログインしてください。')
  }, [storageKey])

  // 現在のセッションのチケット一覧取得
  const loadTickets = useCallback(
    async (token: string) => {
      const { data, error } = await supabase.rpc('staff_get_tickets', {
        p_token: token,
      })

      if (error) {
        if (error.message.includes('UNAUTHORIZED')) {
          clearExpiredSession()
          return
        }
        setErrorMsg(error.message)
        return
      }
      setTickets((data ?? []) as Ticket[])
    },
    [clearExpiredSession],
  )

  useEffect(() => {
    if (!staffSession) return
    void loadTickets(staffSession.token)

    const channel = supabase
      .channel(`staff-queue-${staffSession.clinic.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'clinic_queue_state',
          filter: `clinic_id=eq.${staffSession.clinic.id}`,
        },
        () => {
          void loadTickets(staffSession.token)
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [staffSession, loadTickets])

  // 患者用固定URLのQRコード生成
  const patientUrl = staffSession
    ? `${window.location.origin}/c/${staffSession.clinic.slug}`
    : ''

  useEffect(() => {
    if (!patientUrl) {
      setQrDataUrl('')
      return
    }
    QRCode.toDataURL(patientUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''))
  }, [patientUrl])

  const handleLogin = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setAuthError(null)
    setBusy(true)
    const { data, error } = await supabase.rpc('staff_login', {
      p_slug: normalizedSlug,
      p_login_id: loginId.trim(),
      p_password: password,
    })
    setBusy(false)

    if (error) {
      setAuthError(error.message)
      return
    }

    const info = data as StaffSessionInfo | null
    if (!info) {
      setAuthError('スタッフIDまたはパスワードが正しくありません。')
      return
    }

    sessionStorage.setItem(storageKey, info.token)
    setStaffSession(info)
    setPassword('')
  }

  const handleLogout = async () => {
    if (staffSession) {
      await supabase.rpc('staff_logout', { p_token: staffSession.token })
    }
    sessionStorage.removeItem(storageKey)
    setStaffSession(null)
    setTickets([])
    setLatestIssued(null)
    setErrorMsg(null)
  }

  const handleIssueTicket = async () => {
    if (!staffSession) return
    setBusy(true)
    setErrorMsg(null)
    const { data, error } = await supabase.rpc('staff_issue_ticket', {
      p_token: staffSession.token,
    })
    setBusy(false)

    if (error) {
      if (error.message.includes('UNAUTHORIZED')) {
        clearExpiredSession()
        return
      }
      setErrorMsg(error.message)
      return
    }

    const issued = data as Ticket
    setLatestIssued(issued)
    await loadTickets(staffSession.token)
  }

  const handleUpdateStatus = async (ticket: Ticket, nextStatus: TicketStatus) => {
    if (!staffSession) return
    setErrorMsg(null)
    const { error } = await supabase.rpc('staff_update_ticket_status', {
      p_token: staffSession.token,
      p_ticket_id: ticket.id,
      p_status: nextStatus,
    })

    if (error) {
      if (error.message.includes('UNAUTHORIZED')) {
        clearExpiredSession()
        return
      }
      setErrorMsg(error.message)
      return
    }

    await loadTickets(staffSession.token)
  }

  const handleResetSession = async () => {
    if (!staffSession) return
    const ok = window.confirm(
      '受付番号を「1番」にリセットしますか？（午前・午後の切り替えなど）※これまでの番号は無効になり、次の発券から1番になります。',
    )
    if (!ok) return

    setBusy(true)
    setErrorMsg(null)
    const { data, error } = await supabase.rpc('staff_reset_queue_session', {
      p_token: staffSession.token,
    })
    setBusy(false)

    if (error) {
      if (error.message.includes('UNAUTHORIZED')) {
        clearExpiredSession()
        return
      }
      setErrorMsg(error.message)
      return
    }

    const nextSessionId = data as number
    setLatestIssued(null)
    setTickets([])
    setStaffSession({
      ...staffSession,
      clinic: {
        ...staffSession.clinic,
        current_session_id: nextSessionId,
      },
    })
  }

  const handleCopyUrl = async () => {
    if (!patientUrl) return
    await navigator.clipboard.writeText(patientUrl)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  if (!isSupabaseConfigured) {
    return (
      <PageContainer narrow>
        <Card>
          <h1 className="text-xl font-bold">Supabase の環境変数が未設定です</h1>
          <p className="mt-2 text-slate-600">
            <code>.env.local</code> に <code>VITE_SUPABASE_URL</code> と{' '}
            <code>VITE_SUPABASE_ANON_KEY</code> を設定してから再起動してください。
          </p>
        </Card>
      </PageContainer>
    )
  }

  if (clinicLoading || sessionLoading) {
    return (
      <PageContainer narrow>
        <p className="text-center text-slate-600">読み込み中...</p>
      </PageContainer>
    )
  }

  if (notFound || !clinicInfo) {
    return (
      <PageContainer narrow>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-xl font-bold">クリニックが見つかりません</h1>
            <Button variant="text" onClick={() => onNavigate('/')}>
              トップへ
            </Button>
          </div>
          <p className="mt-2 text-slate-600">
            URLが正しいか、システム管理者から共有されたスタッフ用ログインURLをご確認ください。
          </p>
        </Card>
      </PageContainer>
    )
  }

  // 未ログイン: クリニックごとのスタッフログイン画面
  if (!staffSession) {
    return (
      <PageContainer narrow>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <Badge className="mb-1.5">スタッフ専用ログイン</Badge>
              <h1 className="mt-1 mb-2 text-[1.6rem] leading-tight font-bold">
                {clinicInfo.clinic_name}
              </h1>
            </div>
            <Button variant="text" onClick={() => onNavigate('/')}>
              トップへ
            </Button>
          </div>
          <p className="mb-4 text-sm text-slate-600">
            管理者から発行されたスタッフIDとパスワードでログインすると、発券・呼び出し操作が行えます。
          </p>

          <form className="flex flex-col gap-3.5" onSubmit={handleLogin}>
            <FormField label="スタッフID">
              <Input
                type="text"
                required
                autoComplete="username"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="例: reception1"
              />
            </FormField>
            <FormField label="パスワード">
              <Input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </FormField>
            {authError && <Alert variant="error">{authError}</Alert>}
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? 'ログイン中...' : 'ログイン'}
            </Button>
          </form>
        </Card>
      </PageContainer>
    )
  }

  const { clinic, staff } = staffSession
  const waitingTickets = tickets.filter((t) => t.status === 'waiting')
  const callingTickets = tickets.filter((t) => t.status === 'calling')
  const currentCallingNumber =
    callingTickets.length > 0 ? callingTickets[callingTickets.length - 1].ticket_number : null
  const visibleTickets =
    filter === 'active'
      ? tickets.filter((t) => t.status === 'waiting' || t.status === 'calling')
      : tickets

  return (
    <PageContainer>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Badge className="mb-1.5">
            スタッフ画面 / 第 {clinic.current_session_id} 回 / 担当: {staff.display_name}（
            {staff.login_id}）
          </Badge>
          <h1 className="mt-1 mb-2 text-[1.6rem] leading-tight font-bold">{clinic.name}</h1>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="dangerOutline" onClick={handleResetSession} disabled={busy}>
            番号を1番にリセット
          </Button>
          <Button variant="text" onClick={() => void handleLogout()}>
            ログアウト
          </Button>
        </div>
      </header>

      {errorMsg && <Alert variant="error">{errorMsg}</Alert>}

      <section className="mb-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
        <div className="rounded-[14px] border border-slate-200 bg-white px-5 py-4 shadow-[0_4px_16px_rgba(15,23,42,0.06)]">
          <span className="block text-sm text-slate-600">現在呼び出し中</span>
          <strong className="mt-1 block text-[1.65rem] font-bold">
            {currentCallingNumber !== null ? `${currentCallingNumber} 番` : '—'}
          </strong>
        </div>
        <div className="rounded-[14px] border border-slate-200 bg-white px-5 py-4 shadow-[0_4px_16px_rgba(15,23,42,0.06)]">
          <span className="block text-sm text-slate-600">待機中の人数</span>
          <strong className="mt-1 block text-[1.65rem] font-bold">
            {waitingTickets.length} 人
          </strong>
        </div>
        <div className="rounded-[14px] border border-slate-200 bg-white px-5 py-4 shadow-[0_4px_16px_rgba(15,23,42,0.06)]">
          <span className="block text-sm text-slate-600">本日の発券数（今回の回）</span>
          <strong className="mt-1 block text-[1.65rem] font-bold">{tickets.length} 件</strong>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">受付・順番管理</h2>
            <Button size="lg" onClick={handleIssueTicket} disabled={busy}>
              ＋ 新しい番号を発券
            </Button>
          </div>

          {latestIssued && (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-teal-200 bg-brand-soft p-4">
              <div>
                <span className="block text-sm font-semibold text-brand">
                  発券完了（患者様にお伝えください）
                </span>
                <div className="mt-1.5 flex flex-wrap gap-5 text-lg">
                  <span>
                    受付番号: <strong>{latestIssued.ticket_number} 番</strong>
                  </span>
                  <span>
                    パスワード(PIN): <strong className="font-mono">{latestIssued.passcode}</strong>
                  </span>
                </div>
              </div>
              <Button variant="text" onClick={() => setLatestIssued(null)}>
                閉じる
              </Button>
            </div>
          )}

          <div className="my-4 flex gap-2 border-b border-slate-200 pb-2">
            <button
              type="button"
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${filter === 'active'
                ? 'bg-brand-soft text-brand'
                : 'text-slate-600 hover:bg-slate-100'
                }`}
              onClick={() => setFilter('active')}
            >
              待機・呼び出し中 ({waitingTickets.length + callingTickets.length})
            </button>
            <button
              type="button"
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${filter === 'all'
                ? 'bg-brand-soft text-brand'
                : 'text-slate-600 hover:bg-slate-100'
                }`}
              onClick={() => setFilter('all')}
            >
              すべて ({tickets.length})
            </button>
          </div>

          {visibleTickets.length === 0 ? (
            <p className="py-6 text-center text-slate-600">表示する受付番号がありません。</p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {visibleTickets.map((ticket) => (
                <div
                  key={ticket.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3 ${ticket.status === 'calling'
                    ? 'border-amber-500 bg-amber-100'
                    : 'border-slate-200 bg-white'
                    }`}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-lg font-bold">{ticket.ticket_number} 番</span>
                    <span className="font-mono text-sm text-slate-600">PIN: {ticket.passcode}</span>
                    <Badge variant={STATUS_BADGE_VARIANT[ticket.status]}>
                      {STATUS_LABELS[ticket.status]}
                    </Badge>
                  </div>
                  <div className="flex gap-2">
                    {ticket.status === 'waiting' && (
                      <Button
                        size="sm"
                        onClick={() => void handleUpdateStatus(ticket, 'calling')}
                      >
                        呼び出す
                      </Button>
                    )}
                    {ticket.status === 'calling' && (
                      <Button
                        variant="success"
                        size="sm"
                        onClick={() => void handleUpdateStatus(ticket, 'done')}
                      >
                        診察完了
                      </Button>
                    )}
                    {(ticket.status === 'waiting' || ticket.status === 'calling') && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleUpdateStatus(ticket, 'cancelled')}
                      >
                        キャンセル
                      </Button>
                    )}
                    {(ticket.status === 'done' || ticket.status === 'cancelled') && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleUpdateStatus(ticket, 'waiting')}
                      >
                        待機に戻す
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <aside className="rounded-[14px] border border-slate-200 bg-white p-6 shadow-[0_4px_16px_rgba(15,23,42,0.06)]">
          <h2 className="mb-2 text-lg font-bold">患者様用 固定URL・QRコード</h2>
          <p className="text-sm text-slate-600">
            受付に掲示してお使いください。患者様はスマホで読み取り、番号と4桁PINを入力して待ち人数を確認できます。
          </p>
          {qrDataUrl && (
            <div className="my-3.5 flex flex-col items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
              <img
                src={qrDataUrl}
                alt={`${clinic.name} の患者様用QRコード`}
                className="h-[200px] w-[200px]"
              />
              <a
                href={qrDataUrl}
                download={`qr-${clinic.slug}.png`}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-[10px] border border-slate-200 bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-900 no-underline transition-colors hover:bg-slate-200"
              >
                QR画像を保存 (PNG)
              </a>
            </div>
          )}
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 break-all rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs">
              <code>{patientUrl}</code>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0"
              onClick={handleCopyUrl}
            >
              {copied ? 'コピー済み' : 'コピー'}
            </Button>
          </div>
          <div className="mt-3 flex flex-col">
            <Button variant="text" onClick={() => onNavigate(`/c/${clinic.slug}`)}>
              患者画面をプレビュー →
            </Button>
          </div>
        </aside>
      </div>
    </PageContainer>
  )
}
