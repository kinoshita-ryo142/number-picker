import { useState } from 'react'
import type { FormEvent } from 'react'

interface HomePageProps {
  onNavigate: (path: string) => void
}

export function HomePage({ onNavigate }: HomePageProps) {
  const [patientSlug, setPatientSlug] = useState('')
  const [staffSlug, setStaffSlug] = useState('')

  const handleOpenClinic = (e: FormEvent) => {
    e.preventDefault()
    const cleaned = patientSlug.trim().toLowerCase()
    if (!cleaned) return
    onNavigate(`/c/${cleaned}`)
  }

  const handleOpenStaff = (e: FormEvent) => {
    e.preventDefault()
    const cleaned = staffSlug.trim().toLowerCase()
    if (!cleaned) return
    onNavigate(`/c/${cleaned}/staff`)
  }

  return (
    <main className="container narrow">
      <section className="card hero-card">
        <p className="badge">クリニック向け 順番待ちアプリ</p>
        <h1>順番待ち確認システム</h1>
        <p className="muted">
          管理者がクリニックとスタッフアカウントを登録し、各クリニックのスタッフは専用ログイン画面から番号発券・呼び出しを行えます。
        </p>

        <div className="action-stack">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => onNavigate('/admin')}
          >
            システム管理者ログインへ
          </button>
        </div>
      </section>

      <section className="card">
        <h2>クリニック スタッフログイン</h2>
        <p className="muted small">
          クリニックごとのスタッフ専用画面（発券・呼び出し）を開くにはクリニックIDを入力してください。
        </p>
        <form className="inline-form" onSubmit={handleOpenStaff}>
          <input
            type="text"
            placeholder="例: sakura-clinic"
            value={staffSlug}
            onChange={(e) => setStaffSlug(e.target.value)}
            aria-label="スタッフ用クリニックID"
          />
          <button type="submit" className="btn btn-secondary">
            ログインへ
          </button>
        </form>
      </section>

      <section className="card">
        <h2>患者様用 閲覧ページを開く</h2>
        <p className="muted small">
          受付のQRコードから直接アクセスするか、クリニックIDを入力してください。
        </p>
        <form className="inline-form" onSubmit={handleOpenClinic}>
          <input
            type="text"
            placeholder="例: sakura-clinic"
            value={patientSlug}
            onChange={(e) => setPatientSlug(e.target.value)}
            aria-label="患者様用クリニックID"
          />
          <button type="submit" className="btn btn-secondary">
            開く
          </button>
        </form>
      </section>
    </main>
  )
}
