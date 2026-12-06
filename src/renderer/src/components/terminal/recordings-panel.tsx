import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Play, Trash2 } from 'lucide-react'
import type { RecordingInfo } from '@shared/recording'
import { Button } from '@renderer/components/ui/button'
import { RecordingPlayer } from './recording-player'

function duration(seconds: number | undefined): string {
  if (seconds === undefined) return '–'
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function size(bytes: number): string {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** The recordings of the open project, per server, with player, export and delete. */
export function RecordingsPanel() {
  const { t, i18n } = useTranslation()
  const [items, setItems] = useState<RecordingInfo[]>([])
  const [host, setHost] = useState('')
  const [playing, setPlaying] = useState<number>()

  // Counts up after a delete, so the list is read again.
  const [version, setVersion] = useState(0)
  const [hosts, setHosts] = useState<string[]>([])

  useEffect(() => {
    let current = true
    void window.playwerk.recordings.list(host ? { host } : {}).then((reply) => {
      if (current && reply.ok) setItems(reply.value)
    })
    void window.playwerk.recordings.list({}).then((reply) => {
      if (current && reply.ok) setHosts([...new Set(reply.value.map((r) => r.host))].sort())
    })
    return () => {
      current = false
    }
  }, [host, version])

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3"
      data-testid="recordings-panel"
    >
      <p className="text-xs text-muted-foreground">{t('terminal.rec.hint')}</p>
      <div className="flex items-center gap-2">
        <select
          value={host}
          onChange={(event) => {
            setHost(event.target.value)
            setPlaying(undefined)
          }}
          aria-label={t('terminal.rec.filter')}
          className="h-8 rounded-md border bg-background px-2 text-sm"
        >
          <option value="">{t('terminal.rec.allHosts')}</option>
          {hosts.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="recordings-empty">
          {t('terminal.rec.empty')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center gap-3 px-3 py-2 text-sm"
              data-testid={`recording-${item.host}`}
            >
              <span className="font-medium">{item.host}</span>
              <span className="text-muted-foreground">
                {new Date(item.started).toLocaleString(i18n.language)}
              </span>
              <span className="text-muted-foreground">{duration(item.duration)}</span>
              <span className="text-muted-foreground">{size(item.bytes)}</span>
              <span className="mr-auto" />
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPlaying(item.id)}
                data-testid={`recording-open-${item.host}`}
              >
                <Play aria-hidden />
                {t('terminal.rec.play')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void window.playwerk.recordings.export({ id: item.id })}
              >
                <Download aria-hidden />
                {t('terminal.rec.export')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (playing === item.id) setPlaying(undefined)
                  void window.playwerk.recordings
                    .remove({ id: item.id })
                    .then(() => setVersion((n) => n + 1))
                }}
                data-testid={`recording-delete-${item.host}`}
              >
                <Trash2 aria-hidden />
                {t('terminal.rec.delete')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {playing !== undefined && <RecordingPlayer key={playing} id={playing} />}
    </div>
  )
}
