"""Aperçus de liens (OpenGraph) avec protection SSRF et cache mémoire."""
import ipaddress
import socket
import time
import urllib.parse
import urllib.request
from html.parser import HTMLParser

MAX_BYTES = 400_000
TIMEOUT = 5
CACHE_TTL = 1800
_cache = {}


class _MetaParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta = {}
        self.title = ""
        self._in_title = False
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        attrs = {k.lower(): (v or "") for k, v in attrs}
        if tag in ("script", "style"):
            self._skip += 1
        elif tag == "meta":
            key = (attrs.get("property") or attrs.get("name") or "").lower()
            content = attrs.get("content", "").strip()
            if key and content and key not in self.meta:
                self.meta[key] = content
        elif tag == "title":
            self._in_title = True
        elif tag == "link" and "image_src" in attrs.get("rel", "").lower():
            href = attrs.get("href", "").strip()
            if href:
                self.meta.setdefault("image_src", href)

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._skip:
            self._skip -= 1
        elif tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title and not self._skip and len(self.title) < 300:
            self.title += data


def _public_host(host):
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return True


def _clean(text, limit):
    return " ".join((text or "").split())[:limit]


def fetch_preview(url):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    if not _public_host(parts.hostname):
        return None

    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; MessengerPreview/1.0)",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Encoding": "identity",
    })
    with urllib.request.urlopen(req, timeout=TIMEOUT) as response:
        if "text/html" not in (response.headers.get("Content-Type") or ""):
            return None
        final_url = response.geturl()
        final_host = urllib.parse.urlsplit(final_url).hostname or ""
        if not _public_host(final_host):
            return None
        raw = response.read(MAX_BYTES)
        charset = response.headers.get_content_charset() or "utf-8"

    parser = _MetaParser()
    parser.feed(raw.decode(charset, "replace"))
    parser.close()

    meta = parser.meta
    title = _clean(meta.get("og:title") or meta.get("twitter:title") or parser.title, 200)
    description = _clean(meta.get("og:description") or meta.get("twitter:description")
                         or meta.get("description"), 300)
    image = meta.get("og:image") or meta.get("twitter:image") or meta.get("image_src") or ""
    if image:
        image = urllib.parse.urljoin(final_url, image)
    if not title and not description and not image:
        return None
    return {
        "url": final_url,
        "site": _clean(meta.get("og:site_name") or parts.hostname, 80),
        "title": title,
        "description": description,
        "image": image[:800],
    }


def cached_preview(url):
    now = time.time()
    hit = _cache.get(url)
    if hit and now - hit[0] < CACHE_TTL:
        return hit[1]
    if len(_cache) > 500:
        _cache.clear()
    try:
        value = fetch_preview(url)
    except Exception:
        value = None
    _cache[url] = (now, value)
    return value
