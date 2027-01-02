import {
  AudioIcon,
  SwitchFormatIcon,
  VideoIcon,
} from '@renderer/components/icons'
import { Checkbox } from '@renderer/components/ui/checkbox'
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaViewport,
  ScrollBar,
} from '@renderer/components/ui/scroll-area'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@renderer/components/ui/tabs'
import { useByteFormat } from '@renderer/hooks/use-byte-format'
import { useTransportMirror } from '@renderer/hooks/use-transport-mirror'
import { cn } from '@renderer/lib/utils'
import { Events } from '@shared/protocol/events'
import { Queries } from '@shared/protocol/queries'
import type { MediaFormat } from '@shared/schemas/media-format'
import type { AppSettings } from '@shared/types/settings'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormatPanel, type useFormatSize } from './format-panel'
import { type FormatView, formatRows, nextFormatView } from './format-views'
import { useMediaPage } from './store'

function quality(row: MediaFormat) {
  if (row.ext === 'mp3' && row.requiresFfmpeg) return 'FFmpeg → MP3'
  if (row.kind === 'audio')
    return row.bitrate ? `${Math.round(row.bitrate)} kbps` : '—'
  return row.height ? `${row.height}p` : '—'
}

function describeCodec(codec?: string) {
  if (!codec) return ''
  const base = codec.split('.')[0].toLowerCase()
  switch (base) {
    case 'avc1':
    case 'h264':
      return 'H.264'
    case 'hvc1':
    case 'hev1':
      return 'HEVC'
    case 'vp09':
    case 'vp9':
      return 'VP9'
    case 'av01':
      return 'AV1'
    case 'mp4a':
      return 'AAC'
    default:
      return base.toUpperCase()
  }
}

function toggle(row: MediaFormat) {
  useMediaPage.setState((state) => {
    if (state.submitting) return state
    const selected = state.selected.includes(row.key)
      ? state.selected.filter((k) => k !== row.key)
      : [...state.selected, row.key]
    return { selected, error: undefined, reselect: false }
  })
}

