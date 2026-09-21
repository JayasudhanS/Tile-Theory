import { useEffect, useState } from 'react'
import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Home } from './screens/Home'
import { IPanel } from './screens/IPanel'
import { ICollections } from './screens/ICollections'
import { CollectionDetail } from './screens/CollectionDetail'
import { IShelf } from './screens/IShelf'
import {
  TTMoodboardsHome, MoodboardsList, MoodboardStudio, FreeStyleStudio, IvaStudio,
} from './screens/TTMoodboards'
import { RenderedMockups } from './screens/RenderedMockups'
import { TTMockup } from './screens/TTMockup'
import { IMeta } from './screens/IMeta'
import { Panorama } from './screens/Panorama'
import { MODULES } from './data/modules'
import { ResetPassword } from './screens/ResetPassword'
import { AdminPortal } from './screens/admin/AdminPortal'
import { AccountScreen } from './screens/AccountScreen'
import { TopNav } from './components/TopNav'
import { SpiderGrid } from './screens/SpiderGrid'
import { LayingPlanner } from './screens/LayingPlanner'
import { ProductInfoPanel } from './components/ProductInfoPanel'
import { ShareFlow } from './components/ShareFlow'
import { Toasts } from './components/Toasts'
import { PresentExit } from './components/PresentExit'
import { Preload } from './components/Preload'
import { useUiStore } from './store/useUiStore'
import { useAuthStore } from './store/useAuthStore'
import { AccountSheet } from './components/AccountSheet'
import { ReasonPrompt } from './components/ReasonPrompt'
import { ErrorBoundary } from './components/ErrorBoundary'
import { refreshCatalogue, onCatalogueChange } from './data/repository'

/*
  App shell.

  The Product Information Panel, the Share flow and the toasts are mounted ONCE
  here, at root, outside the <Routes>. Any module can raise them as an overlay
  without a route change — closing returns the owner exactly where they were
  (spec §5, §9).

  HashRouter keeps the PWA working when served from a static host or opened from
  the iPad home screen without server-side routing.
*/

export function App() {
  const presentMode = useUiStore((s) => s.presentMode)
  const [, forceRender] = useState(0)

  /*
    What boot is doing, named — or null once it is done.

    The two calls stay PARALLEL. Sequencing them to make a tidier progress
    story would make the slower path slower, which is the wrong trade on the
    one screen somebody is waiting at. The label names whichever is still
    outstanding; Preload decides whether the wait is even long enough to
    mention.
  */
  const [bootStep, setBootStep] = useState<string | null>('Preparing the showroom')

  useEffect(() => {
    // Boot instantly from the bundled snapshot, then quietly pick up any changes
    // from the backend. A failed refresh is a non-event — the snapshot stands.
    const unsubscribe = onCatalogueChange(() => forceRender((n) => n + 1))

    let left = 2
    const finish = () => { if (--left === 0) setBootStep(null) }

    refreshCatalogue()
      .then(() => setBootStep((s) => (s ? 'Restoring your session' : s)))
      .finally(finish)
    // Validate any saved session, then start syncing the owner's work.
    useAuthStore.getState().restore()
      .then(() => setBootStep((s) => (s ? 'Fetching the catalogue' : s)))
      .finally(finish)

    return () => { unsubscribe() }
  }, [])

  /*
    Opted into both v7 behaviours now rather than on the upgrade.

    `v7_startTransition` wraps router state updates in React.startTransition,
    and `v7_relativeSplatPath` fixes relative resolution inside splat routes —
    which this app has several of (`/admin/*`, `/mockup/*`). Taking them early
    means the migration is already done and the console is quiet.
  */
  return (
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      {/* Above everything, and only if the wait is long enough to notice. */}
      <Preload step={bootStep} />
      {/*
        Token pages render OUTSIDE the showroom shell.

        Someone arriving on a reset or invitation link has no session and no
        place in the app to return to — showing them the module sidebar would
        offer doors that do nothing and imply they are already inside.
      */}
      <Routes>
        <Route path="/reset" element={<ResetPassword />} />
        <Route path="/setup" element={<ResetPassword />} />
        <Route path="*" element={<Shell presentMode={presentMode} />} />
      </Routes>
    </HashRouter>
  )
}

