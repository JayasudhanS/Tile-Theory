import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../data/apiClient'
import { repository } from '../../data/repository'
import { useAuthStore } from '../../store/useAuthStore'
import { AVAILABILITY_LABEL } from '../../data/types'
import { AdminHead } from './AdminPage'
import './AdminActivity.css'

/*
  ACTIVITY — who added, changed or removed what, when, and why.

  Several admins keep one catalogue. When a tile vanishes or a price moves,
  the next admin should not have to ask around: every line here names the
  person, says what they did in a sentence, quotes the reason they gave, and
  lists what changed from and to.

  Kept deliberately plain: a day-by-day list with three filters in words
  (Added / Changed / Removed), who, and what kind of thing.
*/

export interface ActivityEntry {
  id: string
  at: string
  actorId: string | null
  actorName: string
  actorRole: string
  action: string
  entityType: string
  entityId: string
  entityName: string
  reason: string
  changes: Record<string, [unknown, unknown]>
}

type Group = '' | 'added' | 'changed' | 'removed'

const TYPES: [string, string][] = [
  ['tile', 'Tiles'], ['mockup', 'Mockups'], ['moodboard', 'Moodboards'], ['render', 'Rendered mockups'],
  ['collection', 'Collections'], ['brochure', 'Brochures'], ['video', 'Videos'],
  ['panorama', '360° views'], ['account', 'Accounts'], ['file', 'Files'],
]

const PAGE = 60

export function AdminActivity() {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null)
  const [actors, setActors] = useState<{ id: string; name: string }[]>([])
  const [more, setMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [group, setGroup] = useState<Group>('')
  const [actor, setActor] = useState('')
  const [type, setType] = useState('')
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('')

  /* Typing settles before it asks the server. */
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 250)
    return () => clearTimeout(t)
  }, [query])

  const url = useCallback((before?: string) => {
    const p = new URLSearchParams({ limit: String(PAGE) })
    if (group) p.set('group', group)
    if (actor) p.set('actor', actor)
    if (type) p.set('type', type)
    if (q) p.set('q', q)
    if (before) p.set('before', before)
    return `/api/admin/activity?${p}`
  }, [group, actor, type, q])

  /* The newest request wins, so a quick change of filter never shows the
     answer to the previous one. */
  const ask = useRef(0)
  useEffect(() => {
    const mine = ++ask.current
    setEntries(null); setError(null)
    void api<{ entries: ActivityEntry[]; actors: { id: string; name: string }[] }>(url()).then((res) => {
      if (mine !== ask.current) return
      if (!res.ok) { setError(res.error); setEntries([]); return }
      setEntries(res.data.entries)
      setActors(res.data.actors)
      setMore(res.data.entries.length === PAGE)
    })
  }, [url])

  async function older() {
    const last = entries?.[entries.length - 1]
    if (!last) return
    setLoadingMore(true)
    const res = await api<{ entries: ActivityEntry[] }>(url(last.at))
    setLoadingMore(false)
    if (!res.ok) { setError(res.error); return }
    setEntries((e) => [...(e ?? []), ...res.data.entries])
    setMore(res.data.entries.length === PAGE)
  }

  const filtered = Boolean(group || actor || type || q)
  const days = byDay(entries ?? [])

  return (
    <div className="ascr act">
      <AdminHead
        kicker="Team"
        title="Activity"
        lede="Every tile, mockup, moodboard and account that was added, changed or removed — who did it, when, and the reason they gave."
      />

      <div className="act__filters">
        <input
          name="activity-search"
          autoComplete="off"
          className="ascr__search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search a name or a reason"
          aria-label="Search activity"
        />
        <div className="ascr__seg" role="group" aria-label="What happened">
          {([['', 'All'], ['added', 'Added'], ['changed', 'Changed'], ['removed', 'Removed']] as const).map(([k, label]) => (
            <button key={k || 'all'} className={`ascr__segbtn ${group === k ? 'is-on' : ''}`}
              aria-pressed={group === k} onClick={() => setGroup(k)}>{label}</button>
          ))}
        </div>
        <select className="act__select" name="activity-actor" autoComplete="off" value={actor}
          onChange={(e) => setActor(e.target.value)} aria-label="Who">
          <option value="">Anyone</option>
          {actors.map((a) => <option key={a.id} value={a.id}>{personOf(a.name).name}</option>)}
        </select>
        <select className="act__select" name="activity-type" autoComplete="off" value={type}
          onChange={(e) => setType(e.target.value)} aria-label="What kind of thing">
          <option value="">Everything</option>
          {TYPES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        {filtered && (
          <button className="act__clear" onClick={() => { setGroup(''); setActor(''); setType(''); setQuery('') }}>
            Clear filters
          </button>
        )}
      </div>

      {error && <p className="ascr__warn">{error}</p>}

      {entries === null ? (
        <div className="ascr__skeleton">{[0, 1, 2, 3].map((i) => <span key={i} />)}</div>
      ) : entries.length === 0 ? (
        <p className="ascr__empty">
          {filtered ? 'Nothing matches these filters.' : 'Nothing has been added, changed or removed yet.'}
        </p>
      ) : (
        <>
          {days.map(([day, list]) => (
            <section key={day} className="act__day">
              <h2 className="act__dayname">{day}</h2>
              <ol className="act__list">
                {list.map((e) => <ActivityLine key={e.id} entry={e} />)}
              </ol>
            </section>
          ))}
          {more && (
            <button className="act__more" onClick={() => void older()} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Show older activity'}
            </button>
          )}
        </>
      )}
    </div>
  )
}

