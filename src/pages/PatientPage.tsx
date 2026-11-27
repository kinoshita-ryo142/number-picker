import { useCallback, useEffect, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { Alert, Badge, Button, Card, FormField, Input, PageContainer } from '../components/ui.tsx'
import { isSupabaseConfigured, supabase } from '../lib/supabase.ts'
import { playCallChime } from '../lib/sound.ts'
import type { ClinicQueueState, VerifiedTicketStatus } from '../types/queue.ts'

interface PatientPageProps {
  slug: string
}

interface StoredCredentials {
  ticketNumber: number
  passcode: string
}

export function PatientPage({ slug }: PatientPageProps) {
  const storageKey = `clinic-ticket:${slug}`

  const [clinicInfo, setClinicInfo] = useState<ClinicQueueState | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [loadingClinic, setLoadingClinic] = useState(true)

  const [ticketInput, setTicketInput] = useState('')
  const [passcodeInput, setPasscodeInput] = useState('')
  const [credentials, setCredentials] = useState<StoredCredentials | null>(null)

  const [verified, setVerified] = useState<VerifiedTicketStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [soundEnabled, setSoundEnabled] = useState(false)

  const prevStatusRef = useRef<string | null>(null)

  // クリニック公開情報の取得
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoadingClinic(false)
      return
    }
    setLoadingClinic(true)
    supabase
      .from('clinic_queue_state')
      .select('*')
      .eq('slug', slug.toLowerCase())
      .maybeSingle<ClinicQueueState>()
      .then(({ data, error }) => {
        if (error || !data) {
          setNotFound(true)
        } else {
          setClinicInfo(data)
          setNotFound(false)
        }
        setLoadingClinic(false)
      })
  }, [slug])

  // 番号＋4桁PINで照合RPCを実行
  const verifyTicket = useCallback(
    async (creds: StoredCredentials, silent = false) => {
      if (!silent) {
        setChecking(true)
        setErrorMsg(null)
      }
      const { data, error } = await supabase.rpc('verify_ticket', {
        p_slug: slug,
        p_ticket_number: creds.ticketNumber,
        p_passcode: creds.passcode,
      })

      if (!silent) setChecking(false)

      if (error) {
        setErrorMsg('照合中にエラーが発生しました。通信状況をご確認ください。')
        return
      }

      const rows = (data ?? []) as VerifiedTicketStatus[]
      if (rows.length === 0) {
        if (silent) {
          // 受付リセット等でセッションが切り替わった場合
          setVerified(null)
          setCredentials(null)
          sessionStorage.removeItem(storageKey)
          setErrorMsg('受付番号が無効になったか、新しい受付回に切り替わりました。')
        } else {
          setErrorMsg('番号または4桁パスワードが正しくありません。受付票をご確認ください。')
        }
        return
      }

      const next = rows[0]
      if (soundEnabled && prevStatusRef.current === 'waiting' && next.status === 'calling') {
        playCallChime()
      }
      prevStatusRef.current = next.status
      setVerified(next)
      setCredentials(creds)
      sessionStorage.setItem(storageKey, JSON.stringify(creds))
    },
    [slug, soundEnabled, storageKey],
  )

  // リロード時も sessionStorage から自動復元
  useEffect(() => {
    if (!clinicInfo) return
    const raw = sessionStorage.getItem(storageKey)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw) as StoredCredentials
      if (parsed.ticketNumber && parsed.passcode) {
        setTicketInput(String(parsed.ticketNumber))
        setPasscodeInput(parsed.passcode)
        void verifyTicket(parsed, true)
      }
    } catch {
      sessionStorage.removeItem(storageKey)
    }
  }, [clinicInfo, storageKey, verifyTicket])

  // Supabase Realtime で clinic_queue_state の更新を購読し、自動再照合
  useEffect(() => {
    if (!clinicInfo || !credentials) return

    const channel = supabase
      .channel(`patient-queue-${clinicInfo.clinic_id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'clinic_queue_state',
          filter: `clinic_id=eq.${clinicInfo.clinic_id}`,
        },
        () => {
          void verifyTicket(credentials, true)
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [clinicInfo, credentials, verifyTicket])

  const handleSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    const num = Number.parseInt(ticketInput, 10)
    const pin = passcodeInput.trim()
    if (!Number.isInteger(num) || num < 1) {
      setErrorMsg('有効な受付番号を入力してください。')
      return
    }
    if (!/^[0-9]{4}$/.test(pin)) {
      setErrorMsg('パスワードは数字4桁で入力してください。')
      return
    }
    await verifyTicket({ ticketNumber: num, passcode: pin }, false)
  }

  const handleClear = () => {
    setVerified(null)
    setCredentials(null)
    prevStatusRef.current = null
    sessionStorage.removeItem(storageKey)
  }

  if (!isSupabaseConfigured) {
    return (
      <PageContainer narrow>
        <Card>
          <h1 className="text-xl font-bold">設定エラー</h1>
          <p className="mt-2 text-slate-600">
            接続設定が完了していません。クリニックスタッフへお知らせください。
          </p>
        </Card>
      </PageContainer>
    )
  }

  if (loadingClinic) {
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
          <h1 className="text-xl font-bold">クリニックが見つかりません</h1>
          <p className="mt-2 text-slate-600">
            URLが正しいか、受付のQRコードをもう一度ご確認ください。
          </p>
        </Card>
      </PageContainer>
    )
  }

  return (
    <PageContainer narrow>
      <Card>
        <Badge className="mb-1.5">順番待ち確認</Badge>
        <h1 className="mt-1 mb-2 text-[1.6rem] leading-tight font-bold">
          {clinicInfo.clinic_name}
        </h1>
        <p className="text-sm text-slate-600">
          画面を開いたままにしておくと自動で最新状態に更新されます。
        </p>
      </Card>

      {!verified ? (
        <Card>
          <h2 className="mb-3 text-lg font-bold">受付番号とパスワードを入力</h2>
          <form className="flex flex-col gap-3.5" onSubmit={handleSubmit}>
            <FormField label="受付番号">
              <Input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="例: 12"
                value={ticketInput}
                onChange={(e) => setTicketInput(e.target.value)}
              />
            </FormField>
            <FormField label="パスワード（数字4桁）">
              <Input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                required
                placeholder="例: 4821"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
              />
            </FormField>
            {errorMsg && <Alert variant="error">{errorMsg}</Alert>}
            <Button type="submit" size="lg" disabled={checking}>
              {checking ? '確認中...' : '待ち人数を確認する'}
            </Button>
          </form>
        </Card>
      ) : (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-slate-600">あなたの受付番号</span>
            <strong className="text-2xl">{verified.ticket_number} 番</strong>
          </div>

          {verified.status === 'waiting' && (
            <div className="my-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-6 text-center">
              {verified.ahead_count === 0 ? (
                <>
                  <p className="mb-1.5 text-2xl font-bold text-brand">まもなく順番です</p>
                  <p className="text-slate-600">待合室の近くでお待ちください。</p>
                </>
              ) : (
                <>
                  <p className="text-[0.95rem] text-slate-600">あなたの前に待っている人数</p>
                  <p className="mt-2 text-2xl">
                    あと{' '}
                    <strong className="mx-1 text-5xl font-bold text-brand">
                      {verified.ahead_count}
                    </strong>{' '}
                    人
                  </p>
                </>
              )}
            </div>
          )}

          {verified.status === 'calling' && (
            <div className="my-4 rounded-xl border border-amber-500 bg-amber-100 px-3 py-6 text-center">
              <p className="mb-1.5 text-2xl font-bold text-brand">お呼び出し中です！</p>
              <p>診察室・受付までお越しください。</p>
            </div>
          )}

          {verified.status === 'done' && (
            <div className="my-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-6 text-center">
              <p className="mb-1.5 text-2xl font-bold text-brand">診察が完了しました</p>
              <p className="text-slate-600">ご来院ありがとうございました。</p>
            </div>
          )}

          {verified.status === 'cancelled' && (
            <div className="my-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-6 text-center">
              <p className="mb-1.5 text-2xl font-bold text-brand">キャンセルされました</p>
              <p className="text-slate-600">ご不明な点は受付スタッフまでお声がけください。</p>
            </div>
          )}

          <dl className="my-4 grid grid-cols-2 gap-2.5">
            <div className="rounded-[10px] bg-slate-50 px-3 py-2.5">
              <dt className="text-xs text-slate-600">現在呼び出し中</dt>
              <dd className="mt-1 font-bold">
                {verified.current_number !== null ? `${verified.current_number} 番` : '準備中'}
              </dd>
            </div>
            <div className="rounded-[10px] bg-slate-50 px-3 py-2.5">
              <dt className="text-xs text-slate-600">最終更新</dt>
              <dd className="mt-1 font-bold">
                {new Date(verified.updated_at).toLocaleTimeString('ja-JP')}
              </dd>
            </div>
          </dl>

          <div className="mt-3.5 flex flex-col gap-2.5 border-t border-slate-200 pt-3.5">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(e) => setSoundEnabled(e.target.checked)}
              />
              呼び出し時にチャイム音を鳴らす
            </label>
            <Button variant="text" size="sm" onClick={handleClear}>
              別の番号を確認する
            </Button>
          </div>
        </Card>
      )}
    </PageContainer>
  )
}