/*
  Which studio you are standing in, as a colour.

  Every module owns a hue in the registry. Setting it here as a custom property
  on the app shell means one declaration reaches the module header, its active
  rail item and anything else that wants it — instead of every screen importing
  the registry and re-deriving the same answer, which is how a colour ends up
  right in one place and wrong in another.
*/
function studioAccent(pathname: string): string | undefined {
  /* Longest route first, so /deco/materials is not claimed by /deco. */
  const match = [...MODULES]
    .sort((a, b) => b.route.length - a.route.length)
    .find((m) => pathname === m.route || pathname.startsWith(m.route + '/'))
  return match?.accent
}

function Shell({ presentMode }: { presentMode: boolean }) {
  const { pathname } = useLocation()
  const accent = studioAccent(pathname)

  return (
    <>
      <div
        className={`app ${presentMode ? 'app--present' : ''}`}
        style={accent ? { ['--studio' as string]: accent } : undefined}
      >
        {/*
          The showroom navigation is hidden inside the admin portal.

          The portal has its own navigation and its own way back, so a second
          one above it was redundant — and worse than redundant: it offers a
          route out of the portal that looks like part of the portal.
        */}
        {/*
          THE GLOBAL BAR BELONGS TO HOME, AND NOWHERE ELSE.

          Every module renders a ModuleHeader carrying its own title, its own
          search and its own way back. A second, app-wide bar above that was two
          headers stacked — 140px of chrome on an iPad, and two different things
          for the salesperson to read before reaching the material.

          It used to be an exclusion list that grew a route at a time, which is
          how iShelf ended up with a bar that iPanel did not have. Stated as an
          inclusion instead, the modules cannot drift apart.
        */}
        <Routes>
          <Route path="/" element={<TopNav />} />
          <Route path="*" element={null} />
        </Routes>
        <div className="app__main">
        {/* One broken screen shows a recoverable card instead of blanking the
            whole app; walking to another route clears it. */}
        <ErrorBoundary resetKey={pathname}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/panel" element={<IPanel />} />
          {/* The cascading attribute explorer (REFERENCE.md §9). */}
          <Route path="/spidergrid" element={<SpiderGrid />} />
          {/* The laying and grout visualiser (REFERENCE.md §9). */}
          <Route path="/laying" element={<LayingPlanner />} />
          <Route path="/collections" element={<ICollections />} />
          <Route path="/collection/:id" element={<CollectionDetail />} />
          <Route path="/shelf" element={<IShelf />} />
          {/* Favourites were removed at the owner's request; old links land on Home. */}
          <Route path="/favourites" element={<Navigate to="/" replace />} />
          <Route path="/mockup" element={<TTMockup />} />
          {/* TT Moodboards (was Decode Corner). /new and /:id are one route, so a
              first save moves the address without losing the board. */}
          <Route path="/deco" element={<TTMoodboardsHome />} />
          <Route path="/deco/moodboards" element={<MoodboardsList />} />
          <Route path="/deco/moodboards/:id" element={<MoodboardStudio />} />
          <Route path="/deco/freestyle" element={<FreeStyleStudio />} />
          <Route path="/deco/iva" element={<IvaStudio />} />
          <Route path="/deco/rendered" element={<RenderedMockups />} />
          {/* Old addresses, for bookmarks. */}
          <Route path="/deco/moodboard" element={<Navigate to="/deco/moodboards" replace />} />
          <Route path="/deco/materials" element={<Navigate to="/deco" replace />} />
          <Route path="/meta" element={<IMeta />} />
          {/* 360° photography, kept as its own feature rather than as iMeta:
              one is a BUILT showroom, the other a PHOTOGRAPHED room. */}
          <Route path="/panorama" element={<Panorama />} />
          {/*
            PHOTOGRAPHY HAS ONE HOME, and it is the portal.

            This route put an admin screen in the showroom's route table with no
            portal around it and nothing anywhere linking to it — an orphan door
            a client could reach by URL, wearing none of the admin chrome. Kept
            as a redirect so an old bookmark still lands somewhere sensible.
          */}
          <Route path="/assets" element={<Navigate to="/admin/products" replace />} />
          <Route path="/account" element={<AccountScreen />} />
          {/* The portal owns every /admin path, including the index. A separate
              exact "/admin" route above this one would shadow it. */}
          <Route path="/admin/*" element={<AdminPortal />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </ErrorBoundary>
        </div>

        <ProductInfoPanel />
        <ShareFlow />
        <AccountSheet />
        <Toasts />
        {/* Asks why before any change or removal; above every overlay. */}
        <ReasonPrompt />
        {/* Mounted at shell level so the exit exists on EVERY screen, including
            Home — which renders no ModuleHeader and therefore used to offer no
            way out of Present Mode at all. */}
        <PresentExit />
      </div>
    </>
  )
}
