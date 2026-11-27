import { useCallback, useEffect, useState } from 'react'
import type { SubmitEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Alert, Badge, Button, Card, FormField, Input, PageContainer } from '../components/ui.tsx'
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

  const handleLogin = async (e: SubmitEvent<HTMLFormElement>) => {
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

  const handleCreateClinic = async (e: SubmitEvent<HTMLFormElement>) => {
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

  const handleUpdateClinicName = async (e: SubmitEvent<HTMLFormElement>) => {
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

  const handleCreateStaff = async (e: SubmitEvent<HTMLFormElement>) => {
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

  if (authLoading) {
    return (
      <PageContainer narrow>
        <p className="text-center text-slate-600">読み込み中...</p>
      </PageContainer>
    )
  }

  // 未ログイン: 管理者ログインのみ
  if (!session) {
    return (
      <PageContainer narrow>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <Badge className="mb-1.5">システム管理者</Badge>
              <h1 className="mt-1 mb-2 text-[1.6rem] leading-tight font-bold">管理者ログイン</h1>
            </div>
            <Button variant="text" onClick={() => onNavigate('/')}>
              トップへ
            </Button>
          </div>
          <p className="mb-4 text-sm text-slate-600">
            新規クリニックの登録や、各クリニックのスタッフアカウント設定を行うための管理者画面です。
          </p>

          <form className="flex flex-col gap-3.5" onSubmit={handleLogin}>
            <FormField label="メールアドレス">
              <Input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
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

  if (clinicsLoading || isAdmin === null) {
    return (
      <PageContainer narrow>
        <p className="text-center text-slate-600">管理者情報を読み込み中...</p>
      </PageContainer>
    )
  }

  if (!isAdmin) {
    return (
      <PageContainer narrow>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-xl font-bold">管理者権限がありません</h1>
            <Button variant="text" onClick={() => void supabase.auth.signOut()}>
              ログアウト
            </Button>
          </div>
          <p className="mt-2 text-slate-600">
            ログイン中のアカウント（{session.user.email}）にはシステム管理者権限が付与されていません。
            Supabase の <code>admin_users</code> テーブルにユーザーIDを登録してください。
          </p>
        </Card>
      </PageContainer>
    )
  }

  const selectedClinic = clinics.find((c) => c.id === selectedClinicId) ?? null
  const staffLoginUrl = selectedClinic
    ? `${window.location.origin}/c/${selectedClinic.slug}/staff`
    : ''
  const patientUrl = selectedClinic ? `${window.location.origin}/c/${selectedClinic.slug}` : ''

  return (
    <PageContainer>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Badge className="mb-1.5">システム管理者 / {session.user.email}</Badge>
          <h1 className="mt-1 mb-2 text-[1.6rem] leading-tight font-bold">
            クリニック・スタッフ管理
          </h1>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="text" onClick={() => onNavigate('/')}>
            トップへ
          </Button>
          <Button variant="text" onClick={() => void supabase.auth.signOut()}>
            ログアウト
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <Card>
          <h2 className="mb-2 text-lg font-bold">新規クリニック登録</h2>
          <p className="mb-4 text-sm text-slate-600">
            クリニック名とURLスラッグを登録すると、専用のスタッフログイン画面と患者様用画面が発行されます。
          </p>
          <form className="flex flex-col gap-3.5" onSubmit={handleCreateClinic}>
            <FormField label="クリニック名">
              <Input
                type="text"
                required
                value={newClinicName}
                onChange={(e) => setNewClinicName(e.target.value)}
                placeholder="例: さくら内科クリニック"
              />
            </FormField>
            <FormField
              label="URLスラッグ（半角英小文字・数字・ハイフン）"
              hint={`スタッフログインURL: ${window.location.origin}/c/${
                newClinicSlug.trim().toLowerCase() || 'sakura-naika'
              }/staff`}
            >
              <Input
                type="text"
                required
                value={newClinicSlug}
                onChange={(e) => setNewClinicSlug(e.target.value)}
                placeholder="例: sakura-naika"
              />
            </FormField>
            {clinicFormError && <Alert variant="error">{clinicFormError}</Alert>}
            {clinicFormMessage && <Alert variant="info">{clinicFormMessage}</Alert>}
            <Button type="submit" disabled={busy}>
              新規クリニックを登録
            </Button>
          </form>

          <div className="mt-6 border-t border-slate-200 pt-4">
            <h3 className="mb-2.5 text-base font-bold">登録済みクリニック ({clinics.length})</h3>
            {clinics.length === 0 ? (
              <p className="text-sm text-slate-600">まだクリニックが登録されていません。</p>
            ) : (
              <div className="flex flex-col gap-2">
                {clinics.map((c) => {
                  const active = c.id === selectedClinicId
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`flex w-full flex-col gap-0.5 rounded-[10px] border px-3.5 py-3 text-left transition-colors ${
                        active
                          ? 'border-brand bg-brand-soft'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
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
                      <strong className="text-slate-900">{c.name}</strong>
                      <span className="font-mono text-sm text-slate-600">/c/{c.slug}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </Card>

        <Card>
          {!selectedClinic ? (
            <p className="py-6 text-center text-slate-600">
              左側からクリニックを選択するか、新規クリニックを登録してください。
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <Badge className="mb-1.5">選択中のクリニック</Badge>
                  {!editingClinicName ? (
                    <h2 className="text-xl font-bold">{selectedClinic.name}</h2>
                  ) : null}
                  <span className="font-mono text-sm text-slate-600">
                    slug: {selectedClinic.slug}
                  </span>
                </div>
                <div className="flex gap-2">
                  {!editingClinicName && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setEditClinicNameValue(selectedClinic.name)
                        setEditingClinicName(true)
                        setConfirmDeleteOpen(false)
                        setClinicManageError(null)
                        setClinicManageMessage(null)
                      }}
                    >
                      クリニック名を変更
                    </Button>
                  )}
                  <Button
                    variant="dangerOutline"
                    size="sm"
                    onClick={() => {
                      setConfirmDeleteOpen((prev) => !prev)
                      setDeleteConfirmInput('')
                      setEditingClinicName(false)
                      setClinicManageError(null)
                      setClinicManageMessage(null)
                    }}
                  >
                    クリニックを削除
                  </Button>
                </div>
              </div>

              {editingClinicName && (
                <form className="mt-3 flex gap-2" onSubmit={handleUpdateClinicName}>
                  <Input
                    type="text"
                    required
                    value={editClinicNameValue}
                    onChange={(e) => setEditClinicNameValue(e.target.value)}
                    placeholder="新しいクリニック名"
                    aria-label="新しいクリニック名"
                  />
                  <Button type="submit" size="sm" className="shrink-0" disabled={busy}>
                    保存
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    onClick={() => setEditingClinicName(false)}
                  >
                    キャンセル
                  </Button>
                </form>
              )}

              {clinicManageError && <Alert variant="error">{clinicManageError}</Alert>}
              {clinicManageMessage && <Alert variant="info">{clinicManageMessage}</Alert>}

              {confirmDeleteOpen && (
                <div className="mt-3.5 flex flex-col gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4">
                  <h3 className="text-base font-bold text-red-700">
                    本当に「{selectedClinic.name}」を削除しますか？
                  </h3>
                  <p className="text-sm text-slate-800">
                    この操作は取り消せません。クリニックに登録されたスタッフアカウント、発券・順番待ち履歴、患者様用URL（
                    <code>/c/{selectedClinic.slug}</code>）がすべて完全に削除されます。
                  </p>
                  <label className="flex flex-col gap-1.5 text-sm">
                    <span>
                      削除を実行するには、URLスラッグ「<strong>{selectedClinic.slug}</strong>
                      」を入力してください
                    </span>
                    <Input
                      type="text"
                      value={deleteConfirmInput}
                      onChange={(e) => setDeleteConfirmInput(e.target.value)}
                      placeholder={selectedClinic.slug}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy || deleteConfirmInput.trim() !== selectedClinic.slug}
                      onClick={() => void handleDeleteClinic()}
                    >
                      本当に削除する
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setConfirmDeleteOpen(false)
                        setDeleteConfirmInput('')
                      }}
                    >
                      キャンセル
                    </Button>
                  </div>
                </div>
              )}

              <div className="mt-3.5 flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm text-slate-600">スタッフ用ログインURL</span>
                  <div className="break-all rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs">
                    <code>{staffLoginUrl}</code>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopy('staff', staffLoginUrl)}
                    >
                      {copiedKey === 'staff' ? 'コピー済み' : 'URLをコピー'}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => onNavigate(`/c/${selectedClinic.slug}/staff`)}
                    >
                      スタッフログイン画面を開く →
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-sm text-slate-600">患者様用 閲覧URL</span>
                  <div className="break-all rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs">
                    <code>{patientUrl}</code>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopy('patient', patientUrl)}
                    >
                      {copiedKey === 'patient' ? 'コピー済み' : 'URLをコピー'}
                    </Button>
                    <Button
                      variant="text"
                      size="sm"
                      onClick={() => onNavigate(`/c/${selectedClinic.slug}`)}
                    >
                      患者画面を開く →
                    </Button>
                  </div>
                </div>
              </div>

              <hr className="my-5 border-t border-slate-200" />

              <h3 className="mb-1 text-base font-bold">スタッフ用アカウントを追加</h3>
              <p className="mb-3.5 text-sm text-slate-600">
                このクリニックのスタッフ画面（<code>/c/{selectedClinic.slug}/staff</code>
                ）にログインできるアカウントを発行します。
              </p>

              <form className="flex flex-col gap-3.5" onSubmit={handleCreateStaff}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label="スタッフID（半角英数字）">
                    <Input
                      type="text"
                      required
                      value={newStaffLoginId}
                      onChange={(e) => setNewStaffLoginId(e.target.value)}
                      placeholder="例: reception1"
                    />
                  </FormField>
                  <FormField label="表示名">
                    <Input
                      type="text"
                      value={newStaffDisplayName}
                      onChange={(e) => setNewStaffDisplayName(e.target.value)}
                      placeholder="例: 受付スタッフA"
                    />
                  </FormField>
                </div>
                <FormField label="パスワード（6文字以上）">
                  <Input
                    type="password"
                    required
                    minLength={6}
                    value={newStaffPassword}
                    onChange={(e) => setNewStaffPassword(e.target.value)}
                  />
                </FormField>
                {staffError && <Alert variant="error">{staffError}</Alert>}
                {staffMessage && <Alert variant="info">{staffMessage}</Alert>}
                <Button type="submit" disabled={busy}>
                  スタッフアカウントを追加
                </Button>
              </form>

              <div className="mt-5 border-t border-slate-200 pt-4">
                <h3 className="mb-2.5 text-base font-bold">
                  登録済みスタッフアカウント ({staffList.length})
                </h3>
                {staffLoading ? (
                  <p className="text-sm text-slate-600">読み込み中...</p>
                ) : staffList.length === 0 ? (
                  <p className="text-sm text-slate-600">
                    まだスタッフアカウントがありません。上のフォームから追加してください。
                  </p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {staffList.map((staff) => (
                      <div
                        key={staff.id}
                        className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-3">
                            <strong>{staff.display_name}</strong>
                            <span className="font-mono text-sm text-slate-600">
                              ID: {staff.login_id}
                            </span>
                            <Badge variant={staff.is_active ? 'success' : 'neutral'}>
                              {staff.is_active ? '有効' : '無効'}
                            </Badge>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleToggleStaffActive(staff)}
                            >
                              {staff.is_active ? '無効化' : '有効化'}
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setPasswordEditId(
                                  passwordEditId === staff.id ? null : staff.id,
                                )
                                setPasswordEditValue('')
                              }}
                            >
                              PW変更
                            </Button>
                            <Button
                              variant="dangerOutline"
                              size="sm"
                              onClick={() => void handleDeleteStaff(staff)}
                            >
                              削除
                            </Button>
                          </div>
                        </div>

                        {passwordEditId === staff.id && (
                          <div className="flex gap-2">
                            <Input
                              type="password"
                              minLength={6}
                              placeholder="新しいパスワード（6文字以上）"
                              value={passwordEditValue}
                              onChange={(e) => setPasswordEditValue(e.target.value)}
                            />
                            <Button
                              size="sm"
                              className="shrink-0"
                              disabled={busy}
                              onClick={() => void handleUpdateStaffPassword(staff.id)}
                            >
                              保存
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </Card>
      </div>
    </PageContainer>
  )
}
