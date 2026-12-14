import { TERMINAL_DARK } from '@renderer/styles/terminal-theme'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { parseCast, type Cast } from '@shared/recording'
import { Button } from '@renderer/components/ui/button'
import { installStyleShim } from '@renderer/editor/style-shim'

/** Longest wait between two events: a long pause in the session is not waited for. */
const IDLE_LIMIT = 2

const SPEEDS = [1, 2, 4]

/**
 * Plays an asciicast v2 recording in an xterm. The file stays the standard format, so the
 * `asciinema` command can play it too.
 */
export function RecordingPlayer({ id }: { id: number }) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | undefined>(undefined)
  const castRef = useRef<Cast | undefined>(undefined)
  const next = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [state, setState] = useState<'loading' | 'ready' | 'gone' | 'bad' | 'large'>('loading')
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [progress, setProgress] = useState(0)
  const speedRef = useRef(speed)
  useEffect(() => {
    speedRef.current = speed
  }, [speed])

  const stop = () => {
    clearTimeout(timer.current)
    timer.current = undefined
    setPlaying(false)
  }

  const step = () => {
    const cast = castRef.current
    const terminal = terminalRef.current
    if (!cast || !terminal) return
    const event = cast.events[next.current]
    if (!event) {
      setProgress(1)
      return stop()
    }
    if (event.kind === 'r') {
      const [cols, rows] = event.data.split('x').map(Number)
      if (cols && rows) terminal.resize(cols, rows)
    } else terminal.write(event.data)
    next.current++
    setProgress(next.current / cast.events.length)
    const following = cast.events[next.current]
    if (!following) {
      setProgress(1)
      return stop()
    }
    const wait = Math.min(following.at - event.at, IDLE_LIMIT) * 1000
    timer.current = setTimeout(step, wait / speedRef.current)
  }

  const play = () => {
    if (next.current >= (castRef.current?.events.length ?? 0)) restart(false)
    setPlaying(true)
    step()
  }

  const restart = (andPlay: boolean) => {
    stop()
    next.current = 0
    setProgress(0)
    terminalRef.current?.reset()
    const cast = castRef.current
    if (cast) terminalRef.current?.resize(cast.width, cast.height)
    if (andPlay) play()
  }

  useEffect(() => {
    let cancelled = false
    void window.playwerk.recordings.read({ id }).then((reply) => {
      if (cancelled) return
      if (!reply.ok || reply.value.status === 'gone') return setState('gone')
      if (reply.value.status === 'too-large') return setState('large')
      const cast = parseCast(reply.value.text)
      if (!cast || !host.current) return setState('bad')
      if (!import.meta.env.DEV) installStyleShim()
      castRef.current = cast
      const terminal = new Terminal({
        cols: cast.width,
        rows: cast.height,
        disableStdin: true,
        fontFamily: '"JetBrains Mono", ui-monospace, Menlo, monospace',
        fontSize: 13,
        theme: TERMINAL_DARK,
      })
      terminal.open(host.current)
      terminalRef.current = terminal
      setState('ready')
    })
    return () => {
      cancelled = true
      clearTimeout(timer.current)
      terminalRef.current?.dispose()
      terminalRef.current = undefined
      castRef.current = undefined
      next.current = 0
    }
  }, [id])

  return (
    <div className="flex flex-col gap-2" data-testid="recording-player">
      {state === 'gone' && (
        <p className="text-sm text-muted-foreground">{t('terminal.rec.gone')}</p>
      )}
      {state === 'bad' && <p className="text-sm text-destructive">{t('terminal.rec.bad')}</p>}
      {state === 'large' && <p className="text-sm text-destructive">{t('terminal.rec.large')}</p>}
      <div className="overflow-auto rounded-md border bg-[#0f1115] p-2">
        <div ref={host} data-testid="recording-screen" />
      </div>
      {state === 'ready' && (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => (playing ? stop() : play())}
            data-testid="recording-play"
          >
            {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            {playing ? t('terminal.rec.pause') : t('terminal.rec.play')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => restart(false)}>
            <RotateCcw aria-hidden />
            {t('terminal.rec.restart')}
          </Button>
          <select
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
            aria-label={t('terminal.rec.speed')}
            className="h-8 rounded-md border bg-background px-2 text-sm"
          >
            {SPEEDS.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
          <progress
            value={progress}
            max={1}
            className="h-2 flex-1"
            aria-label={t('terminal.rec.progress')}
          />
        </div>
      )}
    </div>
  )
}
