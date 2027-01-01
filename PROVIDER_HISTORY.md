# Provider history

Read this **before** researching, testing, adding or replacing any stream provider.

- Do **not** re-add a listed source without fresh live-probe evidence that the
  underlying issue is fixed, recorded in the commit/notes.
- When you reject a source, record it here with the reason and the evidence you saw.
- "Rejected" means rejected for now / at the recorded time, not necessarily forever.
- Providers that are currently used/live in the addon are not listed here,
  regardless of whether their upstream is dead or alive.
- Evidence marked "Indflix research" was recorded in `dipender98/Indflix` (IndStream plugin);
  it was not re-verified on this machine unless a row is marked "local probe".

## Local probes (2026-11-18, this machine)

| Provider | Endpoint | Result | Why not used |
|---|---|---|---|
| bingr | `api.bingr.one/api/stream` and `api.bingr.st/api/stream` | HTTP 403 from **all 11** servers (fresh probe 2026-11-19; `bingr.one` itself returns HTTP 200) | Blocked/forbidden from this network (Cloudflare-style). Not a code bug. **Removed fully on 2026-12-03 at the owner's request** (re-probed this day: `api.bingr.one/api/stream` returns HTTP 403 Cloudflare challenge). |
| hubdrive | `hubdrive.blog/file/<id>` | HTTP 200 but page says “File not found !” | File host is dead; `hubdrive` links can never carry playable media. HdHub filters them out. |
| hubcloud | `pixel.hubcloud.mov/?id=…`, `gpdl.hubcloud.mov/?id=…` | HTTP 500 (redirects to `pixel.rohitkiskk.workers.dev`) | 10Gbps “download only” host is dead server-side; filtered out. |

