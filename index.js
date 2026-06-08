'use strict';

const { addonBuilder, serveHTTP } = require('stremio-addon-sdk');

// ── Provider'lar ──────────────────────────────────────────────
const providers = {
  webteizle:          { mod: require('./providers/webteizle'),          types: ['movie','series'] },
  sezonlukdizi:       { mod: require('./providers/sezonlukdizi'),       types: ['series'] },
  sinewix:            { mod: require('./providers/sinewix'),            types: ['movie','series'] },
  filmmakinesi:       { mod: require('./providers/filmmakinesi'),       types: ['movie','series'] },
  fullhdfilmizlesene: { mod: require('./providers/fullhdfilmizlesene'), types: ['movie'] },
  cizgivedizi:        { mod: require('./providers/cizgivedizi'),        types: ['movie','series'] },
  cizgimax:           { mod: require('./providers/cizgimax'),           types: ['series'] },
};

// ── TMDB API (IMDb → TMDB dönüşümü için) ─────────────────────
const TMDB_KEY = '500330721680edb6d5f7f12ba7cd9023';

const tmdbCache = new Map(); // basit in-memory cache

async function imdbToTmdb(imdbId, type) {
  const cacheKey = imdbId + ':' + type;
  if (tmdbCache.has(cacheKey)) return tmdbCache.get(cacheKey);

  const mediaType = type === 'series' ? 'tv' : 'movie';
  try {
    const res = await fetch(
      `https://api.themoviedb.org/3/find/${imdbId}?api_key=${TMDB_KEY}&external_source=imdb_id`
    );
    const data = await res.json();
    const results = mediaType === 'tv'
      ? (data.tv_results || [])
      : (data.movie_results || []);

    if (!results.length) return null;
    const tmdbId = String(results[0].id);
    tmdbCache.set(cacheKey, tmdbId);
    return tmdbId;
  } catch (e) {
    console.error('[imdbToTmdb] Hata:', e.message);
    return null;
  }
}

// ── Stremio stream nesnesine dönüştür ────────────────────────
function toStremioStream(s) {
  if (!s || !s.url) return null;
  const stream = {
    name: s.name || 'TR',
    title: s.title || s.quality || '',
    url: s.url,
  };
  // headers varsa behaviorHints içine koy
  if (s.headers && Object.keys(s.headers).length > 0) {
    stream.behaviorHints = {
      notWebReady: true,
      bingeGroup: 'turkish-addon',
      headers: s.headers,
    };
  }
  return stream;
}

// ── Addon manifest ────────────────────────────────────────────
const builder = new addonBuilder({
  id: 'org.wekmed.turkish',
  version: '1.0.0',
  name: '🇹🇷 Wekmed Turkish',
  description: 'Türkçe film ve dizi kaynakları — WebteIzle, SezonlukDizi, SineWix, FilmMakinesi, FullHDFilmizlesene, ÇizgiVeDizi, CizgiMax',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  logo: 'https://upload.wikimedia.org/wikipedia/en/thumb/b/b9/Flag_of_Turkey.svg/1200px-Flag_of_Turkey.svg.png',
  background: 'https://image.tmdb.org/t/p/original/628Dep6AxEtDxjZoGP78TsOxYbK.jpg',
  catalogs: [],
  behaviorHints: {
    configurable: false,
    adult: false,
  },
});

// ── Stream handler ────────────────────────────────────────────
builder.defineStreamHandler(async ({ type, id }) => {
  console.log(`[Addon] İstek: type=${type} id=${id}`);

  // id formatı:
  //   film  : "tt1234567"
  //   dizi  : "tt1234567:1:5"   (sezon:bölüm)
  const parts = id.split(':');
  const imdbId = parts[0];
  let season   = parts[1] || null;
  let episode  = parts[2] || null;

  // IMDb → TMDB
  const tmdbId = await imdbToTmdb(imdbId, type);
  if (!tmdbId) {
    console.warn(`[Addon] TMDB ID bulunamadı: ${imdbId}`);
    return { streams: [] };
  }
  console.log(`[Addon] ${imdbId} → tmdbId=${tmdbId} (${type})`);

  const mediaType = type === 'series' ? 'tv' : 'movie';

  // Aktif provider'ları paralel çalıştır
  const activeProviders = Object.entries(providers).filter(([, cfg]) =>
    cfg.types.includes(type)
  );

  const results = await Promise.allSettled(
    activeProviders.map(([name, cfg]) =>
      cfg.mod.getStreams(tmdbId, mediaType, season, episode)
        .then(streams => {
          console.log(`[${name}] ${streams.length} stream`);
          return streams;
        })
        .catch(e => {
          console.error(`[${name}] Hata: ${e.message}`);
          return [];
        })
    )
  );

  const allStreams = [];
  const seen = new Set();

  results.forEach(r => {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      r.value.forEach(s => {
        const st = toStremioStream(s);
        if (st && !seen.has(st.url)) {
          seen.add(st.url);
          allStreams.push(st);
        }
      });
    }
  });

  console.log(`[Addon] Toplam ${allStreams.length} benzersiz stream`);
  return { streams: allStreams };
});

// ── Sunucu ────────────────────────────────────────────────────
const PORT = process.env.PORT || 7000;
serveHTTP(builder.getInterface(), { port: PORT });
console.log(`\n🇹🇷 Wekmed Turkish Stremio Addon`);
console.log(`📡 http://localhost:${PORT}/manifest.json`);
console.log(`🔗 Stremio'ya eklemek için:`);
console.log(`   stremio://localhost:${PORT}/manifest.json\n`);
