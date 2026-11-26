import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Yetkisiz erişim' }, { status: 401 })
    }

    const statusFilter = request.nextUrl.searchParams.get('status')
    const limitParam = Number(request.nextUrl.searchParams.get('limit') || '50')
    const limit = Number.isFinite(limitParam) ? Math.min(100, Math.max(1, limitParam)) : 50

    let q = supabase
      .from('mcp_audit_logs')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (statusFilter === 'success' || statusFilter === 'error' || statusFilter === 'denied') {
      q = q.eq('status', statusFilter)
    }

    const { data, error } = await q
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ logs: data || [] })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'İç sunucu hatası' },
      { status: 500 }
    )
  }
}
