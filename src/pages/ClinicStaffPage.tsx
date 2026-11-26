import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import QRCode from 'qrcode'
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

  const handleLogin = async (e: FormEvent) => {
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
      <main className="container narrow">
        <section className="card">
          <h1>Supabase の環境変数が未設定です</h1>
          <p className="muted">
            <code>.env.local</code> に <code>VITE_SUPABASE_URL</code> と{' '}
            <code>VITE_SUPABASE_ANON_KEY</code> を設定してから再起動してください。
          </p>
        </section>
      </main>
    )
  }

  if (clinicLoading || sessionLoading) {
    return (
      <main className="container narrow">
        <p className="muted center">読み込み中...</p>
      </main>
    )
  }

  if (notFound || !clinicInfo) {
    return (
      <main className="container narrow">
        <section className="card">
          <div className="row-between">
            <h1>クリニックが見つかりません</h1>
            <button type="button" className="btn btn-text" onClick={() => onNavigate('/')}>
              トップへ
            </button>
          </div>
          <p className="muted">
            URLが正しいか、システム管理者から共有されたスタッフ用ログインURLをご確認ください。
          </p>
        </section>
      </main>
    )
  }

  // 未ログイン: クリニックごとのスタッフログイン画面
  if (!staffSession) {
    return (
      <main className="container narrow">
        <section className="card">
          <div className="row-between">
            <div>
              <p className="badge">スタッフ専用ログイン</p>
              <h1>{clinicInfo.clinic_name}</h1>
            </div>
            <button type="button" className="btn btn-text" onClick={() => onNavigate('/')}>
              トップへ
            </button>
          </div>
          <p className="muted small">
            管理者から発行されたスタッフIDとパスワードでログインすると、発券・呼び出し操作が行えます。
          </p>

          <form className="form-stack" onSubmit={handleLogin}>
            <label>
              スタッフID
              <input
                type="text"
                required
                autoComplete="username"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="例: reception1"
              />
            </label>
            <label>
              パスワード
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {authError && <p className="alert alert-error">{authError}</p>}
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
              {busy ? 'ログイン中...' : 'ログイン'}
            </button>
          </form>
        </section>
      </main>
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
    <main className="container">
      <header className="admin-header">
        <div>
          <p className="badge">
            スタッフ画面 / 第 {clinic.current_session_id} 回 / 担当: {staff.display_name}（
            {staff.login_id}）
          </p>
          <h1>{clinic.name}</h1>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn-danger-outline"
            onClick={handleResetSession}
            disabled={busy}
          >
            番号を1番にリセット
          </button>
          <button type="button" className="btn btn-text" onClick={() => void handleLogout()}>
            ログアウト
          </button>
        </div>
      </header>

      {errorMsg && <p className="alert alert-error">{errorMsg}</p>}

      <section className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">現在呼び出し中</span>
          <strong className="kpi-value">
            {currentCallingNumber !== null ? `${currentCallingNumber} 番` : '—'}
          </strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">待機中の人数</span>
          <strong className="kpi-value">{waitingTickets.length} 人</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">本日の発券数（今回の回）</span>
          <strong className="kpi-value">{tickets.length} 件</strong>
        </div>
      </section>

      <div className="admin-layout">
        <section className="card">
          <div className="row-between">
            <h2>受付・順番管理</h2>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={handleIssueTicket}
              disabled={busy}
            >
              ＋ 新しい番号を発券
            </button>
          </div>

          {latestIssued && (
            <div className="issued-banner">
              <div>
                <span className="issued-label">発券完了（患者様にお伝えください）</span>
                <div className="issued-numbers">
                  <span>
                    受付番号: <strong>{latestIssued.ticket_number} 番</strong>
                  </span>
                  <span>
                    パスワード(PIN): <strong className="mono">{latestIssued.passcode}</strong>
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-text"
                onClick={() => setLatestIssued(null)}
              >
                閉じる
              </button>
            </div>
          )}

          <div className="tabs small-tabs">
            <button
              type="button"
              className={`tab ${filter === 'active' ? 'active' : ''}`}
              onClick={() => setFilter('active')}
            >
              待機・呼び出し中 ({waitingTickets.length + callingTickets.length})
            </button>
            <button
              type="button"
              className={`tab ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              すべて ({tickets.length})
            </button>
          </div>

          {visibleTickets.length === 0 ? (
            <p className="muted empty-state">表示する受付番号がありません。</p>
          ) : (
            <div className="ticket-list">
              {visibleTickets.map((ticket) => (
                <div key={ticket.id} className={`ticket-row status-${ticket.status}`}>
                  <div className="ticket-main">
                    <span className="ticket-num">{ticket.ticket_number} 番</span>
                    <span className="ticket-pin mono">PIN: {ticket.passcode}</span>
                    <span className={`status-pill pill-${ticket.status}`}>
                      {STATUS_LABELS[ticket.status]}
                    </span>
                  </div>
                  <div className="ticket-actions">
                    {ticket.status === 'waiting' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleUpdateStatus(ticket, 'calling')}
                      >
                        呼び出す
                      </button>
                    )}
                    {ticket.status === 'calling' && (
                      <button
                        type="button"
                        className="btn btn-success btn-sm"
                        onClick={() => void handleUpdateStatus(ticket, 'done')}
                      >
                        診察完了
                      </button>
                    )}
                    {(ticket.status === 'waiting' || ticket.status === 'calling') && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleUpdateStatus(ticket, 'cancelled')}
                      >
                        キャンセル
                      </button>
                    )}
                    {(ticket.status === 'done' || ticket.status === 'cancelled') && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleUpdateStatus(ticket, 'waiting')}
                      >
                        待機に戻す
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="card qr-card">
          <h2>患者様用 固定URL・QRコード</h2>
          <p className="muted small">
            受付に掲示してお使いください。患者様はスマホで読み取り、番号と4桁PINを入力して待ち人数を確認できます。
          </p>
          {qrDataUrl && (
            <div className="qr-box">
              <img src={qrDataUrl} alt={`${clinic.name} の患者様用QRコード`} />
            </div>
          )}
          <div className="url-box">
            <code>{patientUrl}</code>
          </div>
          <div className="action-stack">
            <button type="button" className="btn btn-secondary" onClick={handleCopyUrl}>
              {copied ? 'URLをコピーしました' : 'URLをコピー'}
            </button>
            {qrDataUrl && (
              <a
                href={qrDataUrl}
                download={`qr-${clinic.slug}.png`}
                className="btn btn-secondary"
              >
                QR画像を保存 (PNG)
              </a>
            )}
            <button
              type="button"
              className="btn btn-text"
              onClick={() => onNavigate(`/c/${clinic.slug}`)}
            >
              患者画面をプレビュー →
            </button>
          </div>
        </aside>
      </div>
    </main>
  )
}
