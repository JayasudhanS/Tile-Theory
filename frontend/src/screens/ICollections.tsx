import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { repository, getCatalogueVersion } from '../data/repository'
import { ModuleHeader } from '../components/ModuleHeader'
import { CardDeck } from '../components/tt/CardDeck'
import { assetUrl } from '../components/TileImage'

import logo1 from '../assets/scene/logo-1.webp'
import logo2 from '../assets/scene/logo-2.webp'
import logo3 from '../assets/scene/logo-3.webp'
import logo4 from '../assets/scene/logo-4.webp'
import logo5 from '../assets/scene/logo-5.webp'
import logo6 from '../assets/scene/logo-6.webp'

import './ICollections.css'

const TONES = ['sage', 'walnut', 'clay', 'gold'] as const
const LOGOS = [logo1, logo2, logo3, logo4, logo5, logo6]

export function ICollections() {
  const navigate = useNavigate()
  const version = getCatalogueVersion()
  const all = useMemo(() => repository.allCollections(), [version])
  const allIds = useMemo(() => all.map((c) => c.id), [all])

  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()

  const firstMatch = q
    ? all.findIndex((c) => c.name.toLowerCase().includes(q))
    : -1

  const cards = useMemo(() =>
    all.map((c, i) => {
      const products = repository.productsInCollection(c.id)
      const hero = products.find((p) => p.applicationKey)
      const artKey = hero?.applicationKey ?? products[0]?.imageKey
      const matched = q ? c.name.toLowerCase().includes(q) : false
      return {
        key: c.id,
        tone: TONES[i % TONES.length],
        art: artKey ? assetUrl(artKey, 'full') : '',
        logo: LOGOS[i % LOGOS.length],
        title: c.name,
        line: c.story || `${products.length} products`,
        action: `${products.length} product${products.length === 1 ? '' : 's'}`,
        highlight: matched,
        onOpen: () => navigate(`/collection/${c.id}`),
      }
    }), [all, allIds, version, navigate, q])

  return (
    <div className="cols cols--deck">
      <ModuleHeader
        title="TT Collections"
        kicker="Curated surfaces for inspired spaces"
        onBack={() => navigate('/')}
        backLabel="Home"
        plain
      />

      <div className="cols__search">
        <SearchIcon />
        <input
          type="text"
          className="cols__input"
          placeholder="Search collections…"
          aria-label="Search collections"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button className="cols__clear" onClick={() => setSearch('')} aria-label="Clear">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        )}
      </div>

      {all.length === 0 ? (
        <div className="cols__zero">
          <strong>No collections yet</strong>
          <span>Collections are created in the admin portal.</span>
        </div>
      ) : (
        <CardDeck
          label="Collections"
          start={Math.min(1, all.length - 1)}
          cards={cards}
          goTo={firstMatch >= 0 ? firstMatch : undefined}
        />
      )}
    </div>
  )
}

function SearchIcon() {
  return (
    <svg className="cols__searchico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" />
    </svg>
  )
}
