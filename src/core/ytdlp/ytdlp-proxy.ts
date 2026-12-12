import { decideAria2ProxyRoute } from '@core/proxy/aria2-proxy-routing'
import { proxyToDownloadRequestOptions } from '@core/proxy/serializers'
import type { ProxySettings } from '@shared/types/settings'

/** True when Motrix's download proxy is on and usable. */
export function ytdlpProxySet(settings: ProxySettings): boolean {
  return proxyToDownloadRequestOptions(settings) !== null
}

/** Proxy URL yt-dlp should use for this link, or '' for none (off or bypassed). */
export function ytdlpProxyFor(settings: ProxySettings, link: string): string {
  const options = proxyToDownloadRequestOptions(settings)
  if (!options) return ''
  return decideAria2ProxyRoute(link, options.noProxy) === 'direct'
    ? ''
    : options.proxy
}
