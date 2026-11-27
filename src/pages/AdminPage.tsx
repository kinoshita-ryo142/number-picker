import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../lib/supabase.ts'
import type { Clinic, ClinicStaff } from '../types/queue.ts'

interface AdminPageProps {
  onNavigate: (path: string) => void
}

export function AdminPage({ onNavigate }: AdminPageProps) {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState<string | null>(null)

  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)
  const [clinics, setClinics] = useState<Clinic[]>([])
  const [clinicsLoading, setClinicsLoading] = useState(false)
  const [selectedClinicId, setSelectedClinicId] = useState<string | null>(null)

  const [newClinicName, setNewClinicName] = useState('')
  const [newClinicSlug, setNewClinicSlug] = useState('')
  const [clinicFormError, setClinicFormError] = useState<string | null>(null)
  const [clinicFormMessage, setClinicFormMessage] = useState<string | null>(null)

  const [staffList, setStaffList] = useState<ClinicStaff[]>([])
  const [staffLoading, setStaffLoading] = useState(false)
  const [newStaffLoginId, setNewStaffLoginId] = useState('')
  const [newStaffDisplayName, setNewStaffDisplayName] = useState('')
  const [newStaffPassword, setNewStaffPassword] = useState('')
  const [staffError, setStaffError] = useState<string | null>(null)
  const [staffMessage, setStaffMessage] = useState<string | null>(null)

  const [passwordEditId, setPasswordEditId] = useState<string | null>(null)
  const [passwordEditValue, setPasswordEditValue] = useState('')
  const [editingClinicName, setEditingClinicName] = useState(false)
  const [editClinicNameValue, setEditClinicNameValue] = useState('')
  const [clinicManageError, setClinicManageError] = useState<string | null>(null)
  const [clinicManageMessage, setClinicManageMessage] = useState<string | null>(null)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 認証状態の監視
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setAuthLoading(false)
      return
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setAuthLoading(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  // 管理者権限チェックとクリニック一覧取得
  const loadAdminData = useCallback(async () => {
    setClinicsLoading(true)
    setClinicFormError(null)
    const { data: adminFlag, error: adminErr } = await supabase.rpc('is_admin')
    if (adminErr) {
      setIsAdmin(false)
      setClinicsLoading(false)
      return
    }

    const allowed = Boolean(adminFlag)
    setIsAdmin(allowed)
    if (!allowed) {
      setClinics([])
      setClinicsLoading(false)
      return
    }

    const { data, error } = await supabase
      .from('clinics')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      setClinicFormError(error.message)
    } else {
      const list = (data ?? []) as Clinic[]
      setClinics(list)
      setSelectedClinicId((prev) =>
        prev && list.some((c) => c.id === prev) ? prev : (list[0]?.id ?? null),
      )
    }
    setClinicsLoading(false)
  }, [])

  useEffect(() => {
    if (session?.user.id) {
      void loadAdminData()
    } else {
      setIsAdmin(null)
      setClinics([])
      setSelectedClinicId(null)
      setStaffList([])
    }
  }, [session?.user.id, loadAdminData])

  // 選択中クリニックのスタッフ一覧取得
  const loadStaffList = useCallback(async (clinicId: string) => {
    setStaffLoading(true)
    setStaffError(null)
    const { data, error } = await supabase.rpc('admin_list_clinic_staff', {
      p_clinic_id: clinicId,
    })
    if (error) {
      setStaffError(error.message)
      setStaffList([])
    } else {
      setStaffList((data ?? []) as ClinicStaff[])
    }
    setStaffLoading(false)
  }, [])

  useEffect(() => {
    if (selectedClinicId && isAdmin) {
      void loadStaffList(selectedClinicId)
    } else {
      setStaffList([])
    }
  }, [selectedClinicId, isAdmin, loadStaffList])

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    setAuthError(null)
    setBusy(true)
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setAuthError(error.message)
    } finally {
      setBusy(false)
    }
  }

  const handleCreateClinic = async (e: FormEvent) => {
    e.preventDefault()
    if (!session) return
    setClinicFormError(null)
    setClinicFormMessage(null)

    const slug = newClinicSlug.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
      setClinicFormError(
        'URLスラッグは半角英小文字・数字・ハイフン（3〜50文字）で入力してください。',
      )
      return
    }

    setBusy(true)
    const { data, error } = await supabase
      .from('clinics')
      .insert({
        owner_user_id: session.user.id,
        name: newClinicName.trim(),
        slug,
      })
      .select('*')
      .single<Clinic>()
    setBusy(false)

    if (error) {
      setClinicFormError(
        error.code === '23505'
          ? 'このURLスラッグはすでに使用されています。別の文字列を入力してください。'
          : error.message,
      )
      return
    }

    setNewClinicName('')
    setNewClinicSlug('')
    setClinicFormMessage(`「${data.name}」を登録しました。続けてスタッフアカウントを設定できます。`)
    setClinics((prev) => [data, ...prev])
    setSelectedClinicId(data.id)
  }

  const handleUpdateClinicName = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedClinicId) return
    const trimmed = editClinicNameValue.trim()
    if (!trimmed) {
      setClinicManageError('クリニック名を入力してください。')
      return
    }

    setClinicManageError(null)
    setClinicManageMessage(null)
    setBusy(true)
    const { data, error } = await supabase
      .from('clinics')
      .update({ name: trimmed })
      .eq('id', selectedClinicId)
      .select('*')
      .single<Clinic>()
    setBusy(false)

    if (error) {
      setClinicManageError(error.message)
      return
    }

    setClinics((prev) => prev.map((c) => (c.id === data.id ? data : c)))
    setEditingClinicName(false)
    setClinicManageMessage(`クリニック名を「${data.name}」に変更しました。`)
  }

  const handleDeleteClinic = async () => {
    const target = clinics.find((c) => c.id === selectedClinicId)
    if (!target) return
    if (deleteConfirmInput.trim() !== target.slug) {
      setClinicManageError(`確認用のURLスラッグ（${target.slug}）が一致しません。`)
      return
    }

    setClinicManageError(null)
    setClinicManageMessage(null)
    setBusy(true)
    const { error } = await supabase.from('clinics').delete().eq('id', target.id)
    setBusy(false)

    if (error) {
      setClinicManageError(error.message)
      return
    }

    const remaining = clinics.filter((c) => c.id !== target.id)
    setClinics(remaining)
    setSelectedClinicId(remaining[0]?.id ?? null)
    setConfirmDeleteOpen(false)
    setDeleteConfirmInput('')
    setEditingClinicName(false)
    setClinicFormMessage(`クリニック「${target.name}」を削除しました。`)
  }

  const handleCreateStaff = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedClinicId) return
    setStaffError(null)
    setStaffMessage(null)

    const loginId = newStaffLoginId.trim().toLowerCase()
    if (!/^[a-z0-9._-]{2,50}$/.test(loginId)) {
      setStaffError(
        'スタッフログインIDは半角英小文字・数字・記号(._-)で2〜50文字で入力してください。',
      )
      return
    }
    if (newStaffPassword.length < 6) {
      setStaffError('パスワードは6文字以上で入力してください。')
      return
    }

    setBusy(true)
    const { error } = await supabase.rpc('admin_create_clinic_staff', {
      p_clinic_id: selectedClinicId,
      p_login_id: loginId,
      p_display_name: newStaffDisplayName.trim(),
      p_password: newStaffPassword,
    })
    setBusy(false)

    if (error) {
      setStaffError(
        error.code === '23505'
          ? 'このクリニックには同じスタッフログインIDがすでに登録されています。'
          : error.message,
      )
      return
    }

    setNewStaffLoginId('')
    setNewStaffDisplayName('')
    setNewStaffPassword('')
    setStaffMessage(`スタッフアカウント「${loginId}」を追加しました。`)
    await loadStaffList(selectedClinicId)
  }

  const handleToggleStaffActive = async (staff: ClinicStaff) => {
    if (!selectedClinicId) return
    setStaffError(null)
    setStaffMessage(null)
    const { error } = await supabase.rpc('admin_update_clinic_staff', {
      p_staff_id: staff.id,
      p_is_active: !staff.is_active,
    })
    if (error) {
      setStaffError(error.message)
      return
    }
    await loadStaffList(selectedClinicId)
  }

  const handleUpdateStaffPassword = async (staffId: string) => {
    if (!selectedClinicId) return
    if (passwordEditValue.length < 6) {
      setStaffError('新しいパスワードは6文字以上で入力してください。')
      return
    }
    setStaffError(null)
    setStaffMessage(null)
    setBusy(true)
    const { error } = await supabase.rpc('admin_update_clinic_staff', {
      p_staff_id: staffId,
      p_new_password: passwordEditValue,
    })
    setBusy(false)
    if (error) {
      setStaffError(error.message)
      return
    }
    setPasswordEditId(null)
    setPasswordEditValue('')
    setStaffMessage('スタッフのパスワードを更新しました。')
  }

  const handleDeleteStaff = async (staff: ClinicStaff) => {
    if (!selectedClinicId) return
    const ok = window.confirm(
      `スタッフアカウント「${staff.display_name} (${staff.login_id})」を削除しますか？`,
    )
    if (!ok) return

    setStaffError(null)
    setStaffMessage(null)
    const { error } = await supabase.rpc('admin_delete_clinic_staff', {
      p_staff_id: staff.id,
    })
    if (error) {
      setStaffError(error.message)
      return
    }
    setStaffMessage(`スタッフアカウント「${staff.login_id}」を削除しました。`)
    await loadStaffList(selectedClinicId)
  }

  const handleCopy = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value)
    setCopiedKey(key)
    window.setTimeout(() => setCopiedKey(null), 2000)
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

  if (authLoading) {
    return (
      <main className="container narrow">
        <p className="muted center">読み込み中...</p>
      </main>
    )
  }

  // 未ログイン: 管理者ログインのみ（新規クリニック登録タブは廃止）
  if (!session) {
    return (
      <main className="container narrow">
        <section className="card">
          <div className="row-between">
            <div>
              <p className="badge">システム管理者</p>
              <h1>管理者ログイン</h1>
            </div>
            <button type="button" className="btn btn-text" onClick={() => onNavigate('/')}>
              トップへ
            </button>
          </div>
          <p className="muted small">
            新規クリニックの登録や、各クリニックのスタッフアカウント設定を行うための管理者画面です。
          </p>

          <form className="form-stack" onSubmit={handleLogin}>
            <label>
              メールアドレス
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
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

  if (clinicsLoading || isAdmin === null) {
    return (
      <main className="container narrow">
        <p className="muted center">管理者情報を読み込み中...</p>
      </main>
    )
  }

  if (!isAdmin) {
    return (
      <main className="container narrow">
        <section className="card">
          <div className="row-between">
            <h1>管理者権限がありません</h1>
            <button
              type="button"
              className="btn btn-text"
              onClick={() => void supabase.auth.signOut()}
            >
              ログアウト
            </button>
          </div>
          <p className="muted">
            ログイン中のアカウント（{session.user.email}）にはシステム管理者権限が付与されていません。
            Supabase の <code>admin_users</code> テーブルにユーザーIDを登録してください。
          </p>
        </section>
      </main>
    )
  }

  const selectedClinic = clinics.find((c) => c.id === selectedClinicId) ?? null
  const staffLoginUrl = selectedClinic
    ? `${window.location.origin}/c/${selectedClinic.slug}/staff`
    : ''
  const patientUrl = selectedClinic ? `${window.location.origin}/c/${selectedClinic.slug}` : ''

  return (
    <main className="container">
      <header className="admin-header">
        <div>
          <p className="badge">システム管理者 / {session.user.email}</p>
          <h1>クリニック・スタッフ管理</h1>
        </div>
        <div className="header-actions">
          <button type="button" className="btn btn-text" onClick={() => onNavigate('/')}>
            トップへ
          </button>
          <button
            type="button"
            className="btn btn-text"
            onClick={() => void supabase.auth.signOut()}
          >
            ログアウト
          </button>
        </div>
      </header>

      <div className="admin-portal-grid">
        <section className="card">
          <h2>新規クリニック登録</h2>
          <p className="muted small">
            クリニック名とURLスラッグを登録すると、専用のスタッフログイン画面と患者様用画面が発行されます。
          </p>
          <form className="form-stack" onSubmit={handleCreateClinic}>
            <label>
              クリニック名
              <input
                type="text"
                required
                value={newClinicName}
                onChange={(e) => setNewClinicName(e.target.value)}
                placeholder="例: さくら内科クリニック"
              />
            </label>
            <label>
              URLスラッグ（半角英小文字・数字・ハイフン）
              <input
                type="text"
                required
                value={newClinicSlug}
                onChange={(e) => setNewClinicSlug(e.target.value)}
                placeholder="例: sakura-naika"
              />
              <span className="hint">
                スタッフログインURL: {window.location.origin}/c/
                {newClinicSlug.trim().toLowerCase() || 'sakura-naika'}/staff
              </span>
            </label>
            {clinicFormError && <p className="alert alert-error">{clinicFormError}</p>}
            {clinicFormMessage && <p className="alert alert-info">{clinicFormMessage}</p>}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              新規クリニックを登録
            </button>
          </form>

          <div className="clinic-list-section">
            <h3>登録済みクリニック ({clinics.length})</h3>
            {clinics.length === 0 ? (
              <p className="muted small">まだクリニックが登録されていません。</p>
            ) : (
              <div className="clinic-selector-list">
                {clinics.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`clinic-selector-item ${c.id === selectedClinicId ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedClinicId(c.id)
                      setStaffError(null)
                      setStaffMessage(null)
                      setPasswordEditId(null)
                      setEditingClinicName(false)
                      setConfirmDeleteOpen(false)
                      setDeleteConfirmInput('')
                      setClinicManageError(null)
                      setClinicManageMessage(null)
                    }}
                  >
                    <strong>{c.name}</strong>
                    <span className="mono small muted">/c/{c.slug}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="card">
          {!selectedClinic ? (
            <p className="muted empty-state">
              左側からクリニックを選択するか、新規クリニックを登録してください。
            </p>
          ) : (
            <>
              <div className="row-between">
                <div>
                  <p className="badge">選択中のクリニック</p>
                  {!editingClinicName ? (
                    <h2>{selectedClinic.name}</h2>
                  ) : null}
                  <span className="muted small mono">slug: {selectedClinic.slug}</span>
                </div>
                <div className="ticket-actions">
                  {!editingClinicName && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setEditClinicNameValue(selectedClinic.name)
                        setEditingClinicName(true)
                        setConfirmDeleteOpen(false)
                        setClinicManageError(null)
                        setClinicManageMessage(null)
                      }}
                    >
                      クリニック名を変更
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => {
                      setConfirmDeleteOpen((prev) => !prev)
                      setDeleteConfirmInput('')
                      setEditingClinicName(false)
                      setClinicManageError(null)
                      setClinicManageMessage(null)
                    }}
                  >
                    クリニックを削除
                  </button>
                </div>
              </div>

              {editingClinicName && (
                <form className="inline-form" onSubmit={handleUpdateClinicName}>
                  <input
                    type="text"
                    required
                    value={editClinicNameValue}
                    onChange={(e) => setEditClinicNameValue(e.target.value)}
                    placeholder="新しいクリニック名"
                    aria-label="新しいクリニック名"
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                    保存
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEditingClinicName(false)}
                  >
                    キャンセル
                  </button>
                </form>
              )}

              {clinicManageError && <p className="alert alert-error">{clinicManageError}</p>}
              {clinicManageMessage && <p className="alert alert-info">{clinicManageMessage}</p>}

              {confirmDeleteOpen && (
                <div className="danger-confirm-box">
                  <h3>本当に「{selectedClinic.name}」を削除しますか？</h3>
                  <p className="small">
                    この操作は取り消せません。クリニックに登録されたスタッフアカウント、発券・順番待ち履歴、患者様用URL（
                    <code>/c/{selectedClinic.slug}</code>）がすべて完全に削除されます。
                  </p>
                  <label className="danger-confirm-label">
                    <span>
                      削除を実行するには、URLスラッグ「<strong>{selectedClinic.slug}</strong>
                      」を入力してください
                    </span>
                    <input
                      type="text"
                      value={deleteConfirmInput}
                      onChange={(e) => setDeleteConfirmInput(e.target.value)}
                      placeholder={selectedClinic.slug}
                    />
                  </label>
                  <div className="url-actions">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busy || deleteConfirmInput.trim() !== selectedClinic.slug}
                      onClick={() => void handleDeleteClinic()}
                    >
                      本当に削除する
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setConfirmDeleteOpen(false)
                        setDeleteConfirmInput('')
                      }}
                    >
                      キャンセル
                    </button>
                  </div>
                </div>
              )}

              <div className="clinic-urls-box">
                <div className="clinic-url-row">
                  <span className="small muted">スタッフ用ログインURL</span>
                  <div className="url-box">
                    <code>{staffLoginUrl}</code>
                  </div>
                  <div className="url-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleCopy('staff', staffLoginUrl)}
                    >
                      {copiedKey === 'staff' ? 'コピー済み' : 'URLをコピー'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onNavigate(`/c/${selectedClinic.slug}/staff`)}
                    >
                      スタッフログイン画面を開く →
                    </button>
                  </div>
                </div>

                <div className="clinic-url-row">
                  <span className="small muted">患者様用 閲覧URL</span>
                  <div className="url-box">
                    <code>{patientUrl}</code>
                  </div>
                  <div className="url-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleCopy('patient', patientUrl)}
                    >
                      {copiedKey === 'patient' ? 'コピー済み' : 'URLをコピー'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-text btn-sm"
                      onClick={() => onNavigate(`/c/${selectedClinic.slug}`)}
                    >
                      患者画面を開く →
                    </button>
                  </div>
                </div>
              </div>

              <hr className="divider" />

              <h3>スタッフ用アカウントを追加</h3>
              <p className="muted small">
                このクリニックのスタッフ画面（<code>/c/{selectedClinic.slug}/staff</code>
                ）にログインできるアカウントを発行します。
              </p>

              <form className="form-stack" onSubmit={handleCreateStaff}>
                <div className="form-grid-2">
                  <label>
                    スタッフID（半角英数字）
                    <input
                      type="text"
                      required
                      value={newStaffLoginId}
                      onChange={(e) => setNewStaffLoginId(e.target.value)}
                      placeholder="例: reception1"
                    />
                  </label>
                  <label>
                    表示名
                    <input
                      type="text"
                      value={newStaffDisplayName}
                      onChange={(e) => setNewStaffDisplayName(e.target.value)}
                      placeholder="例: 受付スタッフA"
                    />
                  </label>
                </div>
                <label>
                  パスワード（6文字以上）
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newStaffPassword}
                    onChange={(e) => setNewStaffPassword(e.target.value)}
                  />
                </label>
                {staffError && <p className="alert alert-error">{staffError}</p>}
                {staffMessage && <p className="alert alert-info">{staffMessage}</p>}
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  スタッフアカウントを追加
                </button>
              </form>

              <div className="staff-list-section">
                <h3>登録済みスタッフアカウント ({staffList.length})</h3>
                {staffLoading ? (
                  <p className="muted small">読み込み中...</p>
                ) : staffList.length === 0 ? (
                  <p className="muted small">
                    まだスタッフアカウントがありません。上のフォームから追加してください。
                  </p>
                ) : (
                  <div className="ticket-list">
                    {staffList.map((staff) => (
                      <div key={staff.id} className="staff-row">
                        <div className="staff-row-top">
                          <div className="ticket-main">
                            <strong>{staff.display_name}</strong>
                            <span className="mono small muted">ID: {staff.login_id}</span>
                            <span
                              className={`status-pill ${staff.is_active ? 'pill-done' : ''}`}
                            >
                              {staff.is_active ? '有効' : '無効'}
                            </span>
                          </div>
                          <div className="ticket-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => void handleToggleStaffActive(staff)}
                            >
                              {staff.is_active ? '無効化' : '有効化'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                setPasswordEditId(
                                  passwordEditId === staff.id ? null : staff.id,
                                )
                                setPasswordEditValue('')
                              }}
                            >
                              PW変更
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-outline btn-sm"
                              onClick={() => void handleDeleteStaff(staff)}
                            >
                              削除
                            </button>
                          </div>
                        </div>

                        {passwordEditId === staff.id && (
                          <div className="inline-form">
                            <input
                              type="password"
                              minLength={6}
                              placeholder="新しいパスワード（6文字以上）"
                              value={passwordEditValue}
                              onChange={(e) => setPasswordEditValue(e.target.value)}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busy}
                              onClick={() => void handleUpdateStaffPassword(staff.id)}
                            >
                              保存
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
