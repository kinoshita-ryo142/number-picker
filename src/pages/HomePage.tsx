import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { Badge, Button, Card, Input, PageContainer } from '../components/ui.tsx'

interface HomePageProps {
  onNavigate: (path: string) => void
}

export function HomePage({ onNavigate }: HomePageProps) {
  const [patientSlug, setPatientSlug] = useState('')
  const [staffSlug, setStaffSlug] = useState('')

  const handleOpenClinic = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    const cleaned = patientSlug.trim().toLowerCase()
    if (!cleaned) return
    onNavigate(`/c/${cleaned}`)
  }

  const handleOpenStaff = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    const cleaned = staffSlug.trim().toLowerCase()
    if (!cleaned) return
    onNavigate(`/c/${cleaned}/staff`)
  }

  return (
    <PageContainer narrow>
      <Card>
        <Badge className="mb-1.5">クリニック向け 順番待ちアプリ</Badge>
        <h1 className="mt-1 mb-2 text-[1.6rem] leading-tight font-bold">順番待ち確認システム</h1>
        <p className="text-slate-600">
          管理者がクリニックとスタッフアカウントを登録し、各クリニックのスタッフは専用ログイン画面から番号発券・呼び出しを行えます。
        </p>

        <div className="mt-4 flex flex-col gap-2.5">
          <Button size="lg" onClick={() => onNavigate('/admin')}>
            システム管理者ログインへ
          </Button>
        </div>
      </Card>

      <Card>
        <h2 className="mb-2 text-lg font-bold">クリニック スタッフログイン</h2>
        <p className="text-sm text-slate-600">
          クリニックごとのスタッフ専用画面（発券・呼び出し）を開くにはクリニックIDを入力してください。
        </p>
        <form className="mt-3 flex gap-2" onSubmit={handleOpenStaff}>
          <Input
            type="text"
            placeholder="例: sakura-clinic"
            value={staffSlug}
            onChange={(e) => setStaffSlug(e.target.value)}
            aria-label="スタッフ用クリニックID"
          />
          <Button type="submit" variant="secondary" className="shrink-0">
            ログインへ
          </Button>
        </form>
      </Card>

      <Card>
        <h2 className="mb-2 text-lg font-bold">患者様用 閲覧ページを開く</h2>
        <p className="text-sm text-slate-600">
          受付のQRコードから直接アクセスするか、クリニックIDを入力してください。
        </p>
        <form className="mt-3 flex gap-2" onSubmit={handleOpenClinic}>
          <Input
            type="text"
            placeholder="例: sakura-clinic"
            value={patientSlug}
            onChange={(e) => setPatientSlug(e.target.value)}
            aria-label="患者様用クリニックID"
          />
          <Button type="submit" variant="secondary" className="shrink-0">
            開く
          </Button>
        </form>
      </Card>
    </PageContainer>
  )
}