/* ------------------------------------------------------------- one line */

export function ActivityLine({ entry, compact }: { entry: ActivityEntry; compact?: boolean }) {
  const me = useAuthStore((s) => s.user)
  const person = personOf(entry.actorName)
  const who = entry.actorId && entry.actorId === me?.id ? 'You' : person.name
  const kind = groupOf(entry.action)
  const { lead, name, tail, self } = sentence(entry)
  const changes = Object.entries(entry.changes ?? {})

  return (
    <li className={`actl actl--${kind} ${compact ? 'actl--compact' : ''}`}>
      <time className="actl__time" dateTime={entry.at} title={new Date(entry.at).toLocaleString()}>
        {compact ? relative(entry.at) : clock(entry.at)}
      </time>
      <span className="actl__dot" aria-hidden />
      <div className="actl__body">
        <p className="actl__what">
          {self ? (
            <><b>{name}</b> {lead}</>
          ) : (
            <>
              <b className="actl__who" title={person.email || undefined}>{who}</b> {lead}{' '}
              {name && <b>{name}</b>}{tail && <> {tail}</>}
            </>
          )}
        </p>
        {entry.reason && <q className="actl__reason">{entry.reason}</q>}
        {!compact && changes.length > 0 && (
          <dl className="actl__changes">
            {changes.map(([field, [before, after]]) => (
              <div key={field}>
                <dt>{FIELD[field] ?? field}</dt>
                <dd>
                  <s>{shown(field, before)}</s>
                  <span aria-label="became">→</span>
                  <ins>{shown(field, after)}</ins>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </li>
  )
}

/* ------------------------------------------------------------- words */

/* "Asha Menon (asha)" → name and username. */
export function personOf(actorName: string) {
  const m = /^(.*) \(([^()]*)\)$/.exec(actorName)
  return m ? { name: m[1]!, email: m[2]! } : { name: actorName, email: '' }
}

export function groupOf(action: string): 'added' | 'changed' | 'removed' {
  if (['deleted', 'declined'].includes(action) || action.endsWith('-removed')) return 'removed'
  if (['created', 'kept', 'invited', 'requested', 'approved'].includes(action) || action.endsWith('-added')) return 'added'
  return 'changed'
}

const NOUN: Record<string, string> = {
  tile: 'the tile', collection: 'the collection', brochure: 'the brochure', video: 'the video',
  mockup: 'the mockup', panorama: 'the mockup', moodboard: 'the moodboard', render: 'the rendered mockup',
  account: 'the account of', file: 'the file',
}
const SLOT: Record<string, string> = {
  photo: 'photo', texture: 'texture', 'room-shot': 'room shot', picture: 'picture',
  '360-view': '360° view', pdf: 'PDF', film: 'film',
}

function sentence(e: ActivityEntry): { lead: string; name: string; tail?: string; self?: boolean } {
  const noun = NOUN[e.entityType] ?? 'the item'
  const name = e.entityName
  switch (e.action) {
    case 'created': return { lead: e.entityType === 'account' ? 'created an account for' : `added ${noun.replace(/ of$/, '')}`, name }
    case 'edited': return { lead: `changed ${noun}`, name }
    case 'deleted': return { lead: `deleted ${noun}`, name }
    case 'shown': return { lead: `put ${noun}`, name, tail: 'back in the showroom' }
    case 'hidden': return { lead: `hid ${noun}`, name, tail: 'from the showroom' }
    case 'kept': return { lead: 'kept the rendered mockup', name }
    case 'requested': return { lead: 'asked to join Tile Theory', name, self: true }
    case 'approved': {
      const [who, as] = name.split(' · as ')
      return { lead: 'approved', name: who ?? name, tail: as ? `as ${as === 'Admin' ? 'an Admin' : 'a User'}` : undefined }
    }
    case 'declined': return { lead: 'declined the request from', name }
    case 'invited': return { lead: 'created an account for', name }
    case 'disabled': return { lead: 'disabled the account of', name }
    case 'enabled': return { lead: 'enabled the account of', name }
    case 'role-changed': return { lead: 'changed the role of', name }
    case 'password-reset': return { lead: 'reset the password of', name }
  }
  /* A file slot: "texture-replaced", "pdf-removed"… */
  const m = /^(.*)-(added|replaced|removed)$/.exec(e.action)
  if (m) {
    const slot = SLOT[m[1]!] ?? m[1]!.replace(/-/g, ' ')
    const target = noun.replace(/ of$/, '')
    if (m[2] === 'added') return { lead: `added the ${slot} to ${target}`, name }
    if (m[2] === 'replaced') return { lead: `replaced the ${slot} of ${target}`, name }
    return { lead: `removed the ${slot} from ${target}`, name }
  }
  return { lead: `${e.action.replace(/-/g, ' ')} ${noun}`, name }
}

const FIELD: Record<string, string> = {
  name: 'Name', code: 'Code', collection: 'Collection', collectionId: 'Collection', brand: 'Brand',
  category: 'Category', pattern: 'Pattern', type: 'Type', finish: 'Finish', colour: 'Colour',
  size: 'Size', sizes: 'Formats', thickness: 'Thickness', description: 'Description', price: 'Price',
  priceUnit: 'Priced per', status: 'Showroom', availability: 'Availability', availabilityNote: 'Stock note',
  tiles: 'Tiles', story: 'Story', title: 'Title', durationLabel: 'Duration', username: 'Username',
  role: 'Role', disabled: 'Access', password: 'Password',
}

function shown(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') {
    if (field === 'price') return 'On request'
    if (field === 'availability') return 'Not set'
    return '—'
  }
  if (Array.isArray(v)) return v.length ? v.join(', ') : '—'
  switch (field) {
    case 'price': return typeof v === 'number' ? `₹${v.toLocaleString('en-IN')}` : String(v)
    case 'status': return v === 'published' ? 'Shown' : v === 'draft' ? 'Hidden' : String(v)
    case 'availability': return AVAILABILITY_LABEL[v as keyof typeof AVAILABILITY_LABEL] ?? String(v)
    case 'role': return v === 'admin' ? 'Admin' : 'User'
    case 'disabled': return v ? 'Disabled' : 'Active'
    case 'priceUnit': return v === 'sqft' ? 'sq ft' : v === 'sqm' ? 'sq m' : String(v)
    case 'collectionId': return repository.getCollection(String(v))?.name ?? String(v)
  }
  const text = String(v)
  return text.length > 140 ? `${text.slice(0, 137)}…` : text
}

/* ------------------------------------------------------------- time */

function byDay(list: ActivityEntry[]): [string, ActivityEntry[]][] {
  const out = new Map<string, ActivityEntry[]>()
  for (const e of list) {
    const key = dayName(e.at)
    if (!out.has(key)) out.set(key, [])
    out.get(key)!.push(e)
  }
  return [...out]
}

function dayName(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((start(today) - start(d)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, {
    weekday: 'long', day: 'numeric', month: 'long',
    ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  })
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

function relative(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  return `${Math.floor(hrs / 24)}d`
}
