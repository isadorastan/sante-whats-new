import { useCallback, useEffect, useState } from 'react'
import { fetchMe, type Account } from '../api/auth'
import { cancelCheckin, createCheckin, fetchClassInvites, fetchClassWeek } from '../api/class'
import { clearToken, hasSession, setUnauthorizedHandler } from '../api/http'
import { ClassRanking } from '../components/ClassRanking'
import { ClassStats } from '../components/ClassStats'
import { ClassWeek } from '../components/ClassWeek'
import { invitesEnabled } from '../components/ClassInvites'
import { InstallHint } from '../components/InstallHint'
import { LoginPage } from './LoginPage'
import type { ClassInvite, ClassInvites, ClassModality, ClassWeek as ClassWeekData } from '../types'
import { brazilToday } from '../utils/dates'
import { addIsoDays, weekStartMonday } from '../utils/classDates'
import { adminHref } from '../utils/paths'

type Gate = 'checking' | 'out' | 'student' | 'professor' | 'error'
type StudentTab = 'checkin' | 'comunidade' | 'estatisticas'

const TAB_TITLE: Record<StudentTab, string> = {
  checkin: 'Check-in',
  comunidade: 'Comunidade',
  estatisticas: 'Estatísticas',
}

export function CheckinApp() {
  const [gate, setGate] = useState<Gate>(() => (hasSession() ? 'checking' : 'out'))
  const [account, setAccount] = useState<Account | null>(null)
  const [gateError, setGateError] = useState<string | null>(null)
  const [tab, setTab] = useState<StudentTab>('checkin')
  const [modality, setModality] = useState<ClassModality>('hyrox')
  const [weekStart, setWeekStart] = useState(() => weekStartMonday(brazilToday()))
  const [week, setWeek] = useState<ClassWeekData | null>(null)
  const [weekError, setWeekError] = useState<string | null>(null)
  const [loadingWeek, setLoadingWeek] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pendingInvites, setPendingInvites] = useState<ClassInvite[]>([])
  const [invites, setInvites] = useState<ClassInvites | null>(null)
  const [focusInvite, setFocusInvite] = useState<{ slotId: number; date: string } | null>(null)
  const [inviteTick, setInviteTick] = useState(0)

  const loadAccount = useCallback(async () => {
    if (!hasSession()) {
      setGate('out')
      setAccount(null)
      return
    }
    setGate('checking')
    setGateError(null)
    try {
      const me = await fetchMe()
      if (me.role !== 'student') {
        setAccount(null)
        setGate('professor')
        return
      }
      if (!me.name) {
        clearToken()
        setAccount(null)
        setGateError('Sua conta não está mais na turma.')
        setGate('out')
        return
      }
      setAccount(me)
      setGate('student')
    } catch (err) {
      if (!hasSession()) {
        setGate('out')
        return
      }
      setGateError(err instanceof Error ? err.message : 'Falha ao validar sessão')
      setGate('error')
    }
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAccount(null)
      setGate('out')
      setGateError(null)
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  useEffect(() => {
    void loadAccount()
  }, [loadAccount])

  useEffect(() => {
    if (gate !== 'student' || !account) return
    if (account.crossfit && !account.hyrox) setModality('crossfit')
    else if (account.hyrox && !account.crossfit) setModality('hyrox')
  }, [gate, account])

  useEffect(() => {
    if (gate !== 'student') return
    let cancelled = false
    void fetchClassInvites()
      .then((data) => {
        if (!cancelled) {
          const today = brazilToday()
          setInvites(data)
          setPendingInvites(
            data.received.filter(
              (invite) =>
                invite.status === 'pending' && invite.classOn >= today && invitesEnabled(invite.modality),
            ),
          )
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInvites(null)
          setPendingInvites([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [gate, inviteTick])

  useEffect(() => {
    if (gate !== 'student') return
    let cancelled = false
    setLoadingWeek(true)
    void fetchClassWeek(weekStart)
      .then((next) => {
        if (!cancelled) {
          setWeek(next)
          setWeekError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setWeekError(err instanceof Error ? err.message : 'Falha ao carregar a semana')
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingWeek(false)
      })
    return () => {
      cancelled = true
    }
  }, [gate, weekStart])

  async function refreshWeek() {
    const next = await fetchClassWeek(weekStart)
    setWeek(next)
  }

  async function handleCheckIn(slotId: number, date: string) {
    setBusyId(`${date}-${slotId}`)
    setWeekError(null)
    try {
      await createCheckin(slotId, date)
      await refreshWeek()
    } catch (err) {
      setWeekError(err instanceof Error ? err.message : 'Falha ao fazer check-in')
    } finally {
      setBusyId(null)
    }
  }

  async function handleCancel(checkinId: number) {
    setBusyId(`leave-${checkinId}`)
    setWeekError(null)
    try {
      await cancelCheckin(checkinId)
      await refreshWeek()
    } catch (err) {
      setWeekError(err instanceof Error ? err.message : 'Falha ao sair da aula')
    } finally {
      setBusyId(null)
    }
  }

  function logout() {
    clearToken()
    setAccount(null)
    setWeek(null)
    setGate('out')
  }

  if (gate === 'checking') {
    return (
      <div className="login-screen">
        <p className="page-status">Carregando...</p>
      </div>
    )
  }

  if (gate === 'error') {
    return (
      <div className="login-screen">
        <div className="whatsapp-banner whatsapp-banner--error">{gateError}</div>
        <button type="button" className="btn btn--primary" onClick={() => void loadAccount()}>
          Tentar de novo
        </button>
      </div>
    )
  }

  if (gate === 'professor') {
    return (
      <div className="login-screen">
        <div className="login-card">
          <p>Esta entrada é dos alunos.</p>
          <a className="btn btn--primary" href={adminHref()}>
            Ir para a agenda
          </a>
        </div>
      </div>
    )
  }

  if (gate === 'out') {
    return (
      <div className="checkin-login">
        <InstallHint />
        {gateError ? (
          <div className="whatsapp-banner whatsapp-banner--error">{gateError}</div>
        ) : null}
        <LoginPage
          title="Centro de Treinamento Santé"
          tagline="Check-in da semana"
          expectedRole="student"
          wrongRoleMessage="Esta entrada é dos alunos."
          alternateHref={adminHref()}
          alternateLabel="É professor? Ir para a agenda"
          onSuccess={() => void loadAccount()}
        />
      </div>
    )
  }

  return (
    <div className="checkin-shell">
      <header className="page-header checkin-header">
        <div className="checkin-header__top">
          <div>
            <p className="page-header__title">{TAB_TITLE[tab]}</p>
            <p className="page-header__subtitle">{account?.name}</p>
          </div>
          <button type="button" className="btn" onClick={logout}>
            Sair
          </button>
        </div>
        <div className="segmented class-sections" role="tablist" aria-label="Área do aluno">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'checkin'}
            className={tab === 'checkin' ? 'is-active' : undefined}
            onClick={() => setTab('checkin')}
          >
            Check-in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'comunidade'}
            className={tab === 'comunidade' ? 'is-active' : undefined}
            onClick={() => setTab('comunidade')}
          >
            Comunidade
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'estatisticas'}
            className={tab === 'estatisticas' ? 'is-active' : undefined}
            onClick={() => setTab('estatisticas')}
          >
            Estatísticas
          </button>
        </div>
      </header>
      {pendingInvites.length > 0 ? (
        <button
          type="button"
          className="class-invite-notice"
          onClick={() => {
            const invite = pendingInvites[0]
            setTab('checkin')
            if (!invite) return
            setModality(invite.modality)
            setWeekStart(weekStartMonday(invite.classOn))
            setFocusInvite({ slotId: invite.slotId, date: invite.classOn })
          }}
        >
          {pendingInvites.length === 1
            ? `${pendingInvites[0].fromName} te convidou para treinar`
            : `Você tem ${pendingInvites.length} convites para treinar`}
        </button>
      ) : null}
      <InstallHint />
      <div className="class-page__body">
          {tab === 'comunidade' && account && (account.crossfit || account.hyrox) ? (
            <ClassRanking
              crossfit={account.crossfit}
              hyrox={account.hyrox}
              modality={modality}
              onModality={setModality}
            />
          ) : null}
          {tab === 'estatisticas' && account && (account.crossfit || account.hyrox) ? (
            <ClassStats crossfit={account.crossfit} hyrox={account.hyrox} />
          ) : null}
          {tab === 'checkin' && weekError ? (
            <div className="whatsapp-banner whatsapp-banner--error">{weekError}</div>
          ) : null}
          {account && !account.crossfit && !account.hyrox ? (
            <p className="class-empty">Sua conta não está no Crossfit nem no Hyrox.</p>
          ) : null}
          {tab === 'checkin' && loadingWeek && !week ? <p className="page-status">Carregando agenda...</p> : null}
          {tab === 'checkin' && week && (account?.crossfit || account?.hyrox) ? (
            <div className="class-week-wrap">
              {loadingWeek ? (
                <div className="class-week-loading" role="status">
                  <span className="class-week-loading__spin" aria-hidden="true" />
                  Carregando...
                </div>
              ) : null}
              <ClassWeek
                week={week}
                modality={modality}
                onModality={setModality}
              onShiftWeek={(delta) =>
                setWeekStart((current) => {
                  const thisWeek = weekStartMonday(brazilToday())
                  const following = addIsoDays(thisWeek, 7)
                  const next = addIsoDays(current, delta * 7)
                  if (next < thisWeek) return thisWeek
                  if (next > following) return following
                  return next
                })
              }
                onCheckIn={handleCheckIn}
                onCancel={handleCancel}
                busyId={busyId}
                invites={invites}
                focusInvite={focusInvite}
                onInvitesChanged={() => {
                  setInviteTick((current) => current + 1)
                  void refreshWeek().catch((err: unknown) => {
                    setWeekError(err instanceof Error ? err.message : 'Falha ao carregar a semana')
                  })
                }}
              />
            </div>
          ) : null}
      </div>
    </div>
  )
}