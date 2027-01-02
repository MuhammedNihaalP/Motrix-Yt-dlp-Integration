// Display only. URL eligibility is defined separately in shared/lib/media-url.
const siteNames = new Map([
  ['youtube.com', 'YouTube'],
  ['youtube-nocookie.com', 'YouTube'],
  ['youtu.be', 'YouTube'],
  ['vimeo.com', 'Vimeo'],
  ['dailymotion.com', 'Dailymotion'],
  ['dai.ly', 'Dailymotion'],
  ['facebook.com', 'Facebook'],
  ['fb.watch', 'Facebook'],
  ['instagram.com', 'Instagram'],
  ['tiktok.com', 'TikTok'],
  ['twitter.com', 'X'],
  ['x.com', 'X'],
  ['t.co', 'X'],
  ['reddit.com', 'Reddit'],
  ['redd.it', 'Reddit'],
  ['twitch.tv', 'Twitch'],
  ['soundcloud.com', 'SoundCloud'],
  ['bilibili.com', 'Bilibili'],
  ['b23.tv', 'Bilibili'],
  ['nicovideo.jp', 'Niconico'],
  ['vk.com', 'VK'],
  ['vkvideo.ru', 'VK Video'],
  ['ok.ru', 'Odnoklassniki'],
  ['rutube.ru', 'RUTUBE'],
  ['pinterest.com', 'Pinterest'],
  ['pin.it', 'Pinterest'],
  ['streamable.com', 'Streamable'],
  ['bandcamp.com', 'Bandcamp'],
  ['mixcloud.com', 'Mixcloud'],
  ['ted.com', 'TED'],
  ['archive.org', 'Internet Archive'],
  ['imgur.com', 'Imgur'],
  ['9gag.com', '9GAG'],
  ['likee.video', 'Likee'],
  ['snapchat.com', 'Snapchat'],
  ['linkedin.com', 'LinkedIn'],
  ['loom.com', 'Loom'],
  ['wistia.com', 'Wistia'],
  ['viddler.com', 'Viddler'],
  ['rumble.com', 'Rumble'],
  ['odysee.com', 'Odysee'],
  ['bitchute.com', 'BitChute'],
  ['peertube.fr', 'PeerTube'],
  ['media.ccc.de', 'CCC'],
  ['hotstar.com', 'JioHotstar'],
  ['jiosaavn.com', 'JioSaavn'],
  ['sonyliv.com', 'SonyLIV'],
  ['mxplayer.in', 'Amazon MX Player'],
  ['douyin.com', 'Douyin'],
  ['weibo.com', 'Weibo'],
  ['weibo.cn', 'Weibo'],
  ['xiaohongshu.com', 'Xiaohongshu'],
  ['youku.com', 'Youku'],
  ['music.163.com', 'NetEase Cloud Music'],
  ['bsky.app', 'Bluesky'],
  ['tumblr.com', 'Tumblr'],
  ['kick.com', 'Kick'],
  ['vidio.com', 'Vidio'],
])

export function mediaSiteName(url: string): string {
  const { hostname } = new URL(url)
  let domain = hostname.replace(/\.$/, '')
  while (domain) {
    const name = siteNames.get(domain)
    if (name) return name
    const dot = domain.indexOf('.')
    if (dot === -1) break
    domain = domain.slice(dot + 1)
  }
  return hostname
}
