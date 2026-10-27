import { useEffect, useRef, useState } from 'react'
import type { Video } from '../data/types'
import { API_BASE } from '../data/repository'
import './VideoPlayer.css'

/*
  In-app video player (spec §12, diagram §8): play/pause, timeline, fullscreen.
  Like the PDF viewer, it exists so the owner never bounces out of Tile Theory.

  Video files are dropped into backend/assets/videos/. Until real footage is
  supplied the player reports the asset as pending rather than showing a broken
  control in front of a client (spec §29).
*/

export function VideoPlayer({ video, onClose, onShare, related }: {
  video: Video
  onClose: () => void
  onShare?: () => void
  related?: React.ReactNode
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [missing, setMissing] = useState(false)

  const src = `${API_BASE}/api/videos/${video.id}/file`

  useEffect(() => {
    setMissing(false); setPlaying(false); setTime(0); setDuration(0)
  }, [video.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === ' ') { e.preventDefault(); toggle() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const toggle = () => {
    const el = ref.current
    if (!el || missing) return
    if (el.paused) { el.play(); setPlaying(true) } else { el.pause(); setPlaying(false) }
  }

  const scrub = (v: number) => {
    const el = ref.current
    if (!el || !duration) return
    el.currentTime = v
    setTime(v)
  }

  const fullscreen = () => {
    const el = ref.current
    if (!el) return
    if (document.fullscreenElement) document.exitFullscreen()
    else el.requestFullscreen?.()
  }

  return (
    <div className="vidp">
      <header className="vidp__bar">
        <button className="vidp__btn" onClick={onClose}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          Shelf
        </button>
        <h2 className="vidp__title">{video.title}</h2>
        <div className="vidp__spacer" />
        {onShare && <button className="vidp__btn vidp__btn--light" onClick={onShare}>Share</button>}
      </header>

      <div className="vidp__stage">
        {missing ? (
          <div className="vidp__pending">
            <div className="vidp__pendingtag">Asset pending</div>
            <p className="vidp__pendingbig">{video.title}</p>
            <p className="vidp__pendingsub">
              This video is catalogued and linked to its products, but the footage has not been
              supplied yet. Drop <code>{video.file}</code> into <code>backend/assets/videos/</code>
              and it plays here — no code changes needed.
            </p>
          </div>
        ) : (
          <video
            ref={ref}
            className="vidp__video"
            src={src}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onEnded={() => setPlaying(false)}
            onError={() => setMissing(true)}
            onClick={toggle}
            playsInline
          />
        )}
      </div>

      {!missing && (
        <div className="vidp__controls">
          <button className="vidp__play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
            {playing
              ? <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              : <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l11 7-11 7z" /></svg>}
          </button>
          <span className="vidp__time">{fmt(time)}</span>
          <input name="video-timeline"
            className="vidp__scrub"
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={time}
            onChange={(e) => scrub(parseFloat(e.target.value))}
            aria-label="Timeline"
          />
          <span className="vidp__time">{duration ? fmt(duration) : video.durationLabel}</span>
          <button className="vidp__btn" onClick={fullscreen}>Fullscreen</button>
        </div>
      )}

      {related && <div className="vidp__related">{related}</div>}
    </div>
  )
}

function fmt(s: number) {
  if (!Number.isFinite(s)) return '0:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${String(sec).padStart(2, '0')}`
}