function FormatRows({
  kind,
  rows,
  formatSwitch,
}: {
  formatSwitch?: ReactNode
  kind: MediaFormat['kind']
  rows: MediaFormat[]
}) {
  const { t } = useTranslation()
  const { formatBytes } = useByteFormat()
  const selected = useMediaPage((s) => s.selected)
  const busy = useMediaPage((s) => s.submitting)
  const video = kind === 'video'
  const showSize = rows.some((row) => row.size)
  const grid = cn(
    'grid items-center gap-x-2 ps-2 pe-4 @lg:ps-3 @lg:pe-5',
    showSize
      ? 'grid-cols-[1.25rem_minmax(2.75rem,1fr)_minmax(4rem,1fr)_minmax(6rem,1.25fr)] @lg:grid-cols-[1.25rem_minmax(4rem,1fr)_minmax(5rem,1fr)_minmax(5rem,1.5fr)_minmax(4rem,1fr)_minmax(5rem,1fr)]'
      : 'grid-cols-[1.25rem_minmax(2.75rem,1fr)_minmax(4rem,1fr)] @lg:grid-cols-[1.25rem_minmax(4rem,1fr)_minmax(5rem,1fr)_minmax(5rem,1.5fr)_minmax(4rem,1fr)]'
  )
  return (
    <ScrollArea className="flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border">
      <ScrollAreaViewport className="h-auto min-h-0 flex-auto overscroll-contain [scroll-padding-top:2.5rem]">
        <ScrollAreaContent style={{ minWidth: '100%' }}>
          <div
            className={cn(
              grid,
              'sticky top-0 z-10 border-b bg-background py-2 text-[11px] font-medium uppercase text-muted-foreground [&>span]:truncate'
            )}
          >
            <span />
            <span>
              {t(video ? 'mediaPicker.quality' : 'mediaDownloads.bitrate')}
            </span>
            <span className="flex items-center gap-1">
              <span className="truncate">{t('mediaDownloads.format')}</span>
              {formatSwitch}
            </span>
            <span className="hidden @lg:block">
              {t('mediaDownloads.codec')}
            </span>
            <span className="hidden @lg:block">
              {t(video ? 'mediaDownloads.fps' : 'settings.appearance.language')}
            </span>
            {showSize && (
              <span className="text-end">{t('mediaDownloads.size')}</span>
            )}
          </div>
          {rows.map((row, index) => {
            const checked = selected.includes(row.key)
            const entry =
              row.entry &&
              [`#${row.entry.index}`, row.entry.title]
                .filter(Boolean)
                .join(' · ')
            const firstInEntry =
              row.entry && row.entry.index !== rows[index - 1]?.entry?.index
            const codec = [
              describeCodec(row.videoCodec),
              describeCodec(row.audioCodec),
            ]
              .filter(Boolean)
              .join(' + ')
            const description = video
              ? [
                  row.sourceExt &&
                    row.sourceExt !== row.ext &&
                    `${row.sourceExt === 'webm' ? 'WebM' : 'MP4'} → ${row.ext.toUpperCase()}`,
                  row.hdr && 'HDR',
                  row.videoOnly && t('mediaDownloads.videoOnly'),
                  row.language,
                  row.bitrate
                    ? `${Math.round(row.bitrate)} kbps`
                    : `${t('mediaDownloads.bitrate')} —`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : ''
            const detail = video
              ? row.fps
                ? `${Number(row.fps.toFixed(2))} fps`
                : ''
              : row.language
            const size = row.size
              ? (row.approximate ? '≈ ' : '') + formatBytes(row.size)
              : '—'
            const exact = [row.videoCodec, row.audioCodec]
              .filter(Boolean)
              .join(' + ')
            return (
              <label
                htmlFor={row.key}
                key={row.key}
                className={cn(
                  grid,
                  'min-h-10 cursor-pointer border-b py-2 text-xs tabular-nums last:border-b-0 hover:bg-muted/50 has-focus-visible:bg-accent',
                  checked && 'bg-accent/50',
                  busy && 'cursor-default'
                )}
              >
                {firstInEntry && (
                  <span
                    className="col-span-full truncate pb-0.5 font-medium"
                    title={entry}
                  >
                    <bdi>{entry}</bdi>
                  </span>
                )}
                <Checkbox
                  id={row.key}
                  disabled={busy}
                  checked={checked}
                  onCheckedChange={() => toggle(row)}
                  aria-label={[
                    entry,
                    quality(row),
                    row.ext,
                    exact,
                    detail,
                    description,
                    showSize && size,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
                <span className="truncate font-medium">{quality(row)}</span>
                <span className="truncate">{row.ext.toUpperCase()}</span>
                <span
                  className="hidden min-w-0 @lg:block"
                  title={[exact, description].filter(Boolean).join(' · ')}
                >
                  <span className="block truncate">{codec || '—'}</span>
                  {description && (
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {description}
                    </span>
                  )}
                </span>
                <span className="hidden truncate @lg:block">
                  {detail || '—'}
                </span>
                {showSize && (
                  <span
                    title={
                      row.approximate
                        ? t('mediaDownloads.estimated')
                        : undefined
                    }
                    className="truncate text-end"
                  >
                    {size}
                  </span>
                )}
                <span className="col-start-2 col-end-full text-muted-foreground @lg:hidden">
                  {[codec, detail, description].filter(Boolean).join(' · ')}
                </span>
              </label>
            )
          })}
        </ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollBar />
    </ScrollArea>
  )
}

export function FormatList({
  formats,
  notice,
  layout,
  actions,
}: {
  layout: ReturnType<typeof useFormatSize>
  actions: (handle: ReactNode) => ReactNode
  formats: MediaFormat[]
  notice?: ReactNode
}) {
  const { t } = useTranslation()
  const kind = useMediaPage((s) => s.kind)
  const selected = useMediaPage((s) => s.selected)
  const views = useMediaPage((s) => s.views)
  const busy = useMediaPage((s) => s.submitting)
  const [allowAll, setAllowAll] = useState(false)
  const [expanded, setExpanded] = useState({ video: false, audio: false })
  useTransportMirror({
    events: [Events.SettingsChanged],
    refreshOnSettingsSave: true,
    load: async (stale, read) => {
      let settings: AppSettings
      try {
        settings = (await read(Queries.GetSettings)) as AppSettings
      } catch (error) {
        if (!stale()) {
          setAllowAll(false)
          setExpanded({ video: false, audio: false })
        }
        throw error
      }
      if (stale()) return
      const enabled = settings?.media?.showAllFormats === true
      setAllowAll(enabled)
      if (!enabled) setExpanded({ video: false, audio: false })
    },
  })
  const sections = (
    [
      { id: 'video', label: t('mediaDownloads.video'), icon: VideoIcon },
      { id: 'audio', label: t('mediaDownloads.audio'), icon: AudioIcon },
    ] as const
  )
    .map((item) => {
      const rows = formats.filter((row) => row.kind === item.id)
      const sources = new Set(rows.map((row) => row.sourceExt ?? row.ext))
      const requested = views[item.id]
      const view: FormatView =
        allowAll && expanded[item.id]
          ? 'all'
          : sources.has(requested)
            ? requested
            : 'recommended'
      return { ...item, sources, view, rows: formatRows(rows, view, selected) }
    })
    .filter((item) => item.rows.length)
  const current = sections.find((section) => section.id === kind) ?? sections[0]
  if (!current) return null
  const { id: activeTab, sources, view, rows: shown } = current
  const primary = activeTab === 'audio' ? 'm4a' : 'mp4'
  const first = shown.find((row) =>
    [primary, 'webm', 'mp3'].includes(row.sourceExt ?? row.ext)
  )
  const active =
    view === 'recommended' ? (first?.sourceExt ?? first?.ext) : view
  const next = nextFormatView(activeTab, sources, active, allowAll)
  const label = t('mediaDownloads.nextFormat', {
    value:
      next === 'all'
        ? t('mediaDownloads.allFormats')
        : next === 'recommended'
          ? t('mediaPicker.quality')
          : next === 'webm'
            ? 'WebM'
            : next?.toUpperCase(),
  })
  const formatSwitch = next ? (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={busy}
      className="inline-flex shrink-0 items-center gap-1 rounded bg-foreground/10 p-0.5 normal-case hover:bg-foreground/15 hover:text-foreground focus-visible:ring-1 active:bg-foreground/20 dark:active:bg-foreground/8"
      onClick={() => {
        setExpanded({ ...expanded, [activeTab]: next === 'all' })
        if (next === 'all') return
        const keep = new Set(
          formats
            .filter(
              (row) =>
                row.kind !== activeTab ||
                (next === 'recommended'
                  ? row.ext !== 'mp3'
                  : (row.sourceExt ?? row.ext) === next)
            )
            .map((row) => row.key)
        )
        useMediaPage.setState({
          views: { ...views, [activeTab]: next },
          selected: selected.filter((key) => keep.has(key)),
        })
      }}
    >
      <SwitchFormatIcon aria-hidden className="size-4" />
      {view === 'all' && <span>({t('mediaDownloads.allFormatsShort')})</span>}
    </button>
  ) : null
  return (
    <Tabs
      value={activeTab}
      onValueChange={(v) => {
        if (v === 'video' || v === 'audio') useMediaPage.setState({ kind: v })
      }}
      className="@container min-h-0 flex-1 gap-3"
    >
      <div className="flex shrink-0 items-center gap-2">
        <div className="min-w-0">
          <TabsList
            aria-label={t('mediaDownloads.results')}
            className="min-w-0 max-w-full bg-tab-background"
          >
            {sections.map(({ id, label, icon: Icon, rows }) => {
              const count = rows.filter((row) =>
                selected.includes(row.key)
              ).length
              return (
                <TabsTrigger
                  key={id}
                  value={id}
                  className="min-w-0 flex-initial gap-1 @md:gap-1.5"
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      'hidden @sm:inline',
                      id === 'video' ? 'text-blue-500' : 'text-violet-500'
                    )}
                  />
                  <span className="truncate">{label}</span>
                  <bdi
                    dir="ltr"
                    className="shrink-0 text-xs text-muted-foreground tabular-nums"
                  >
                    {count ? `${count}/` : ''}
                    {rows.length}
                  </bdi>
                </TabsTrigger>
              )
            })}
          </TabsList>
        </div>
        <div className="ms-auto">{notice}</div>
      </div>
      <FormatPanel actions={actions} layout={layout}>
        {sections.map(({ id, rows }) => (
          <TabsContent
            key={id}
            value={id}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            <FormatRows
              kind={id}
              rows={rows}
              formatSwitch={id === activeTab ? formatSwitch : null}
            />
          </TabsContent>
        ))}
      </FormatPanel>
    </Tabs>
  )
}