`movies4u` (`new8.movies4u.garden`, lookup API + h4/`downloads-btns-div` HTML structure,
same family the Indflix plugin uses) is **live and works** (local probes 2026-11-19):
the gateway chain resolves to real direct files, e.g. The Odyssey yields playable
4K MKV (21.7 GB class, HTTP 206) and 1080p/720p files via pixeldrain.
**Removed at the owner's request on 2026-11-19 (full removal — provider, registry,
Recommended set, tests) shortly after its v1.2.8 ship.** Reason: 4KHDHub already covers
the same multi-audio 4K catalogue, and the Movies4u release links are non-seekable
(measured non-seekable by the addon's stream probe). Do not re-add without a fresh
owner decision.
Notes recorded while adding it as the `movies4u` provider:
- hubcloud token pages show a **decoy** `<a id="pxl-1" href="...decoy...">` button (a
  shared 404 dead link, identical on every page); the real file URL is assigned from
  a `var pxl = "..."` in the same page. IndStream's `hubFileButtons` now prefers the
  `var pxl` value — the decoy is never emitted.
- `gpdl.hubcloud.mov` resolve points (HTTP 500) and the shared `pixel.hubcloud.mov`
  button are still dead; `hubFileButtons` drops gpdl/hubcloud links.
- `dl.netflix-india.workers.dev` returned HTTP 403 from this machine (2026-11-19 probe).

## Removed / rejected sources

| Provider | Endpoint | Result | Why not used |
|---|---|---|---|
| atlantic | `atlantic.st` | Removed at owner's request on 2026-12-04; owner reports HTTP 429. No independent local re-probe performed. | **Removed fully — provider module, registry entries, frontend source/recommended set, tests.** Do not re-add without fresh owner decision. |
| 7movies | `7movies.ws` (`7movies` id; `sevenmovies` provider file/registry name) | Removed at owner's request on 2026-12-04; owner reports same backend/server as 4KHDHub/HdHub (`hub4k`/`hdhub`). No independent local re-probe performed. | **Removed fully — provider module, registry entries, frontend source, tests.** Do not re-add without fresh owner decision. |
| vidy | `api.wecollege.net` (`vidy` id; shared `wecollege` module) | Fly: HTTP 403 Cloudflare block from Fly egress (2026-12-09 probe; seed also 403 with browser headers, no DNS/origin bypass found). 2026-12-13 Fly all-provider simulation: 0 streams on all probes (~14 ms fast-fail). Works only from residential/self-hosted IPs. | **Removed fully on 2026-12-13 at the owner's request** — provider module (`vidy` + shared `wecollege`), registry entries, frontend source, tests. Do not re-add without fresh Fly-egress evidence + owner decision. |
| gdmirror | `streams.theneozen.com` / `pro.theneozen.com` embed + file routes | Fly 2026-12-13: 0 streams on old and new probes under the production racer (same session); movie routes serve ad-only segment playlists (local audit), TV was the only verified route. Borderline/flaky at best in production. | **Removed fully on 2026-12-13 at the owner's request** — provider module, registry entries, frontend source, tests. Do not re-add without fresh Fly evidence + owner decision. |
| vidly | `vidly.pro/embed/...` + `rousav.tech` | live, HLS with multi-audio | **Removed fully at owner's request** — duplicate backend of `vidbolt`: both resolve to the same `img.rousav.tech`/`gzip.rousav.tech` streams (identical URL, query-stripped in dedupe). Head-to-head on 5 titles `vidbolt` was faster (188→542, 33→532, 475→825, 446→2383, 248→1627 ms), same heights/languages, both seekable, and `vidbolt` also returns a signed `?api_key`, inline `master` and server fallback. Keep `vidbolt`. |
| movy | `api.wecollege.net` (`movy` id; shared `wecollege` module with `vidy`) | Live backend, local lane sweep 2026-12-09 (Inception, John Wick, Stranger Things S1E1; both referers): seed HTTP 200, identical per-lane counts/heights/hosts under either referer; the backend later returned HTTP 429 `rate_limited` after the sweep burst | **Removed fully on 2026-12-09** — same backend as `vidy`, not a distinct source: both call the same seed + lanes through the shared module (module-level caches are not namespaced, so in-process the second provider replays the first one's sources; final dedupe is by query-stripped URL) and their primary lane batch was identical. Kept `vidy`: its lane list is a superset except `denver`, which returned HTTP 404 on all 6 sweep runs; `vidy.st` also answered on every site probe while `movy.sx` failed once, and the sister repo keeps only `vidy` on this backend. Dead lanes `atlanta`/`dallas`/`tampa`/`orlando` returned HTTP 404 on all 6 sweep runs and were pruned from `vidy` (and `atlanta` from the primary lane order); intermittent lanes (`berlin`, `vegas`, `munich`, `cancun`) were kept. After the rate limit cleared, the kept `vidy` was revalidated on the final code (2026-12-09): seed HTTP 200 on all three standard titles, all six primary lanes HTTP 200, streams emitted Inception 10 / John Wick 8 / Stranger Things S1E1 7 in ~1.9–2.0 s each (480p entries are dropped downstream by the 720p floor). Do not re-add without fresh owner decision. |
| vidbolt | `vidbolt.xyz/api/resolve` | HTTP 403 `{"error":"Forbidden"}` on every server lane/title, probed 2026-12-09 from the Fly machine and locally; plain UA+Referer got a Cloudflare HTML 403, HTTP/2 with browser fetch headers got the same JSON 403, and the Fly machine then returned HTTP 429. The sister repo uses the same endpoint shape, so no alternate flow was found. | **Removed fully on 2026-12-09 at the owner's request** — upstream currently forbids this client everywhere tested (0 streams; Fly status snapshot: down). Do not re-add without fresh live-probe evidence that access is restored. |
| multimovies | `multimovies.wtf/` | 2026-11-19 evidence (second pass): it is an ad/landing page whose links go to the "main" site `m1.multimovies.courses`. That domain initially failed DNS (ISP-level block, like netmirror's court-order intercept), but with working resolution it is **live**: homepage/search/`/movie/<slug>`/`/download/<slug>` all return 200 from this machine, and the HubCloud mirror chain resolves to real direct files (e.g. The Odyssey: 1080p "making-of" doc at pixeldrain `api/file/`, HTTP 206). TV pages render "No download mirrors found" for most episodes | **Removed at the owner's request (full removal — provider, registry, frontend, tests).** Reason: it covers/provides the same streams as 4KHDHub/HdHub, which are already in the source list. Do not re-add without a fresh owner decision. Watch player servers were browser-iframe embeds and were not emitted. |
| multinime | `multinime.site/` | HTTP 200, anime-only site ("Watch Anime Online Free") | Alive but not probed as a provider; would need its own probe cycle before any use. |

`vidout` (TMDB-keyed HLS catalogue backed by a GitHub repo, surfaced through a
pages.dev frontend) is **live** with `Referer: https://vidout.pages.dev/` (local
probes 2026-11-19, ~15 lookups + playlist fetches): fresh entries (latest 2026-11-19
scrape) and several older ones return HTTP 200 `application/vnd.apple.mpegurl`;
media playlists and segments (206 `video/MP2T`) also verified (e.g. The Odyssey
TMDB 1368337, 480/720/1080, Hindi default + English). Without that Referer every
CDN returns 403/404, and `cf-master.*.txt` links are dead from this machine (TLS
reset). `#`-fragment links are embed pages, never direct streams; the provider
only emits a line whose fetched body starts with `#EXTM3U`. No 2160p variant was
observed in any probed playlist (max 1080p; heights come from the manifest, never
guessed). It is added as `vidout` — opt-in, **not Recommended** (multi-audio
Hindi-default catalogue; Indian/anime-title heavy). **Status at removal
(2026-12-03): working / verified live.** It was **removed fully at the user's
request despite that working status** — a same-day local probe still returned
playable HLS from this machine (master playlist 200, media playlist 200, segment
200 `video/MP2T` ~1 MB; e.g. The Odyssey TMDB 1368337 and GOT S1). Do not re-add
without a fresh owner decision.

## Source candidates tested but not added (2026-12-03, this machine)

| Candidate | Endpoint | Result | Why not added |
|---|---|---|---|
| Bollyflix | `new1.bollyflix.tours` | Search 200 in 46–298 ms, large dual/multi-audio catalogue; all 11 sampled `fastdlserver.site` gateways redirected to `new10.gdflix.io` | Final files unusable from here: `busycdn.instadl.rest` HTTP 500 "Failed to retrieve download link", `drivebot.sbs` unreachable, `linksmod → gofile` 401 `error-notPremium`. No playable stream. |
| Rogmovies (FSL) | `rogmovies.beauty` | `ts-search.php` 200 in ~400 ms; exact-title hits poor (Inception, Stranger Things absent) | `nexdrive → fastdl → video-downloads.googleusercontent.com` returned HTTP 400 / hung; no vcloud/R2 path in the probed posts. Same slow-Google problem as the removed `hindmoviez`. |
| Moviesmod / Moviesleech | `moviesmod.free`, `moviesleech.help` | Search 200 in 72–345 ms, large dual-audio catalogue | Post → index chains end at ad shorteners (`en.thenaukriadda.in`, `lakberendezom.com`, `gdrivepro.xyz`); zero direct file URLs found. |
| ZinkMovies | `new2.zinkmovies.casa` | Search/post 200 | Links point to HubCloud (dead per above) and MoviesDrive clones; HubCloud family is excluded by the distinct-backend requirement. |
| NetNaija | `netnaija.film` | Resolver inspected; not live-probed | Uses the same `aoneroom` API as the existing `moviebox` source, so it is not a distinct backend. |
| CineVood, M4UFree, FilmyCab, DudeFilms, MovieNestBD, SkyMoviesHD, Banglaplex | various | Home/search 200 in 106–1784 ms | Embeds, Telegram links or protected shorteners only; no direct playable files from the probed pages. |

## Source candidates tested but not added (2026-11-19, this machine)

| Candidate | Endpoint | Result | Why not added |
|---|---|---|---|
| Arctic (PenguPlay) | `pengu.uk` (PenguPlay) | `/api/status` reports Arctic "up" (34–74 streams claimed for recent probes) | The streaming endpoint is server-side and requires a PenguPlay account token; the only public token found is revoked, and no direct Arctic domain or API has been identified. Not addable without an account token. |
| VegaMovies | `vegamovies.fail` | HTTP 200, but its search page returns a generic page with zero matching links for every probe term (tested via both GET and POST) | Catalogue effectively unreachable without crawling; not usable as a provider. |
| UHDMovies | `uhdmovies.co.in` | HTTP 200 and site search works | Catalogue is sparse; for example Inception is only available at 720p/480p, never 4K. Not enough content to justify a provider. |

Probe titles used: Inception, John Wick, Stranger Things (normal); Your Name, Spirited Away,
Attack on Titan (anime). Rule applied: 0 streams = down, ≥1 stream = up.

`hindmoviez` (`hindmovie.one` → `v5.hindmovie.im`) is **live** (fresh probe
2026-11-26, this machine). Search, post quality headings, `mvlink.blog` index
pages and `hshare.lol` work; GDShine resolves to `lh3.googleusercontent.com`
files and GDirect to `video-downloads.googleusercontent.com`. Inception 1080p and
Stranger Things S1E1 4K/1080p were returned. Index IDs can be recycled to other
titles, so each index page title is validated before use. **Removed at the
owner's request (full removal — provider, registry, frontend, tests)** because
it is slow; Google direct downloads measured ~130–600 KB/s from this machine.
Do not re-add without a fresh owner decision.

## Indflix researched-and-rejected list (imported 2026-11-18, attribution: dipender98/Indflix `RejectedServers.kt`)

| Provider | Name | Reason |
|---|---|---|
| vixsrc | VixSrc | Cloudflare bot challenge on the whole domain; cannot resolve streams client-side (v43) |
| videasy | Videasy | Upstream flappy; empty stream windows (v46/v62) |
| vidrock | VidRock | Removed as dead (v63) |
| vidrock-net | VidRock Net | Removed as dead (v63) |
| vidfast | VidFast | Dead embed source (v63) |
| autoembed | AutoEmbed | Dead embed source (v63) |
| vidphantom | VidPhantom | Dead embed source (v63) |
| vsembed | VSEmbed | Dead embed source (v63) |
| twoembed | 2Embed | Dead embed source (v63) |
| twoembed-skin | 2Embed Skin | Dead embed source (v63) |
| vidsrcme | VidSrc.me | Dead embed source (v63) |
| vidsrc-pm | VidSrc.pm | Dead embed source (v63) |
| rive | Rive | Dead embed source (v63) |
| vidsrcto | VidSrc.to | Dead embed source (v63) |
| nhd | NHD | Upstream movie pipeline 404; TV untested (v46) |
| vidapi | VidAPI | DNS dead (vaplayer.ru) (v46) |
| zxcstreams | ZXCStreams | Sub-server hosts NXDOMAIN; portal chain dead (v46) |
| vidsrc-to | VidSrc.to | Cloudflare bot challenge (v46) |
| nontongo | Nontongo | Cloudflare bot challenge (v46) |
| braflix | Braflix | Dead (v91) |
| onetouchtv | OneTouchTV | Dropped (v92) |
| vidcore | VidCore | Retired dead enc-dec upstream (v48) |
| vidcore-api | VidCore API | Soft miss; upstream dead (v48) |
| castletv | CastleTV | Free tier yields `index_preview` clips only, not streams (v65) |
| streamflix | StreamFlix | Catalogue ok; all mirrors dead (v65) |
| dudefilms | DudeFilms | Dead; replaced by KatMovieHD (v93) |
| multimovies | Multimovies | Dead/blocked (v93) |
| rivestream | Rivestream | Dead (v93) |
| katmoviehd | KatMovieHD | Dead (v94) |
| vaplayer | VaPlayer | Dead (v68) |
| videm | VidEm | IMDB-keyed; no working resolver |
| myflixer-hindi | MyFlixer Hindi | Dead |
| primesrc | PrimeSrc | Dead |
| vidup | VidUp | Dead (v63) |
| allmovieland | AllMovieLand | Not usable as a provider (v76) |
| vidnest | VidNest | Dead |
| mp4hydra | MP4Hydra | Dead |
| vidzee | VidZee | Dead |
| streamprovider | StreamProvider | Dead |
| 8stream | 8Stream | Shared Vercel hard 429/403 for unauthenticated traffic; unfixable client-side (v12) |
| dahmermovies | DahmerMovies | Dead (videasy/dahmer) |
| vidzy | VidZy | Ad-tainted fstream host (v41) |
| showbox | ShowBox | Dead |
| vidspark | VidSpark | Dead |
| hdmovie2 | HDMovie2 | Dead |
| olamovies | OlaMovies | Dead |
| ezvidapi | EzVidApi | Cloudflare 502 (v65) |
| hdghartv | HDGharTV | Dead (skipped) |
| newtv | NewTV | Alternate feed dropped; netmirror moved to net79 (v78) |
| dahmer | Dahmer | Dead (alias of dahmermovies) |
| vidking | VidKing | Dead (v32) |
| 111movies | 111Movies | Blocked (v43) |
| vidsync | VidSync | Dead (v44) |
| vidsrc-cc | Vidsrc.cc | HTTP 522 origin down (2026 sweep) |
| vidsrc-xyz | Vidsrc.xyz | DNS failure (2026 sweep) |
| vidsrc-in | Vidsrc.in | DNS failure (2026 sweep) |
| vidsrc-vip | Vidsrc.vip | DNS failure (2026 sweep) |
| vidsrc-pm-host | Vidsrc.pm (host) | HTTP 520 (2026 sweep) |
| vidsrc-net | Vidsrc.net | TLS failure / reset (2026 sweep) |
| vidsrc-wtf | Vidsrc.wtf | Parked (viduki.net) (2026 sweep) |
| viduki | Viduki.net | Parked (2026 sweep) |
| vidsrc-buzz | Vidsrc.buzz | Reset from region (2026 sweep) |
| vidora-me | Vidora.me | HTTP 503 (2026 sweep) |
| vidora-io | Vidora.io | Hostinger parked page (2026 sweep) |
| hexa-family | Hexa.* | DNS failure / 404 across fronts (2026 sweep) |
| hexa-su | Hexa.su | Timed SPA; not crackable via plain HTTP (2026 sweep) |
| vidfast-pro | Vidfast.pro | Not a distinct provider; clone of vaplayer flow (2026 sweep) |
| vidfast-vc | Vidfast.vc | Same as vidfast.pro (2026 sweep) |
| filmpire-sc | Filmpire.sc | Shell only (2026 sweep) |
| flixpire-sc | Flixpire.sc | Shell only (2026 sweep) |
| movienova-sc | Movienova.sc | Shell only (2026 sweep) |
| movielysium-net | Movielysium.net | Shell only (2026 sweep) |
| moviepire-sc | Moviepire.sc | Connection reset (2026 sweep) |
| cinemaflix-one | Cinemaflix.one | Redirects /embed to root (2026 sweep) |
| cinegram-tv | Cinegram.tv | Redirects /embed to root (2026 sweep) |
| moviesapi-club | MoviesAPI.club | DNS failure (2026 sweep) |
| moviesapi-to | MoviesAPI.to | 403 Cloudflare (2026 sweep) |
| vidapi-xyz | VidAPI.xyz | 404 on both shapes (2026 sweep) |
| frembed-com | Frembed.com | Connect timeout (2026 sweep) |
| autoembed-cc | AutoEmbed.cc | DNS failure (2026 sweep) |
| multiembed-mov | MultiEmbed.mov | 403 Cloudflare aggregator (2026 sweep) |
| vidjoy-pro | VidJoy.pro | Ad-redirect junk (2026 sweep) |
| 2embed-cc | 2Embed.cc | Aggregator linking to vidsrc.buzz (2026 sweep) |
| vidzy-org | VidZy.org | Unverified clone (2026 sweep) |
| vidplay-cc | VidPlay.cc | HTTP 403 (2026 sweep) |
| vidplay-pro | VidPlay.pro | HTTP 456 (2026 sweep) |
| vidplay-site | VidPlay.site | Parked (2026 sweep) |
| vidplay-lol | VidPlay.lol | Cloudflare verification wall (2026 sweep) |
| vidplay-vip | VidPlay.vip | DNS failure (2026 sweep) |
| vidplay-one | VidPlay.one | DNS failure (2026 sweep) |
| vidplay-io | VidPlay.io | TLS failure (2026 sweep) |
| vidbinge | VidBinge | DNS/TLS failure across fronts (2026 sweep) |
| vidsrc-sh | Vidsrc.sh | Works end-to-end but 1080p ceiling, 7.2 KB wasm decryptor, token gate after ~15-20 resolves, title-mismatch risk (2026 sweep) |

## Local probes (2026-12-07, this machine)

Evidence for issues fixed in code (providers remain in addon unless noted; broken outputs are filtered).

| Provider / source | Endpoint / sample | Result | Action |
|---|---|---|---|
| VidLink (`vidlink`) | `vidlink.pro/api/b/.../playlist?id=...` proxy URL (`surge.flooderrr.store/mp/...m3u8`) | Upstream player hits the same proxy URL and receives HTTP 428; direct probe also returns 429/428. No working media URL observed. | Kept out of Recommended. Resolver now drops dead proxy links and only emits verified media. |
| AllAnime (`allanime`) | `aln.youtube-anime.com/data2/media2/videos/.../sub/1.mp4` (multiple titles, provider/browser/no-referer headers) | HTTP 403 Cloudflare challenge on every tested direct link. | Removed from Recommended. Direct links are verified before emit. |
| 4KHDHub / HdHub (`hub4k`, `hdhub`) | `*.workers.dev` drive links and Google `video-downloads.googleusercontent.com` links | workers.dev links returned 403 JSON `{"error":{"message":"File not found"}}` or quota/dead responses; some Google links returned 400 HTML dead pages. | `hub4k` stays out of Recommended. HdHub/Hub4K now verify these hosts and drop proven-dead links; archive payloads (PK/RAR/7z) are rejected. |
| Vegamovies R2 archive (`vegamovies`) | `*.r2.cloudflarestorage.com/...John.Wick...720p...Vegamovies...zip?X-Amz-...` | HTTP 206 `application/octet-stream`, body starts with `PK` (ZIP archive, not media). | Archive URLs/signatures filtered before emit. |
| Movy/Vidy auto mirror (`movy`/`vidy`) | `sun1.warmsquare.top/.../index.m3u8` | HTTP 500 with non-m3u8 body; `sun2.warmsquare.top` returned 200 `application/vnd.apple.mpegurl`. | Only `warmsquare.top` auto mirrors are verified (cached); dead nodes dropped. `/vd/` and `/vdb/` are the same media path and are deduped. |
| vidsrc.rip / embed.su / vidsrc.nl / player.vidsrc.co (embed shells) | `/embed/movie/tt1375666` (2026-12-07, local probe) | 200 HTML "Redirecting..." pages with parklogic router/adblock-detection script; no direct media/API. | Not added. |
| vidsrc.su | `https://vidsrc.su/embed/movie/tt1375666` (2026-12-07, local probe) | 200 SPA shell (Vite app, no direct media/API observed). | Not added. |
| videasy.net / xprime.tv / backend.xprime.tv | `player.videasy.net` / `videasy.net` / `xprime.tv` (2026-12-07, local probe) | videasy domains resolved to failing .to host from this environment; xprime pages returned small redirect-like shells. | Not added. |

## Local probes (2026-12-09, this machine)

Evidence for an issue fixed in code (provider remains in addon).

| Provider / source | Endpoint / sample | Result | Action |
|---|---|---|---|
| NetMirror (`netmirror`) | `net78.cc/api/embed-tmdb/27205?type=movie` (and `net79.cc`, TV variant, Hindi dub variant) | HTTP 200 `{"ok":false,"mode":"none","noSource":true,"needToken":true}` on every title — provider emitted 0 streams. The watch page `/watch-tmdb/<id>?type=movie|tv` server-renders a `data-et` token that the site player appends as `&et=`; a bogus or cross-title token gets the same `needToken` reply. Token prefix decodes to an hourly time bucket. | Base moved `net79` → `net78`. Provider now fetches the watch page (in parallel with variants), appends the token to default and dub embeds, caches it per title for 10 min, and refetches + retries once on `needToken`. Live verify: Inception 5 streams, Stranger Things S1E1 10–11, John Wick 10, Avatar 8 (all ≥720p, range requests HTTP 206 with the emitted referer); Dune: Part Two / Interstellar return `mode:"none"` upstream (not mirrored, 0 correctly). Hindi dub of Inception is 480p-only upstream and stays dropped. A ~0.8 MB preview clip sometimes declared at 1080p is dropped by a declared-size guard. |

## Fly machine probe (2026-12-09, production Fly machine)

| Provider | Endpoint / sample | Result | Action |
|---|---|---|---|
| Vidy (`vidy`, still in addon as opt-in) | `api.wecollege.net/seed?mediaId=27205` from the Fly machine (ord) and a temporary ams machine via `flyctl` SSH exec | HTTP 403 Cloudflare “Attention Required” / “have been blocked” page (`server: cloudflare`) with provider headers, no-referer, and a full browser header set; 0 streams resolved on the machine, matching the server's own status snapshot (`vidy: down, 0 streams`). `www.vidy.st/` itself returns HTTP 200 from Fly. DNS offers no bypass: the API resolves only to Cloudflare anycast IPs, has no AAAA, and no origin-direct hostname/IP was found in current DNS, certs or history probes; public CORS proxies failed (401/521/522). The same seed returns HTTP 200 from a residential connection. | **Dropped from Recommended on 2026-12-09 (owner decision)** — kept as an opt-in source (works when self-hosted off Fly). Do not re-add to Recommended without fresh evidence from Fly egress. |

## Local probes (2026-12-13, this machine)

Full 16-provider audit (live probes through finalize + code review). Providers
below remain in the addon as opt-in sources; the rows record current upstream
state and the code fixes applied, not removals.

| Provider | Endpoint / sample | Result | Action |
|---|---|---|---|
| AllAnime (`allanime`) | Direct CDN links (`aln.youtube-anime.com/.../sub|dub/1.mp4`) on Your Name / Spirited Away / AoT S1E1 | Every direct link HTTP 403 `text/html` (6/6 range probes); embed fallback query returns `NEED_CAPTCHA`, then rate-limit errors. Provider emits 0/6 titles (verified links dropped pre-emit). | Seasonal guards and strict verify-or-drop added for revival; re-probe before any promotion. |
| VidLink (`vidlink`) | Enc-dec token flow (`enc-dec.app` + surge proxy) | Was down via that flow (movies: landing URLs; TV: surge proxy 429). **Superseded same day:** the sister repo's native flow (local secretbox token + `multiLang=1`) returns direct CDN links — TV verified HTTP 206 `video/mp4` from here; movie qualities carry landing URLs unreachable from this machine but emitted (verify-or-drop only on proven-dead). Provider rewritten to the native flow. |
| GD Mirror (`gdmirror`) | `streams.iqsmartgames.com`, `pro.iqsmartgames.com` | Both hosts `ENOTFOUND` (Node DNS + curl); provider 0 on all titles in 3–102 ms. **Superseded same day:** front domain rotated to `streams.theneozen.com` / `pro.theneozen.com` (sister repo `EMBED_HOSTS`); with rotation the embed route works — TV verified (earnvids 1080p, Hindi+English). Movie files serve ad-only segment playlists to this machine (all variants/mirrors/retries), so movie playback is unverifiable from here; candidates are correctly rejected rather than emitted. |
| Vegamovies TV (`vegamovies`) | Stranger Things S1E1/S1E2 via the main-site search | Was returning a spin-off post's season-pack ZIPs for both episodes (rank by token overlap only; no season/episode checks; opaque `r2.dev` archives passed the extension filter). | Ranking now tiers by fitted title/year/season; TV groups filtered by declared season/episode; gateway episode sections scoped; page-title and filename episode tags enforced; opaque picks archive-probed. E1/E2 now disjoint and correct. |
| Hub4K TV (`hub4k`) | Stranger Things S1E1 season-pack fallback | Emitted whole-season ZIP packs (PK bodies) labelled as the requested episode; mirror duplicates and dead `transfer.it`/quota-dead `workers.dev` links unverified. | TV now requires exact-episode items; one verified pick per item; verification covers file-host mirrors incl. a plain-GET quota check for workers. |

## Production Fly probe (2026-12-13, Fly machine ord)

The six fast embeds added to the sister repo on 2026-12-13 (Bingr, Vumeto,
BikiniFlix, Cno, Play4u, MeowTV) plus LE MOVIE's own embed were probed from
the production Fly machine (ord) — local results do not transfer, Fly egress
differs (cf. vidy). Standard titles: Inception, John Wick, Stranger Things
S1E1, Dune: Part Two. Local probes were used only for flow discovery;
verdicts below are Fly evidence unless marked local.

| Provider | Endpoint | Result (Fly unless noted) | Action |
|---|---|---|---|
| BikiniFlix (`bikiniflix`) | `media.bikiniflix.xyz/source1/movie\|tv/{tmdb}` asset API → signed master | 4/4 titles; resolve 1.05–1.42 s; master 2160p, English audio (German added on Dune: Part Two), variant ~100 ms, segment HTTP 206 (~0.1 s/MB) | **Added** as fast provider (Recommended). Captions from API + manifest subtitle tracks; language from manifest only. |
| LE MOVIE (`lemovie`, own embed) | `embed.lemovie.site/embed/movie\|tv/...` → inline signed `/playlist-linode/.../master.m3u8?token=...` | 4/4 titles; embed page 0.35–1.45 s + master 1080p multi-audio (Hindi is a separate audio track) + subtitle groups; segments on `segments.lemovie.site` HTTP 206 (~0.1 s/MB) | **Added** as fast provider (Recommended). Distinct own CDN backend. |
| Bingr (`bingr`) | `bingr.st/watch/movie\|tv/...` preload master (`img/gzip.rousav.tech`) | Local: works on all titles (1.4–2.3 s, 1080p multi-audio, segment 206). **Fly: HTTP 403 on all 4 titles (22–326 ms)** — blocked from Fly egress. Same rousav backend as the removed `vidly` (identical Inception URL). Sister-repo note: its resolver works in isolation (live test ~1.0 s) but the farm dedupes by URL against Vidly's identical stream, so the row never shows in CloudStream. | Not added for the hosted addon (dead from Fly). Supersedes the 2026-11 `api.bingr.one` 403 note only for local/self-hosted use. |
| Cno (`cno`) | `beta.cno.to/screen/master/movie\|tv/...` | Local: master 2160p + segment 206. **Fly: master 200 fast (89–159 ms) but segment CDNs (`v.starlantern.top`, `v.rentasolarpanel.top`) return HTTP 403 HTML on every title** — playback dead from Fly. Inception also 404 `{"error":"Not on our servers"}` in both environments. | Not added. Do not re-add without fresh Fly segment evidence. |
| MeowTV (`meowtv`) | `api.meowtv.ru/streams/ticket` + XOR-decrypted streams list | Local: movies resolve (per-language masters 1080p). **Fly: Inception 404 `No stream`, John Wick HTTP 520, Stranger/Dune masters HTTP 404** (`i-arch-400.hetka452fer.com`). | Not added. Do not re-add without fresh Fly evidence. |
| Vumeto (`vumeto`) | `player.vumeto.live` session + `_player/resolve` (uwu / play4u / cinelite-vault / stream-library) | Both environments: 2.4–7.2 s sequential, play4u/stream-library sub-providers mostly HTTP 503, uwu/cinelite-vault are media playlists with no variants/height evidence, and the play4u sub-source duplicates the existing `play4u` provider. | Not added (slow, flaky, duplicate backend). |
| Rogmovies — FSL second seed (`rogmovies.beauty`) | `ts-search.php` | **Local** 2026-12-13: year searches still return junk hits only (Deception of the Novelist, John Doe; no Inception/John Wick/Stranger exact post), sampled posts carry nexdrive gateways only (no vcloud/R2 path) — same slow-Google chain as the 2026-12-03 probe. | Not added as a separate provider. The vegamovies vcloud/R2 chain is unchanged. |
| Play4u (`play4u`, baseline) | `play4u.org/watch/{imdb}`, `/series/{imdb}/s-../ep-..` | Fly + local identical: Inception, John Wick, Stranger Things S1E1 = 0 streams both ways (pages 404; catalogue is ~512 curated titles per `sitemap.xml`, mostly new releases; `hdplay4u.tv` is the same backend). Game of Thrones S1E1, Breaking Bad S1E1, Avatar and Dune: Part Two all resolve on Fly in 317–780 ms (1080p multi-audio). Status snapshot 2026-12-13 showed down only because its probe titles are absent from the catalogue. | Kept opt-in, not Recommended. **Status probes changed 2026-12-13** (owner decision): normal probes are now Avatar + Dune: Part Two (movies) and Game of Thrones + Breaking Bad S1E1 (series); spot-checked on Fly that previously-live providers still hit ≥1 new probe (vidrift→GOT, moviebox/vegamovies/hdhub→Avatar, vidlink→GOT). Full-set Fly simulation (all 18 providers × new probes): play4u live 4/4 (528 ms avg), bikiniflix 4/4 (756 ms), lemovie 4/4 (921 ms), vidrock 5 streams (364 ms), vidlink/hdhub/vegamovies/moviebox/vidrift live; borderline gdmirror/moviesdrive/netmirror also miss the old Inception probe under the production racer in the same session (pre-existing flakiness, not a probe-change regression); hub4k hits Avatar within the 5 s cap. Speed pattern (1 page + 1 master check) remains the template for fast providers. |

FMHY aggregator hunt (2026-12-13): the listed aggregators (SweetFox,
Ghostflix, Kaizoku, HiveX, Nxsha, ShuttleTV, Nexa, CineLite, Vivarium, Sleepy)
are JS apps whose players embed third-party `vid*` clones (vidqueen, vidgold,
vidmario, vidcine, vidnext — the rejected vaplayer/vidfast family) or Vidrift;
no static TMDB→HLS API was found. PopcornMovies, CinemaOS, Rivo, NEPU and
RidoMovies return Cloudflare challenges from this client; Q62 is on a
maintenance page. No additional provider was taken from this hunt.

## Local + Fly probes (2026-12-14, this machine + Fly ord)

Diverse titles: Avatar (tt0499549), Dune: Part Two, Inception, Interstellar,
John Wick, RRR, Jawan, KGF: Chapter 2, Game of Thrones S1E1, Breaking Bad S1E1,
Stranger Things S1E1. Local = `provider.resolve` through finalize (usable =
>=720p after the production filter); Fly = deployed addon with a
single-provider cfg (10s budget), the server status snapshot, and `flyctl ssh`
node probes for candidates that are not deployed.

| Provider | Endpoint | Result | Action |
|---|---|---|---|
| Play4u (`play4u`) | `play4u.org/watch/{imdb}`, `/series/{imdb}/s-../ep-..` | Local 8/11 usable (~0.8 s avg, 1080p; misses Inception/John Wick/Stranger Things; sitemap 514 locs — small curated catalogue). Declared audio incl. Hindi+English+Tamil+Telugu+Kannada+Malayalam+Bengali+Marathi (Dune: Part Two, RRR, GOT). Fly addon 4/7 titles, avg 839 ms (Dune 2/RRR/Jawan/GOT); Fly status snapshot live, 4 streams, 1165 ms avg. | **Promoted to Recommended 2026-12-14** (owner request). Small catalogue: absent titles 404 in ~0.5 s in parallel, no cost to other sources. |
| VidLink (`vidlink`) | `vidlink.pro/api/b/...` secretbox token, `multiLang=1` | Movie qualities are landing pages (`ailok.pe/info/...-480P...`, `fzmovies.cms`) previously emitted as 720p/1080p; they fail or inconclusively time out range checks. Fix added 2026-12-14: keep only `linkState`-proven playable responses. After fix (local): movies emit 0 (junk dropped), GOT S1E1 keeps 3 direct mp4 (2160/1080/720). Fly gentle cadence (deployed, pre-fix): GOT 3 + Breaking Bad 2 streams in 1.4–2.4 s, Avatar 1 landing stream, Dune 2 zero; burst probes fast-fail (upstream rate-limit). Fly status snapshot: live, 7 streams, 1019 ms avg. | **Promoted to Recommended 2026-12-14** with the strict verify. TV direct files share the MovieBox CDN; movie multiLang qualities are landing-only from here. |
| BikiniFlix + LE MOVIE (re-verified) | `media.bikiniflix.xyz/source1/...`; `embed.lemovie.site/embed/...` | Local: bikiniflix 9/11 (2160p; English/German, no Indian audio observed), lemovie 11/11 (1080p; Hindi on most titles, Tamil/Telugu/Kannada on John Wick, Telugu on RRR). Fly addon: lemovie 6/7 avg 935 ms, bikiniflix 4/7 avg 490 ms. | Kept in Recommended. LE MOVIE is the fast multi-Indian-audio embed; BikiniFlix is the fast 4K English one. |
| Vegamovies vcloud chain (re-verified) | `vcloud.*` gateway inside `vegamovies` -> R2/Google direct files (vcloud is a gateway, not a separate provider) | Local 9/11 titles, avg ~3.5 s, 37 usable files, Hindi+English, range HTTP 206 playable. Fly addon 5/7, avg 1724 ms. | Kept in Recommended (unchanged). |
| Bingr (re-probe) | `bingr.st/watch/...` preload master (`img.rousav.tech`) | Local: watch 200, master 200, segment 206. **Fly: watch HTTP 403 Cloudflare challenge ("Just a moment...") on Dune: Part Two.** | Not added — dead from Fly egress, same as 2026-12-13. Do not re-add without fresh Fly evidence. |
| MeowTV (re-probe) | `api.meowtv.ru/streams/ticket` + XOR-decrypted list | Both environments: ticket/list HTTP 200, per-language streams (Hindi/English/Bengali/Telugu). The signed master URL embeds the minting IP (`170.239.98.177`): local master 200 + segment 206, **Fly master 404** (identical signed URL, IP-bound). | Not added — playback is bound to the minting client's IP. |
| Cno (re-probe) | `beta.cno.to/screen/master/...` with `x-anitv-peek` headers (sister flow) | Both environments: master 200 (2160p), variant 200. Segment CDNs (`v.starlantern.top`): local segment 206 `video/iso.segment`, **Fly segment 403 HTML**. No declared audio tracks in the master. | Not added — segments dead from Fly egress, same as 2026-12-13. |

Vumeto was not re-probed: the 2026-12-13 verdict (slow 2.4–7.2 s, flaky,
play4u sub-source duplicate) stands. Probe note: Avatar's IMDb id is
`tt0499549` (TMDB movie 19995); probing with `tt0499548` resolves to a
different TMDB title and misses every TMDB-keyed provider — no code change.

## Internet hunt probes (2026-12-14, this machine + Fly ord)

FMHY `/video`, GitHub ecosystems (AIOStreams presets, NuvioStreamsAddon
provider code, WebStreamr, Sootio, CloudStream extension lists), Cinezo
player sources, and clone-family searches. Survivors were probe-verified
locally and from Fly (`flyctl ssh` node probes) before any decision.

| Provider | Endpoint | Result | Action |
|---|---|---|---|
| Punkflix (`punkflix`) | `punkflix.net/movie/{tmdb}.json`, `/tv/{id}/{s}/{e}.json` (needs `Origin/Referer: player.cinezo.live/embed/...`) -> signed `media.punkflix.net` HLS; media CDN only serves with the Cinezo embed Referer | Local 10/11 titles (only Jawan 404) at ~0.5 s per resolve (API+master+segment), up to 3840x2160; **Fly identical: 10/11, 266-687 ms per title (API+master+segment), segments HTTP 206**. Declared audio: English+Hindi on Dune: Part Two/Inception/Interstellar, English on KGF 2/Stranger Things, single und track elsewhere. | **Added as Recommended 2026-12-14.** Distinct own CDN; fastest embed measured. |
| Moonflix (`moonflix.website` API) | `moon2377-001-site1.itempurl.com/api/stream?tmdb=...` -> `img.rousav.tech` master | API 200 locally; master 200 (English+Hindi, 1080/720/480). Variant playlists (`tiles.m3u8`, `video_720p.m3u8`) return 403 without `?api_key=` appended and 200 with it; segments 206 either way. Standard players resolve variants relative to the master URL and drop the query, so playback fails after the master. | Not added — master reachable but variant playback broken for direct emission. |
| Flikhub / Yenime proxies (Cinezo sources) | `proxy1.flikhub.net/movie?id=...&sources=berlin|sadie`, `proxy.yenime.net/...sources=zendaya` | Verified 200 earlier the same day from a research client; from this client both return nginx 403 even with player cookies and browser headers (local). | Not added — gated/rate-limited from here; Punkflix (same Cinezo source family, direct CDN) added instead. |
| VixSrc (re-probe) | `vixsrc.to/movie/{tmdb}` -> `window.masterPlaylist` token flow | Local **and Fly**: HTTP 403 Cloudflare challenge ("Just a moment..."), no token page. | Not added — rejection from the imported list stands with fresh evidence. |
| MP4Hydra (re-probe) | `mp4hydra.org/info2?v=8` multipart API (Nuvio flow) | Domain serves a "Back soon" maintenance page; API POST returns HTML, no playlist. | Not added — dead, as previously listed. |
| MoviesMod (re-probe) | `moviesmod.build` (Nuvio fallback domain) | DNS does not resolve. The `moviesmod.free` domain was already rejected 2026-12-03 (ad shorteners only). | Not added. |
| HDPlay4u (`hdplay4u.tv`) | Same sealed `pa!~` IMDb flow as Play4u (`__PA_PLAY__` JSON) | Unsealed Dune: Part Two URL is byte-identical to play4u.org's (`furiosamedia.vip/range/WBi4...`); Inception 404 on both. Same backend/catalogue. | Not added — duplicate of `play4u`. |
| Filmyzilla (`filmyzilla97.com`) | `/movie/{id}/...` -> `/server/{id}/...-{480p|720p|1080p}.html` -> `/verified/{code}/server_N/` -> 302 chain to `workers.dev` MKV | Movie/server pages parse cleanly; redirect chain reaches the workers.dev MKV (HEAD 500, GET bytes verified by research probe). No working site search found (GET/POST search URLs return the homepage); host became DNS-unreachable mid-probe. | Not added — no title-discovery mechanism; revisit only with a working search endpoint. |
| 9xflix / Indishare | Post anchors -> `fs1.indishare.info` token POSTs -> presigned R2 MKV | Full chain verified by research probe (range 206 `video/x-matroska`). WordPress scrape into the same direct-file family as Vegamovies/HdHub. | Not ported — duplicate scrape type already covered twice in Recommended; token chain is high-maintenance. |
| FMHY Dedicated-Server new names | fli.cx, ee3.me, rips.cc, pressplayz.top, arc018.stream, streamingunity.day, azmovies.to, flixtrz.com, abibli.com, filmo.to, onionplay.ae, m4uhd.vip, fsharetv.co | Login walls (ee3/rips), Turnstile (azmovies/onionplay), bot-wall beyond homepage (fli.cx), 403 (filmo), no standard catalogue titles (abibli), legacy embeds (m4uhd/arc018); no static TMDB->HLS flow found. Velarium (sealed+Turnstile), Catflix/Dulo (cap token), Willow (Turnstile), MilkBox (backend unconfigured) have clean API shapes but are gated today. Screenscape/NontonGo/CineSrc/PvrPlay/02MovieDownloader/AnyEmbed are aggregators over excluded backends or challenge/token-gated. | None added. |

## GDFlix backend hunt (2026-12-14, this machine + Fly ord)

Sister-repo `GatewayKit` gdflix flow ported and re-probed live: post ->
fastdlserver entry (redirects to the `new11.gdflix.io/file/...` page) ->
mirror anchors -> Google `video-downloads` link wins if embedded, else
busycdn/instadl mirrors unwrapped with a Range request (`?url=` redirect
target extraction). Drivebot mirrors are unreachable from both egresses.
The gdflix `/cflare/` route needs a JS POST token flow; the busycdn unwrap
already yields the same Google final, so it is not implemented.

| Provider | Endpoint | Result | Action |
|---|---|---|---|
| BollyFlix (`bollyflix`) | `new1.bollyflix.tours/search/{title}/page/1/` -> post quality blocks -> fastdlserver/gdflix mirrors -> unwrapped Google finals (TV: fxlinks index -> per-episode fastdlserver links) | Local (10 s budget): Inception 3 streams (1080p Hindi+English), Dune: Part Two 3 (incl. 2160p), RRR 2 (Hindi+Telugu), GOT S01E01/S01E05 correct-episode finals via fxlinks tags (direct-provider timing). Via the server at 10 s: movies 3 streams, TV 0 (meta wait + fxlinks hop + slow busycdn unwraps exceed the effective budget). Google finals stream (curl: 200, ~1.7 MB/s from here; Range ignored by Drive). **Fly (extraction probe): search/post 200, both probed blocks resolve to Google finals; slowest block 9.8 s sequential in the probe.** At the default 5 s budget movies settle only sometimes (deadline-aware partial returns). | **Added as opt-in 2026-12-14** (not Recommended: slow WP chain, TV marginal, catalogue overlaps HdHub/Vegamovies). Best working GDFlix-backend provider found; Vegamovies also resolves gdflix gateways when its posts carry them. Supersedes the 2026-12-03 "final files unusable" note for Bollyflix. |

## Egress proxy probes (2026-12-17, this machine + Fly ord + cloud VMs)

The `vegamovies` vcloud gateway chain is blocked from datacenter egress but
works from residential IPs, so production traffic to `vcloud.*` goes through
an authenticated HTTP CONNECT proxy (`EGRESS_PROXY_URL` +
`EGRESS_PROXY_HOSTS=vcloud.*`; all other traffic stays direct).

| Egress | Test | Result | Action |
|---|---|---|---|
| Fly machine direct; GCP VMs (us-central1 x2, us-east1 x1) | `curl https://vcloud.my/` from the host | HTTP 403 from Fly egress and from all 3 GCP IPs; residential IP returns HTTP 200 for the same URL | GCP rejected as proxy hosts. Fly direct egress unusable for this gateway. |
| Home residential PC via ngrok TCP tunnel | Same curl through the tunnel; production `EGRESS_PROXY_URL` pointed at it | HTTP 200; production Vegamovies resolves worked through it | Used as interim production egress; watcher disabled 2026-12-17 after the Oracle host verified (autostart renamed `.disabled`, processes stopped). |
| Oracle Mumbai VM (`VM.Standard.E2.1.Micro`, public IP `80.225.252.235`) | Root cause first: the Aug-2026 instance was unreachable on both its original OS and a fresh rebuild (SSH TCP timeout, cloud agent never reported). API check showed the VCN route table had zero rules (`route-rules: []`) and no Internet Gateway existed. Fresh-instance launches in AD-1 failed all day with "Out of capacity" (both E2.1.Micro and A1.Flex), so the existing VM was rebuilt instead (no new host needed). After creating the IGW + `0.0.0.0/0` route and rebuilding Ubuntu 24.04: VM curl HTTP 200; PC via proxy HTTP 200; Fly machine via proxy HTTP 200; app resolver inside the Fly machine: Inception -> Vcloud(FSLv2) 1080p+720p in 3.9 s | **Adopted as production egress 2026-12-17.** Authenticated proxy on TCP 3128 (systemd Node service; VCN security list + guest iptables; reboot persistence verified; unauthenticated/wrong-password requests refused). Watch-out: Always Free idle reclamation (CPU/network <20% over 7 days) — proxy traffic is light, monitor. |

## Local probes (2026-12-31, this machine)

| Provider | Endpoint / sample | Result | Action |
|---|---|---|---|
| VidNext (`vidnext`, added) | `vidnext.pro/{movie\|tv}/{tmdb}[/{s}/{e}]` → `<meta name=vp>` pass → `/api/stream/v1/...` (`x-player-key` + `x-play-pass`) → AES-256-GCM `sources[0].link` → signed HLS master on `*.cdn` | Local + **Fly ord (2026-12-31)**: GOT S1E1/Avatar/RRR/Jawan/Dune2/Interstellar/Inception/JohnWick/Endgame/ST all 200; resolve ~0.7–2.1 s local warm, **282–354 ms on Fly**; masters 720/1080 (Avatar 1916x1078), AES-128 key 200, segments 206 `video/MP2T` (GOT 348/348 decrypted TS packets; ffprobe 1080p H.264+AAC). Master Referer `https://vidnext.pro/` enforced; token `e=43200`, not IP-bound. No `#EXT-X-MEDIA` audio tracks → language left undeclared (no guessing); subtitle API files 403 so subs not emitted. Default source clean-misses some titles (Breaking Bad 1396, AoT 1429 → 404) — cheap fast miss; alt source `r6kd` is 360p (dropped), `m2vt/f3xr` 502. PressPlayZ (`pressplayz.top`) is only the catalogue/embed UI that defaults to this server; its own `/api/*` has no resolver. Player key + GCM key are two 64-hex constants in the hashed bundle; provider re-extracts them from `/assets/index-*.js` once on auth/decrypt failure. | **Added as opt-in 2026-12-31** (`vidnext`, very-fast). Not added to Recommended yet: single-session Fly evidence is strong but reliability/key-rotation over the twice-daily window is unproven; promote after scheduled checks. Supersedes the 2026-12-13 "no static TMDB→HLS API" FMHY note for this backend. |
| NEPU (`nepu.io` / `.is` / `.app` / `.us` / IDN `nepu.移动`) | Origin HTML + `/ajax/embed` + `/ajax/hlskey`; `nepucdn.com/cache/*.m3u8`; status `rar.to` | Entire origin behind Cloudflare Turnstile **managed** challenge (`cf-mitigated: challenge`, 403) on every route incl. `/ajax/*`; headless Chrome 158 (20 s virtual-time) stays on the challenge; no unprotected API/player host (`api/stream/player/cdn.nepu.*` NXDOMAIN). No TMDB/IMDB-keyed API: title search + CSRF `_TOKEN` + internal numeric post IDs. First-party playback is per-session encrypted relay HLS (`/_nepu_hls/...`, `/ajax/hlskey` AES-GCM key exchange, rewritten manifests, localhost segment proxy + `cf_clearance`); other embeds are the rejected dood/filemoon/vidmoly/vidhide/voe/streamtape family. Old media CDN `nepucdn.com` returns 404 body `Gone`; `a/b.nepu.io` NXDOMAIN; relay `vr-cdn.com` SERVFAIL; status domain `rar.to` 301s to google.in. Canonical public resolver (`salmanbappi/sb-extensions-source`, v1178, commits through 2026-12-29) confirms the same flow and its latest fix removes the CF interceptor so the app handles the dialog itself. | **Not added.** Re-probe only if an unprotected TMDB-keyed JSON host with direct ≥720p media appears; cookie/key-exchange/segment-proxy flows do not fit the addon's direct-stream model. |
| Meowly + upstreams (`meowly.qzz.io`, repo `utkarshgupta188/meowly`) | Meowly is a Next.js TMDB browser + 12 hard-coded iframe embeds; its only `/api` routes are stats heartbeats and an image proxy — no stream resolver. Upstreams probed 2026-12-31. | **Not added.** VidZee new API (`core.vidzee.wtf/streams/...?s=dcloud` → base64 ciphertext decrypted by the player's WASM module → `cdn2.ngcloud.app` flat media playlist → `doomsday.mom` TS) was byte-verified locally on Avatar/GOT/RRR (segments 206, real frames; passes `probe.verifyPlayable` ~1.5 s), but: Fly/datacenter egress untested on CF-fronted API+CDN (vidy/bingr precedent), WASM hash rotates with deploys, no height/audio metadata (flat playlist makes `parseHlsMaster` return a bogus ~449), short-lived cross-host Referer-gated URLs, only the `dcloud` server works (`peak` 502). VidNest/promox (`promox.vidnest.fun/flixhq/...` AES-GCM `{v:2,n,d}` → workers.dev master, verified 1080p during a warm window) is **unstable**: spaced diverse-title run 1/5 (others 502 after 2–22 s), then 0/6 Avatar (all 502); 9/12 sibling routers 502 — do not add until cold success is high and re-probed from Fly. PrimeSrc `/api/v1/l` behind Turnstile; Vidy owner-removed + Fly 403 unchanged; Filmu/Vidly = existing bingr rousav backend; Vidrock already integrated; Vidfast/VidSrc PM/SU/2Embed/AutoEmbed/VidNest.in dead/parked/CF/ad-maze. | Research recorded 2026-12-31; revisit VidZee only after a Fly probe + stable decryptor strategy, and VidNest after an uptime re-probe. Artifacts `meowly-*` in temp. |
| TungTube / Kinora (`media.tung.download`, `kinora.lol`) | Tung: `/api/pass` (cookie `tt_js=1` → `{p}` + `tt_bp`) → `/api/streams/{movie\|tv}/{tmdb}[?season&episode]` → POST `/api/play` (info_hash/magnet) → `v.tung.download/v/<token>/<file>.mkv` + `/api/tracks/<token>`. Kinora: `/api/search` + `/api/title` only; media comes from 14 external embeds in `/static/servers.json` (vidlink/vidrock/videasy/vidy/vidfast/vidzee/vidsrc/vidup/vidcore/vidnest/vixsrc/primesrc/1embed/atlantic). | **TungTube addable but not added now:** TMDB-keyed, real bytes verified (Avatar 4.2 GB 1080p ITA+ENG AC3, GOT 2.86 GB 1080p ENG, AoT 606 MB 1080p AAC; EBML magic + ffprobe; Range 206 on plain nginx CDN, no headers). Cost: requires current-Chrome UA (≤131 rejected) + Sec-CH-UA + pass/cookie; cached resolve ~3–6 s (pass 0.5–2, streams 0.4–3.6, play 0.4–2.1, tracks 0.4–1.4), one cold title raced 16.6 s; uncached torrents return `preparing` for minutes and per-IP daily limits exist; direct files are MKV/AC3 (web/Safari weak; an fMP4 HLS remux exists but first segment takes 6–13 s). Fly/datacenter egress unverified. **Kinora not addable as a source** (embed aggregator; its servers.json is a lead list). | Research recorded 2026-12-31; implement only if owner wants a slower multi-audio MKV source and after a Fly probe. Reusable flow/probes in temp `tung-*` artifacts. |
| Atlantic (`atlantic`, removed) | `stream.hls.lol/mbox` tracks on `atlantic.st/edge-b4f7c2e9/official/<md5>.mp4`; Avatar / Dune: Part Two / GOT S1E1 / BB S1E1, all qualities and languages | Every track URL serves the **identical** 15,550,286-byte MP4 (bogus all-zero md5 filename serves it too; non-hash filename 404s). Full download + ffprobe: 1920x1080, duration 00:30:00.08, 69 kb/s total; extracted frames at 5s and 900s are the same still image ("Unauthorized streaming is not allowed..."). Identical moov/size/hash across titles; header variants (none / UA / Referer / Origin / browser Sec-Fetch / API cookies / ExoPlayer / VLC), `server=` and other mbox params all return the same placeholder. The sister repo's resolver uses the same mbox flow; the official site player fetches sources through an obfuscated signed flow (its JS bundle has no plain mbox/track endpoint; the mbox API's CORS allow-headers list `X-PS-Sig`/`X-TK-Key`), with no authorized third-party-client path found. | **Removed fully** (provider module, registry entries in `providers/index.js` and `index.js`, frontend list, tests) at the owner's request after this probe. Do not re-add without fresh evidence that track URLs serve the actual title content (distinct per-title files verified by size/frame) to a plain addon client. |

## Local probes (2026-12-29, this machine)

| Provider | Endpoint / sample | Result | Action |
|---|---|---|---|
| Bollyflix (`bollyflix`) | `new1.bollyflix.tours`, `bollyflix.deal` (configured) vs `new.bollyflix.ng` (live) | Configured bases DNS ENOTFOUND (status 0). `new.bollyflix.ng` search returns 200 with matching posts; post links resolve to `dl.fastdlserver.site` -> `new12.gdflix.io` file/cflare pages. `cloud-dl.*.workers.dev` mirror on the cflare page returned JSON `{"Note":"File ID Empty"}` (not media); other mirrors were drivebot (unreachable) / goflix-multiup third-party hosts. | Base updated to `https://new.bollyflix.ng`. Downstream playable finals remain upstream/mirror dependent. |
| NetMirror (`netmirror`) | `net78.cc` (configured), `netmirror.app` discovery, `net11.cc` | `net78.cc` dead (status 0). Official `netmirror.app` links to `net11.cc`. `net11.cc` returns Cloudflare challenge (`403 Just a moment...`) for watch/API paths from this client. | Base updated to `https://net11.cc` (current domain). Still blocked by CF challenge from this client. |
| MovieBox (`moviebox`) | `h5-api.aoneroom.com` web search/download/play; `api6/5/4.aoneroom.com` mobile bootstrap | Web API alive (token+search HTTP 200) but download/play returned only a 23s/824KB notice preview (`macdn.aoneroom.com/other/...`, resolution 0, duration 23) for Avatar / Dune: Part One / Breaking Bad. Mobile hosts DNS-resolve but requests failed at transport (status 0) from this machine. | No code fix; web endpoint is preview-only upstream and mobile egress unreachable from here. Re-probe mobile path before changing. |
| VidLink (`vidlink`) | `vidlink.pro/api/b/...` native token flow (`multiLang=1`) | GOT S1E1 and Breaking Bad S1E1 returned only 360p/480p qualities (below 720p floor). Avatar returned 720p/1080p entries but all URLs were landing pages (`ailok.pe/info/...`), correctly rejected by verification. | No code fix; provider correctly drops sub-720p and unplayable landing URLs. Upstream quality degradation. |
| Toonix (`toonix`) | `toonix.bond/search?q=...` | Domain up (200) but search endpoint returns Cloudflare challenge (`403 Just a moment...`). | No code fix; upstream CF challenge blocks search. |
| AllAnime (`allanime`) | `aln.youtube-anime.com` direct media links | Media CDN links return HTTP 403 `text/html` (Cloudflare). Matches prior history. | No code fix. |
| HiAnime (`hianime`) | Local anime probe (Your Name / Spirited Away / AOT S1E1 / Demon Slayer S1E1) | 7 streams across 4 titles locally (~5.2s avg). Prior history still applies: dead from Fly egress / dramahot CDN blocked by Cloudflare on datacenter egress. | No code change; local/residential-only status unchanged. |

## Local probes + fixes (2026-12-18, this machine)

Full-set local probe via `test/probe-local.js` / `test/probe-all.js` (4-title
set: Avatar, Dune: Part Two, GOT S1E1, Breaking Bad S1E1; 8-12 s budgets).
Baseline `test-probe-all.log` captured pre-fix. Fixes below were probed after
the change; unit suite 248 passed / 0 failed.

| Provider | Endpoint / change | Result | Action |
|---|---|---|---|
| Play4u (`play4u`) | Sealed `k` payload decoder added: `v:2` proof-of-work nonce (SHA-256, single-block fast path) + SHA-256 counter keystream unseal + JSON patch apply; legacy `pa!~` seal kept as fallback. | Local 4/4 (740-987 ms, 1080p; declared audio Hindi+English+Tamil+Telugu+Kannada+Bengali+Marathi on Dune 2 / GOT). Pre-fix the sealed payloads yielded 0 streams. | Fix kept; Recommended status stands (2026-12-14 evidence unaffected by the decoder change). |
| Bingr (`bingr`) | New provider: watch page preload -> `api.rousav.tech` master HLS (`masterUrls`, `subtitleTracks`, `watchUrl`). | Local: GOT 1 (1132 ms, 1080p multi-audio), BB 1 (626 ms); movies 0 at 5-6 s budgets this session (earlier same-day run was 4/4 ~815 ms - flaky/slow on movies). Fly egress still 403 Cloudflare on watch pages (2026-12-13/14 evidence stands; no fresh Fly probe this session). | **Added as opt-in** (registry, UI, tests). Not Recommended: movies flaky locally, Fly block unverified as fixed. Re-check Fly before any promotion. |
| LEMovie (`lemovie`) | Direct `playlist-linode/{movie\|tv}/.../master.m3u8` requested first (2.5 s budget); embed-page parse kept as fallback. | Direct masters verified 200 `application/vnd.apple.mpegurl` ~0.09-0.12 s with/without referer. Local 4/4: Avatar 1080p 848 ms, Dune 2 237 ms, GOT 232 ms, BB 241 ms (was 2-page scrape before). | Fix kept; Recommended stands. |
| MoviesDrive (`moviesdrive`) | Chain extended: `search-recover.php?from_ac=...&q=...` anchors now go through the JSON API (`?api=search&q=<decoded>&page=1&from_ac=<token>`) and take hubcloud drive URLs from hits (height/size matched); direct `hubcloud.*/drive/<id>` anchors supported; card labels cleaned (`Download `, `[18+]`); group slice 3 -> 8. | Local: Avatar 3 (1440p/1080p/720p pixeldrain.dev, sizes verified), Dune 2 1 (720p R2, HTTP 206). GOT/BB 0: archive pages fetch fine and episode headings match, but every hubcloud hit resolves to `*.workers.dev` URLs returning 403 "download quota exceeded" (Google Drive quota; `usableFile` also filters workers.dev). gdflix alternative redirects to `new12.gdflix.io` 429 Cloudflare. | Fix kept (opt-in). GOT/BB block is upstream quota, not code - do not "fix" again without fresh evidence. |
| MovieBox (`moviebox`) | `combinedSubjects` merges season ranges across web/mobile rows. Follow-up fix (same day): the signed mobile POST was sent over HTTP/2 and rejected with `407 Signature invalid` on every title (HTTP/1.1 returns 200 for the identical signed request) - mobile POSTs now go HTTP/1.1 first with HTTP/2 as fallback only; the mobile catalogue fallback now also runs for TV when web search has no exact match, and mobile-only refs may use the web detail/play endpoints. | Local after fix: Avatar 5, BB S1E1 3, **GOT S1E1 2 (720p Hindi, 1897 ms) - fixed** (mobile search returns the exact GOT subjects the web search never surfaces). Dune: Part Two still 0, now with precise evidence: mobile search finds the exact subjects, but every rung upstream is 360p/480p only (web download/play and mobile detectors agree; Hindi subject exposes none) - correctly dropped by the 720p floor, not a chain bug. Production MovieBox-only config re-verified live for Avatar/BB before the fix. Mobile search direct probe (HTTP/1.1): Avatar/Dune/GOT all return exact subjects in ~0.5 s. | Fix kept (opt-in). Do not chase Dune 2 again without fresh evidence of HD rungs upstream. |
| VidRift (`vidrift`) | Embed page now sent with `Sec-Fetch-Dest: iframe` (+ mode/site): without it Cloudflare returns 403 "Embed this page in an iframe." (curl: 200/42 KB with, 403/9 B without). | Post-fix probes still flaky from this IP (Avatar 1 then 0, BB 1, Dune/GOT 0-5 across runs; heavy same-day probing likely rate-limits). Spaced final run (15 s gaps, 12 s budget): Avatar 1 (720p Multi, 1278 ms), GOT 1 (720p Multi, 1043 ms), Dune 2 0, BB 0. Recommended status kept: live on 2026-12-13 spot-check and the header fix is strictly better. | Fix kept. Watch for continued flakiness; demote only with Fly-side evidence. |
| Toonix (`toonix`) | Search pick now filters cards to the requested media type (movie vs show) before scoring, and falls back to the short title (`Demon Slayer: Kimetsu no Yaiba` -> `Demon Slayer`) when the full title 404s/misses; queries run sequentially with deadline checks. | Local 4/4 (was 1/2/0/0): Your Name 1, Spirited Away 2, AoT S1E1 2, Demon Slayer S1E1 2 (all 1080p, 2.6-4.2 s). Upstream rate-limits bursts (HTTP 429 on rapid repeats). | Fix kept; Recommended stands. |
| AnimeWorld (`animeworld`) | Same short-title search fallback as Toonix. | Local 4/4 (was 1/1/1/0): Your Name 1, Spirited Away 1, AoT 1, Demon Slayer 1 (1080p multi-audio, 2.3-4.7 s). | Fix kept; Recommended stands. |
| AllAnime (`allanime`) | Re-probed unchanged. | 0/4: GraphQL resolves shows/eps, but `aln.youtube-anime.com` direct media 403s and the embed fallback hits captcha/rate limits (matches prior history). | Not added - exclusion stands. |
| HiAnime (`hianime`) | Re-probed unchanged locally; probed from Fly in the egress audit. | Local (residential) 4/4 (Your Name 2, Spirited Away 1, AoT 1, Demon Slayer 2; 1080p via hls.dramahot.top, 2.7-3.4 s). From Fly: search/episode/servers/embed all OK, final dramahot master HTTP 403 Cloudflare - direct and via the Oracle proxy alike; production status down, single-provider resolve 0 streams. | **Demoted from Recommended 2026-12-18** (owner-approved): dead from production egress, works locally/residentially; stays opt-in. Re-promote only with fresh Fly-egress evidence. |
| HdHub / VidRock | Re-probed after the baseline log showed 0s. | Baseline 0-stream results were transient upstream behavior. HdHub 4/4 (GOT via `/resolve/cj/tmdb/...` 1939 ms; BB R2 669 ms). VidRock 4/4 (1278-2560 ms; 4K/1080p/720p, AES-GCM decoded entries). | Both Recommended; no change. |
| Vegamovies / BikiniFlix / Punkflix / VidLink | Re-probed unchanged. | Vegamovies 4/4 (7/9/2/2 streams, 1-4.9 s, via residential egress). BikiniFlix 4/4 very fast (62-145 ms). Punkflix 4/4 (556-656 ms). VidLink TV only (GOT 3, BB 2; movies 0 by design - landing-page junk dropped per 2026-12-14). | All Recommended; no change. |
| NetMirror / Hub4k / BollyFlix | Re-probed; Hub4k extraction fixed (below). | NetMirror 3/4 but slow (Avatar 7.2 s, BB 4.4 s). Dune 2 traced: embed API returns `ok:true, mode:"none", noSource:true`, variants=0 - correctly 0, title not mirrored. Hub4k was 1/4 (Dune 2 only) before the extraction fix. BollyFlix Dune 2 1 at 8.4 s (slow WP chain as documented; 0/4 at 8 s budgets in the audit re-probe). | All stay opt-in: none meets the fast+reliable bar for Recommended. |
| Hub4k (`hub4k`) episode extraction | `hub4kItems` only searched for episode entries inside `download-item` blocks; series posts now place per-episode entries in `season-item` containers, so TV episodes matched nothing (GOT post: 25 season-pack items, 0 episode matches). Parser now also scans episode blocks anywhere in the post (deduped by title+gateway) and falls back to release-title languages when episode badges carry none. | GOT post now yields 386 items / 5 S1E01 matches with declared languages (Hindi/Tamil/Telugu/Kannada/English). Live resolve still 0 today for Avatar+GOT: every final worker returns Google Drive `403 downloadQuotaExceeded` (one `404 File not found`) - upstream quota, same family as the MoviesDrive block. Unit test added; suite 251 passed. | Fix kept (opt-in). Extraction was a real dropped step; playback remains quota-bound upstream. |
| HdHub / MoviesDrive / Bingr (audit re-probe) | Traced fresh misses. | HdHub GOT works (2 streams via resolve ladder); BB S1E1 returned 7 candidates but the signed R2 URL answered `ExpiredRequest` at probe time (worked earlier the same day; production status live) - upstream signature staleness/variance. MoviesDrive Avatar: `search-recover.php?api=search` now hangs (curl: no response in 25 s; provider's 4 s cap returns null) after working earlier the same day - upstream outage/rate-limit, archive/direct paths unchanged. Bingr direct resolve: Avatar+Dune 1 stream each locally (~0.3-0.9 s); Fly status still down (watch-page 403 egress class). | No code change for these three; evidence recorded so they are not re-chased without fresh probes. |
| Audit round 2 (HdHub BB / VidRift / BollyFlix / MoviesDrive groups) | Traced remaining misses. | HdHub BB: fresh refetch mints the same already-expired R2 signature (`ExpiredRequest` immediately, `X-Amz-Expires=18000`); the manifest's `hubcloud.mov/re/gpdl.php` token links redirect to Google finals that currently answer 429 - unwrapping them would still be dropped by verification, so no change. VidRift from this IP now returns empty embed pages (worked earlier the same day; production status live from Fly) - local IP rate-limit after heavy probing. BollyFlix: primary search hangs >30 s (curl 000), fallback domain 302s with no hits; at a 30 s budget Avatar still 0 in ~8 s - upstream outage today (worked for Dune earlier the same day; production single-provider resolve from Fly returned Dune 1 stream in 5.5 s). MoviesDrive Avatar post: all 8 groups are `search-recover` (no archive/direct fallback exists in the post), so the recover hang means 0 until upstream recovers; from Fly the same resolve returns 3 Pixeldrain streams - the hang is local-IP only. | No code change; all four are upstream/egress states at probe time, recorded to avoid re-chasing. |
| Wide hunt, ~50 providers (fast/seekable/multi-lang, 2026-12-18) | Pool: the 19 in-project providers + 15 sister-registry extras (vidbolt, vidy, tooniboy, gdmirror, vidly, atlantic, vumeto, cno, meowtv, multimovies, hindmoviez, 7movies, animedekho, netnaija, multinime) + 11 Nuvio extras (MP4Hydra, Showbox, VidZee, dramadrip, hdrezkas, moviesmod, soapertv, topmovies, uhdmovies, vixsrc, myflixer) + 15 embed hosts (insertunit, vidout, vsembed, streamvault, ythd, cinesrc, vidup, vidnest, vidfast, filmu, vidsrc.xyz, multiembed, videasy, moviesapi, autoembed). Probed live today (summarized output, spaced requests). | **InsertUnit** (`api.insertunit.ws/embed/imdb/{id}[?season&episode]`): the best new find - page 200 in ~0.9 s with a direct HLS master; 4/4 titles verified master 200 -> variant -> segment Range 206 `video/mp2t` (seekable); declared audio Russian+English only; masters top out at 720p (Dune 716p, below the floor). **GD Mirror**: partial verify (Dune/BB 1080p Hindi+English seekable, Avatar/GOT first slugs failed, chains 15-24 s, flaky mirrors; owner-removed 2026-12-13). **Showbox** (`febapi.nuvioapp.space` TMDB API): host does not resolve (DNS fail) - unverifiable. **SoaperTV**: `soaper.cc` 302 -> `ww17.soaper.cc`, movie page 12.6 s, iframe-only, no direct streams. **VidZee**: API 404 on every server (dead). **Atlantic**: 403 on all titles (also a MovieBox mirror). **VidNest / VidFast / Fillu / VsEmbed / YTHD / CineSrc / VidUp / Tooniboy / AnimeDekho / MultiNime**: pages 200 in <1.5 s but JS shells with no direct stream urls in the initial HTML (API reverse-engineering needed; unverified). **VidSrc.xyz / Videasy / MoviesApi / AutoEmbed**: failed (timeout/connection). **MultiEmbed**: 403. Prior verdicts stand for VidBolt (403), Vidy (Fly 403), Vidly (rousav duplicate), Vumeto (slow), Cno (segment 403), MeowTV (IP-bound), MultiMovies (duplicate), HindMoviez (slow Google), 7Movies (same backend as hdhub/hub4k), NetNaija (same aoneroom as moviebox), MP4Hydra/MoviesMod (dead), HdrEzkas/DramaDrip/TopMovies (slow drive-seed scrapes), UHDMovies (sparse), VixSrc (403), MyFlixer (extractor only). | Atlantic (`atlantic`) re-add attempt (2026-12-18) | Previously removed 2026-12-04 (owner-reported HTTP 429) and later probed as 403 (MovieBox-backend mirror). Fresh re-probe (2026-12-18): browser-evaluate returned 200 for 4/4 titles with direct MP4 tracks and explicit quality/lang/codec (Avatar 1080p Original+Hindi+Tamil+Telugu; Dune 2 1080p Hindi+Bengali+Tamil+Telugu; GOT S1E1 1080p Original+Hindi; BB S1E1 1080p Original+Hindi). Node local probe was flaky: first requests returned 200 in 0.3-0.7 s with browser-like headers, later requests returned Cloudflare 403 (0-byte) and the CDN returned 429 when hammered. | Implemented as a TMDB-keyed JSON provider (`src/indstream/providers/atlantic.js`) and InsertUnit removed per owner request. Kept opt-in (not in Recommended) because the source is Cloudflare/rate-limit flaky from Node egress (403/429 observed) — needs fresh Fly production evidence before promotion or default use. |
| **Selected 2** (both opt-in, no Recommended promotion): **InsertUnit** - only new host with verified seekable direct HLS across all probes; caveats 720p cap + RU/EN audio. **GD Mirror** - the only verified 1080p Hindi+English candidate, but returns only with the owner's decision on the prior removal and fresh Fly evidence. Nothing else met the fast+seekable+multi-lang bar; Showbox stays a lead if its API host returns. **Owner rejection (same day): GD Mirror is slow in seeking/loading** - a draft provider was written and then removed; do not re-add without new evidence of fast seeking. |
| InsertUnit (`insertunit`) implementation | New provider `src/indstream/providers/insertunit.js`: IMDb-keyed embed page (`/embed/imdb/{id}[?season&episode]`), extracts `.m3u8` masters (entity-unescaped, deduped), probes up to 6 masters in parallel (4 at a time) and emits the highest verified master with parsed height and declared languages. | Fly egress returns HTTP 410 on every page (movie and TV); through the Oracle egress proxy the same page returns 200 with masters - so production needs `api.insertunit.ws`, `interkh.com`, `*.interkh.com` in `EGRESS_PROXY_HOSTS` (validated in-machine). Local probe 4/4 titles at 720p, RU+EN, seekable segments (206). Unit tests added; suite 253 passed. | Added as opt-in (720p cap, no Hindi audio, no 4K). Not Recommended. |
| New-provider hunt (fast/seekable/multi-lang, 2026-12-18) | Atlantic `stream.hls.lol/mbox` (TMDB JSON API): HTTP 403 on all probe titles from here (owner-removed Dec for 429s; also a MovieBox-backend mirror). VidZee (`player.vidzee.wtf/api/server?id=&sr=`): HTTP 404 on every server/title - route dead (source code is from an archived repo). GD Mirror (`streams.theneozen.com` API + `pro.theneozen.com` helper/mirrors): API fast (0.2-1.2 s, TMDB-keyed, Hindi+English filenames); Dune 2 and BB S1E1 verified seekable 1080p Hindi+English HLS (master -> child -> segment Range 206 `video/MP2T`), but Avatar's first slug returned zero mirrors, GOT's first slug yielded no HLS, mirror pages are flaky (hanerix timeouts) and full chains took ~15-24 s sequential - not the fast class, and it was owner-removed 2026-12-13 (Fly 0 streams; movies ad-only then). VidNest/VidFast/Fillu embed pages: HTTP 200 <1.4 s JS shells with no direct streams in initial HTML (API reverse-engineering still needed; unverified). | None added. GD Mirror is the only verified-seekable candidate and stays out without fresh Fly evidence + owner decision (prior removal stands); Atlantic/VidZee dead at probe time. |
| Fly egress proxy expansion (validated in-machine) | Production single-provider resolves + `flyctl ssh` probes inside the Fly machine. AnimeWorld search from Fly: HTTP 403 (Cloudflare) in ~0.2 s. HiAnime: search/episode/servers/embed all OK from Fly, final `hls.dramahot.top` master 403 - direct **and** via the Oracle proxy. AllAnime: still 0 via proxy. Bingr watch: 403 direct class. | With `EGRESS_PROXY_HOSTS` extended in a child process (`vcloud.*,watchanimeworld.one,bingr.st,api.rousav.tech,img.rousav.tech`): AnimeWorld Your Name -> 1 stream (1080p, 3.3 s); Bingr Avatar -> 1 stream (1080p, 4.4 s). Dramahot and AllAnime CDNs stay 403 via Oracle too (datacenter-wide block; residential works). | Adopt the extended proxy hosts in production (secret update). HiAnime remains dead from production egress despite working locally - Recommended demotion is an owner call. AllAnime unchanged (out). |

## Production probe + Recommended update (2026-12-19, Fly ord + this machine)

| Provider / change | Endpoint / sample | Result | Action |
|---|---|---|---|
| Bingr (`bingr`, re-check) | `bingr.st/watch/{movie\|tv}/...` master HLS via rousav (production egress-proxy hosts already in place) | Fresh Fly single-provider probe (7s, 4 titles): Avatar 1 (3093 ms), Dune 2 1 (1651 ms), GOT S1E1 1 (1610 ms), BB S1E1 1 (1678 ms). 6-title Fly probe: 5/6 titles, 5 streams, avg 1978 ms (miss AOT). Fly status snapshot: live, 4 streams, 3185 ms. | **Promoted to Recommended** (fresh Fly evidence; earlier Fly 403 note predates the production egress-proxy host update). |
| MovieBox (`moviebox`, re-check) | `h5-api.aoneroom.com/wefeed-h5api-bff/*` (TMDB-keyed) | Fresh Fly single-provider probe (7s, 4 titles): Avatar 5 (2098 ms), Dune 2 0 (5415 ms), GOT S1E1 2 (2526 ms), BB S1E1 3 (897 ms) = 10 streams, avg 2709 ms. 6-title Fly probe: 5/6 titles, 18 streams, avg 2335 ms (miss Dune 2). | **Promoted to Recommended** for extra direct links; Dune 2 miss remains the known upstream quality-floor case. |
| Default set before/after (Fly) | `/stream/{movie\|series}/...json` default config vs default+moviebox+bingr | Before (default): 65 streams, avg 3415 ms (Avatar 21, Dune 2 22, GOT 12, BB 10). After (simulated same request shape): 70 streams, avg 3623 ms (Avatar 26, Dune 2 18, GOT 12, BB 14). | Added `moviebox,bingr` to Recommended in server + UI; the previous default config auto-migrates. |
| Racer slow-provider wait | `src/indstream/racer.js` early finish | Slow-tagged providers still get a fair window, but a strong settled result can finish after 4.5 s instead of waiting the full cap when a slow source hangs. | Reduces worst-case wait without stranding normal slow results (covered by tests). |

## Atlantic playback fix (2026-12-20, local probe)

| Provider / change | Endpoint / sample | Result | Action |
|---|---|---|---|
| Atlantic (`atlantic`, playback start) | Signed track URLs on `bcdnt.hakunaymatata.com` (`tran-audio`/`resource`/`5movierulz` paths, Inception / Dune 2 / Stranger Things S1E1) | Fresh signed URL per variant, Range `bytes=0-1023`: UA only -> 206 in ~100-400 ms; UA + `Referer: https://atlantic.bz/` -> **429** (nginx `429 Too Many Requests`, ~90-100 ms) with or without `Origin`; no headers at all -> 206; `Origin` alone -> 206. Files are faststart MP4 (`ftyp` + `moov` first) with a 3-10 MB `moov` index, so players must fetch the index before the first frame. | Removed `Referer`/`Origin` from the emitted stream headers (streams now carry no request headers, so no `behaviorHints.proxyHeaders` and the player hits the CDN directly). API call keeps its headers. Local verify: normalized streams have empty `headers` / no `proxyHeaders`; player-like range GET 206 in ~130-400 ms. Sister repo already recorded the same "signed track URLs reject any Referer header (HTTP 429 in the player)" rule. |

## Unplayable-stream drops (2026-12-20, local probe)

Shared change: `probe.js` gained `mediaKind` / `probeMedia` / `verifyPlayable` (Range `bytes=0-1023` leading-byte check; `true` = real media container, `false` = image/HTML/JSON wrapper, `null` = unknown), backed by binary range reads in `http.js`. Providers verify first-fragment/final bytes instead of trusting extensions or content-types (disguised extensions with real TS/fMP4 bytes stay; image-wrapped payloads are dropped because standard players cannot unwrap them, and there is no stream-rewriting proxy).

| Provider / change | Endpoint / sample | Result | Action |
|---|---|---|---|
| VidRock (`vidrock`) Nova server | Master playlist -> variant playlist -> first segment, Inception / Dune 2 / GOT / ST (TMDB 27205 / 693134 / 1399) | Nova segments start with PNG magic (Inception, GOT) or RIFF/WebP magic (Dune 2) — media payload inside an image wrapper — while Lyra/Solara/Elara/Aether/Vega/Atlas segments start with MPEG-TS sync bytes even when their content-type says `image/jpeg`. Nova master/variant fetches are slow (~0.7-1.9 s) under parallel load. | `verifyEntry` now reads only the 64 KB playlist head (height/languages/first fragment all live there; DASH keeps the full read) and drops the entry when `verifyPlayable` proves the first fragment is wrapped. Re-probe: Inception 3 TS streams, Dune 2 Atlas/Lyra, GOT Lyra/Elara/Vega, ST/AOT Lyra; Spirited Away 0 (no playable server). Nova no longer emitted. |
| LE MOVIE (`lemovie`) — removed | Embed page inline JS + `playlist-linode/.../master.m3u8` fragments, 4 titles | Embed page defines `XOR_KEY = 0xA5` and a custom HLS loader; every fragment is PNG-wrapped and XOR-obfuscated. Playlist path variants probed: `/playlist/` -> 422 Missing token, others 404; no direct MP4/MKV/download link exists. Only the wrapped path plays, and only in the site's own player. | Provider deleted from the registry, the frontend list, and Recommended (now 12). Do not re-add without evidence of a plain (unwrapped) stream path. |
| Toonix (`toonix`) Server 1 | `/api/stream/` HLS (key `ra`), Spirited Away / Attack on Titan | Playlists load, but the proxied fragment host hangs (522 class errors, upstream `*.groovy.monster` 403); emitted streams never played. Server 2 (hydrax) MP4 meanwhile returns real fMP4 on range probe. | `/api/stream/` streams are now emitted only when `verifyPlayable` proves a real first fragment, and display dedupe runs after verification so a dead Server 1 cannot hide Server 2. Re-probe: AOT Server 2 1080p+720p fMP4 kept; Spirited Away 0 streams (correct — nothing playable). |
| Bollyflix (`bollyflix`) download-worker finals | `speed-dl.*.workers.dev/...mkv` finals, Dune 2 / GOT / ST / Spirited | Workers 302 to an HTML landing page (200 `text/html`) whose bare-LF headers Node's strict fetch parser rejects outright; a lenient-parser fallback in `probeMedia` reads it and classifies HTML. Googleusercontent finals minted via the gateway redirector sometimes answer 400 empty (dead token, all header variants) and sometimes serve a real MKV (Spirited Away: 200 `video/mkv`). | `firstFinal` probes the picked final before returning it (HTML wrappers and HTTP-error finals are skipped, next mirror tried); the gateway crawl is capped at deadline-3.5 s and navigation noise paths (`/en/mirror/...`, tutorials, copyright, contact) are no longer crawled, leaving a 1.8 s probe reserve. Titles with only landing/400 finals now emit 0 instead of a dead link. |
| Recommended set re-probe (12 providers, no lemovie) | Inception / Dune 2 / Spirited Away / GOT S1E1 / ST S1E1 / AOT S1E1, local dev server | All emitted VidRock segments TS; Toonix/AOT Server 2 fMP4; remaining emulator failures are upstream Google Drive 429 quota files (vegamovies GOT/AOT 720p GDrive, hdhub ST Auto GDrive x3) — other files from the same providers play. BikiniFlix timed out empty on Spirited/ST/AOT titles (availability, pre-existing). Unit suite: 259 passed / 0 failed. | No further drops; GDrive 429s are per-file upstream quota, recorded here. |

## Local + Fly probes and repairs (2027-01-01, this machine + Fly ord)

Baseline (8s budgets, Avatar/Dune 2/GOT S1E1/BB S1E1): punkflix 4/4 ~674 ms and
play4u 4/4 ~907 ms (superfast baselines intact); vidrift/moviebox/hub4k/netmirror
0/4; bollyflix 1/4. Anime set (Your Name/Spirited Away/AoT S1E1/Demon Slayer S1E1):
allanime 0/4, hianime 2 streams (Demon Slayer only), animeworld 0/4 (instant:
`watchanimeworld.one` DNS/connect-dead from here), toonix 0/4.

| Provider | Endpoint / change | Result | Action |
|---|---|---|---|
| Vidrift (`vidrift`, repaired) | Embed meta now leads with `bigbangUrl/bigbangFallback/bigbangLast` (`orionStreams: null`, `evionUrl: ""`; source providers titan/lyra listed `off`). Provider never read the bigbang fields. | Page 200 with Sec-Fetch iframe headers (403/9 B without); bigbang master 200, 1920x1080, audio English+Hindi+Indonesian+Thai. Local probe 4/4. Fly: h1 fetch 403 "Embed this page in an iframe." but the provider's HTTP/2 path (`get2Text`) 200 in 202 ms and the bigbang master 200 in 272 ms from Fly ord. | BigBang masters emitted first (verified `#EXTM3U`, height/language/subtitles from the master), token ladder kept as fallback. Recommended stands. |
| NetMirror (`netmirror`, repaired) | `net11.cc` dead from here (root 301 to a login intercept, API/watch 404, `/verify2` 403). `netmirror.flim` does not resolve (typo domain). `netmirror.film` serves the same watch-token flow: `/watch-tmdb/<id>` carries `data-et`, `/api/embed-tmdb` + `/api/variants-tmdb/movie/<id>` answer `ok:true` (Inception default is 480p-only upstream; Tamil/Telugu dubs listed). Sister repo's `/pv/` flow on net52.cc->net90.cc also answers (search exact for Inception) but the film flow reuses the existing dub fan-out. | Local probe 3/4 titles, 18 streams (Dune 2 upstream `mode:"none"`). Fly: watch page 200 with `data-et` in 394 ms. | Base `net11.cc` -> `netmirror.film`. Stays opt-in (not in Recommended; slow dub fan-out). |
| Toonix (`toonix`, repaired) | `/search?q=` returns a Cloudflare 403; unfiltered listings `/movies` (930 cards) and `/search` (702 cards) return 200 and contain the probed titles. Separately the shared Chrome/131 UA is instantly 403'd while Chrome/140 returns 200 (curl A/B: 403/0.12 s vs 200/5.2 s, 2.68 MB). | Local probe 4/4, 11 streams (Server 1 HLS fragment-verified + hydrax Server 2). Fly: `/movies` 200 in 734 ms. | Listing-page search (sister-repo flow) + typed-then-any card pick + versions-only emission; global `DEFAULT_UA` bumped Chrome/131 -> Chrome/140. Recommended stands. |
| AnimeWorld (`animeworld`, repaired) | `watchanimeworld.one` connect-dead from here (curl 000; DNS resolves to parking IPs). Sister repo lists `animesalt.cx` first: 301 -> `animesalt.pw` 200 with the same WP cards. Pages on the mirror carry `ravok.buzz/video/<id>` players (same `player/index.php?data=&do=getVideo` POST shape as zephyrix). | Local probe 4/4 (1 stream each, 1080p, multi-audio incl. Hindi; masters on `ravok.buzz/cdn/hls/...`). Fly: `animesalt.cx` search 200 in 733 ms. | Catalog fallback animesalt.cx -> watchanimeworld.one with the working catalog remembered and card-origin used for season AJAX; zephyrix player first, ravok fallback. Recommended stands. |
| HiAnime (`hianime`, repaired + verified) | Season>1 was skipped entirely. The catalogue splits seasons into titled entries ("Attack on Titan Season 2", relative episodes 1-12) while long-runners may number absolutely. Local movies/TV work (dramahot CDN 403 from Fly stands from Dec evidence; unchanged). | Local probe 4/4 titles (7 streams, ~3.0 s avg); AoT S2E1 via the season entry now resolves (2 streams). Absolute fallback uses TMDB season episode counts (`tmdb.seasonEpisodeCount`). | Season-entry pick + relative numbering, absolute fallback. Stays opt-in (Fly dramahot block unchanged). |
| Bollyflix (`bollyflix`, repaired) | Dune: Part Two post mirrors are pixeldrain-only; `isFileEntry` classified pixeldrain `/u/<id>` and `api/file/<id>` links as gateways (no video extension), so expansion ended with zero terminal files and nothing was probed. The pixeldrain file itself is playable (206 `video/matroska`, `probeMedia` true). Ranking also admitted the wrong-year sequel post (Dune: Part Three 2026 for Dune: Part Two 2024). | Local probe after fix: Dune 2 + GOT S1E1 resolve (Avatar/BB still 0 this session, downstream mirror variance as before). | Pixeldrain links are terminal file entries; rankHits rejects posts whose slug year differs from the requested year. Stays opt-in. |
| MovieBox (`moviebox`, not repaired) | Web search/download/play all answer, but every rung is the 23 s/824 KB `macdn.aoneroom.com/other/` notice preview (`resolution: 0`) for all three Avatar subjects — correctly dropped by the existing guards. Mobile bootstrap works (api6 200) but mobile search (`subject-api/search/v2`) and detail (`subject-api/get`) return 406 "find no content" with current and updated client versions, with and without region-forward headers. (An earlier trace suggesting web search failure was a logging-wrapper arity bug in the probe script, not the provider.) | Local 0/4 (same preview-only state as 2026-12-29). Fly evidence from 2026-12-19 (live, 18 streams) is not re-verified here. | No code change. Re-probe from Fly before any Recommended decision; do not chase the preview rungs. |
| 4KHDHub (`hub4k`, not repaired) | Search/post/gateway chain intact (`.one`/`.com` 301 -> `4khdhub.lol`; greenmotors rotator -> `hubcloud.mov/drive/<id>`), but finals are dead: workers.dev mirror returns Google Drive `403 downloadQuotaExceeded` and the TBOX `/drive/zd/` link is an HTML interstitial. | Local 0/4. Same upstream quota state as the 2026-12-18/29 probes. | No code change. Re-probe only when finals change. |
| AllAnime (`allanime`, not repaired) | GraphQL resolves shows/episodes; direct CDN links still 403 Cloudflare "Just a moment..." (6/6 class), and the embed fallback now fails with `AA_CRYPTO_MISSING` upstream. | Local 0/4. | No code change; verify-or-drop behaviour is correct. |
| InsertUnit (`insertunit`, re-added opt-in) | Restored from git history (superseded by Atlantic on 2026-12-18, which proved to be a placeholder and was removed 2026-12-31; the slot is empty). | Local: embed page 200 ~1.5 s, master 720p Russian+English, segments verified playable; probe 3/4 (Dune 716p correctly dropped by the 720p floor), ~1.0 s avg. Fly direct: HTTP 410 (unchanged); production use still needs `api.insertunit.ws`, `interkh.com`, `*.interkh.com` in `EGRESS_PROXY_HOSTS` (Oracle proxy path validated 2026-12-18). | Re-added as opt-in (720p cap, no Hindi audio). Not Recommended. Production secret update is an owner follow-up, not done here. |
| InsertUnit (`insertunit`, removed 2027-01-01) | Owner requested removal (720p-only ceiling). Local recheck same day still 3/4 (Dune 716p dropped by 720p floor), ~1.0 s avg, RU+EN only. | Removed from registry/UI/tests; provider file deleted. Re-add only with fresh evidence of >720p output and declared audio. | Not present. |
| Hub4k (`hub4k`, removed 2027-01-01) | Fly 0/8 sample; local chain resolves but every final is Google Drive `downloadQuotaExceeded` (unfixable upstream). | Removed from registry/tests; provider file deleted. | Not present. |
| AllAnime (`allanime`, removed 2027-01-01) | Fly 0/8 sample; local 0/4: direct CDN Cloudflare 403 + embed fallback `AA_CRYPTO_MISSING` (unfixable). | Removed from registry/tests; provider file deleted. | Not present. |
| Punkflix/NetMirror/HiAnime (Fly egress, 2027-01-01) | Punkflix works locally 4/4 but CF-challenge on Fly; NetMirror/HiAnime also Fly-blocked in prior checks. | Added built-in proxy-extra host routing in `src/indstream/http.js` (punkflix/netmirror/dramahot/hianime domains) so requests use configured egress proxy when available. Needs deploy to take effect on Fly. | Pending deploy verification. |
| VidBolt (`vidbolt`, re-probe) | `vidbolt.xyz/api/resolve` | HTTP 403 locally (0.12 s) and from Fly ord. Same dead state as 2026-12-09. | Not re-added. |
| Flikhub / Yenime (Cinezo sources, re-probe) | `proxy1.flikhub.net/movie?sources=berlin\|sadie` now 200 locally (was nginx 403 on 2026-12-14), but payloads are the VidRock backend (`cache.vdrk.site` subtitles/meta, proxied streams). `proxy.yenime.net?sources=zendaya` returns the MovieBox 23 s notice preview. | Duplicate backends of in-addon `vidrock`/`moviebox`. | Not added. |
| VidNext (`vidnext`, re-probe) / BikiniFlix (`bikiniflix`, re-probe) | Standard 4-title local probe | VidNext 2/4 (Avatar miss, BB known default-source 404), ~3.0 s avg — weaker than the 2026-12-31 Fly session (282-354 ms, 10/10). BikiniFlix 1/4 with three ~6 s timeouts (Dune 198 ms), vs 62-145 ms on 2026-12-18. Single burst-probe sessions under heavy same-day probing; backends demonstrably alive. | No status change: VidNext stays opt-in pending the twice-daily window evidence; BikiniFlix stays in Recommended (one degraded session is not demotion evidence — re-check via the scheduled status probes). |

## Provider tier snapshot (2027-01-01, local probes + Fly history)

Composite of speed, declared multi-language audio and reliability. General titles:
Avatar / Dune 2 / GOT S1E1 / BB S1E1 (8 s budget); anime titles: Your Name /
Spirited Away / AoT S1E1 / Demon Slayer S1E1 (12 s). One heavy-burst local day
throttled some hosts (BikiniFlix/VidNext/VidLink/MovieBox); their Fly record is
noted and prevents a lower tier from a single session. Tiers are a current
snapshot, not permanent labels.

Grade scale: **A+ / A / B+ / B / C+ / C / D+ / D** (no S tier).

- **A+** — elite: ~1 s or faster, 4/4 today, multi-Indian-audio, Fly-proven.
  - Punkflix (581 ms avg, 4/4, EN+HI, up to 4K; Fly 10/11 @266-687 ms)
  - Play4u (856 ms, 4/4, HI/EN/TA/TE/KN/ML/BN/MR; Fly 4/4)
- **A** — excellent: ~1-2 s, 4/4, declared multi-audio, stable across sessions.
  - VidRock (1.50 s, 5 streams, manifest-declared audio)
  - Vidrift (1.93 s avg; TV ~0.7 s; BigBang EN/HI/ID/TH; Fly CDN 272 ms today)
- **B+** — fast and reliable with one caveat (egress proxy, category-only, or one throttled session).
  - Bingr (0.95 s, 4/4, HI+EN; Fly needs the egress proxy)
  - BikiniFlix (normally 62-490 ms, 4K; EN/DE only; today's 1/4 was burst throttling)
  - AnimeWorld (2.76 s, 4/4 anime, JA/EN/HI/KN/TE/TA via the animesalt mirror)
- **B** — very good but either slower or missing audio metadata.
  - VidNext (Fly 10/10 @282-354 ms on 2026-12-31; no audio tracks declared; local 2/4 today)
  - Vegamovies (3.26 s, 20 streams 4/4, HI/EN + TA/TE; Fly via residential proxy)
- **C+** — broad catalogue/dub breadth but slow fan-out.
  - NetMirror (18 streams, 3/4; Original + HI/TA/TE/ML/KN/BN/MR dubs; 3.17 s avg, 7.4 s worst)
  - Toonix (11 streams 4/4 anime, Hindi Server 1; 4.12 s avg; burst 429 history)
- **C** — works with a real limitation (egress block, conflicting evidence).
  - HiAnime (4/4 anime locally, 2.96 s; audio undeclared; dramahot CDN 403 from Fly)
  - MovieBox (Fly 18 streams 2026-12-19; local web preview-only + mobile 406 today — re-check Fly)
- **D+** — partial/flaky, degraded by design, or slow low-hit chains.
  - HDHub/4KHDHub (2/4, 8 streams; TV strong, movie finals quota/R2-expiry; 5.0 s)
  - VidLink (0/4 today fast-fail; movies are landing-page junk, TV-only by design)
  - MoviesDrive (1/4, 2.36 s; search-recover flaky)
  - BollyFlix (2/4, 3 streams, 6.15 s; slow WP -> gdflix/pixeldrain chain)
- **D** — effectively down upstream from this environment.
  - Hub4k (chain/extraction works; every final is GDrive `downloadQuotaExceeded`)
  - AllAnime (CDN Cloudflare 403 + `AA_CRYPTO_MISSING`; 0/4)

## Provider-source watchlist (2027-01-01, hunt)

Sources checked for new/repairable stream backends (record; re-probe before acting):

- FMHY video index: `https://fmhy.net/video` (single-page / streaming frontends, multi-host list) — mined for TMDB/embed-style fronts; many entries map to already-known backends (Punkflix/VidRock/MovieBox family) or are fronts with no clean public API.
- Public repo/source lists inspected (local clone/read, 2027-01-01): `Zenda-Cross/vega-providers` (manifest + `dist/*/stream.js`), `phuanh004/direct-streams-providers` (`src/stremio/*`), `rohan-js/vega-stremio-addon` (native provider sources), `Arnav-repo/vega-stremio-bridge` (loader/manifest), `idonthaveoneatm/w3sp` (provider sources). Also used `dipender98/Indflix` as reference per AGENTS.
- User-supplied leads checked: `https://moovie.fun/stream/movie/969681` (Anubis proof-of-work anti-bot challenge page; no stream/API content) and `https://basementx.pro/media/tmdb-movie-969681-spider-man-brand-new-day` (P-Stream-style frontend shell; `/config.js` shows `VITE_BACKEND_URL: null`, no exposed stream backend).
- Web-search tool was unavailable (HTTP 402) during this pass; mapping was done by direct fetch + GitHub raw/tree reads + FMHY page mining. Subagent list-mapping pass hit usage limit; treat this as partial coverage.

## Hunt probes (2027-01-01, not added)

Goal: find 1 extra superfast provider/server (multi-language preferred, Indian-language bonus). No candidate added.

- **Nxsha aggregator (`web.nxsha.app`, encrypted `/api/servers` + `/api/sources`)** — TMDB-keyed; resolves to multiple downstream scrapers. Evaluated via live resolve/probe for TMDB 27205 (Inception). Aggregator usable for discovery only; downstreams fail bar individually:
  - **AwsPly / `awsind`** (`i-arch-400.luixa456deb.com`) — master 200 (~1.5s), 1920x800/1280x532/858x356/640x266, media segment 206 `video/mp2t` TS (~0.44s). No-ref master 404. **Reject:** signed URL embeds requesting client IP + token (IP-bound/datacenter risk, same class as rejected MeowTV); manifest has no `EXT-X-MEDIA` audio (Nxsha labels 4 languages but all map to same URL) so audio not declarable.
  - **StremFx / `streamflix`** (`s1-3.streamflixserver.site/movies/{year}/{slug}.mkv`, worker proxy `mp4.*.workers.dev`) — direct s1 Range 206 `video/x-matroska`, ~270ms, 1.3 GB (27205). Worker proxy 403. **Reject:** no language metadata, height unknown, no TV/index/slug-discovery API (brittle guess only).
  - **Castle / Catflix** (`catflix.alessiorizzo0127.workers.dev/stream/.../master.m3u8`) — media playlist 200 (~290ms), signed `segment.ts` URLs; segment recheck timed out (>15s) / no-ref 403. **Reject:** slow/fragile/signed worker gateway.
  - **Nitro** (`wts.itsnitrox.tech`) — master 403 Cloudflare “Attention Required” (even with origin/referer). **Reject:** blocked.
  - **Loa / hdplay** — master 403 “Origin not allowed”. **Reject:** blocked.
  - **Mahalala** — DASH MPD 200 but segments 404 “Upstream”. **Reject:** dead segments.
  - **PureWave** — master Cloudflare 403. **Reject:** blocked.
  - **Zoko/watchout** — API 404. **Reject:** dead.
- **1Flex/Viduki** (`api.viduki.net` main movie/tv, Altcha+session+pepper+WASM envelope decrypt; vega-providers `1flex` flow) — live TMDB 27205 returned 5 streams / ~14s: Jill `cdn2.ngcloud.app` -> `doomsday.mom` 206 TS (works, but no declared resolution/audio, ~1.5s+1.1s); Rose `prx-1546-ant.vmptp.online` 502; Leon/Chris (i-arch, IP-bound/same URL); Grace = StremFx direct MKV. **Reject:** aggregator complexity; no safe superfast multi-language output.
- **Vidy** (`api.wecollege.net` seed/sources, 1Flex component) — seed endpoint 200 (~318ms) for 27205; full 1Flex run produced no verified Vidy city streams for that title in this pass. **Not added / inconclusive.**
- **Vidzee** (`core.vidzee.wtf`) — `peak` 502 bad gateway; `dcloud` 200 encrypted payload (not verified end-to-end here). **Not added / inconclusive.**
- **VixSrc** (`vixsrc.to/movie/27205`) — 403. **Reject:** blocked.
- **RgShows** (`api.rgshows.ru/main/movie/27205`) — 200 obfuscated redirect HTML, not a stream JSON API. **Reject:** not a direct source.
- **4movie.sbs** — `/api/castle` returns `{"ok":false,"streams":[]}`; watch page references shared castle/hls-proxy gateway (same Castle family). **Reject:** duplicate/empty without full key flow.

Grade (would-be): AwsPly/i-arch **B** on raw speed but **rejected** for IP-binding + undeclared audio; Jill/ngcloud **C** (undeclared metadata, not superfast); StremFx direct **C** (fast file, undiscoverable/brittle). No A+/A add.

## How to add a provider

1. Read this file first; do not re-attempt a rejected source without new evidence.
2. Live-probe before merging: request the provider's real endpoint(s) from this
   environment and record the result (counts, status codes, sample titles).
3. Verify heights, language labels and quality metadata honestly — never guess
   audio/subtitle languages, never emit below 720p when height is known.
4. Update this file with anything you reject, with the exact evidence you saw.
