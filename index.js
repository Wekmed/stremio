'use strict';

const { addonBuilder, serveHTTP } = require('stremio-addon-sdk');

// ── Normal provider'lar (tmdbId, mediaType, season, episode) ──
const providers = {
  webteizle:          { mod: require('./providers/webteizle'),          types: ['movie','series'] },
  sezonlukdizi:       { mod: require('./providers/sezonlukdizi'),       types: ['series'] },
  fullhdfilmizlesene: { mod: require('./providers/fullhdfilmizlesene'), types: ['movie'] },
  cizgivedizi:        { mod: require('./providers/cizgivedizi'),        types: ['movie','series'] },
  cizgimax:           { mod: require('./providers/cizgimax'),           types: ['series'] },
  // filmmakinesi 403 veriyor — devre dışı
};

// ── SineWix ayrı entegrasyon (kendi imdbId çözümlemesi var) ───
const sinewix = require('./providers/sinewix_new');

// ── TMDB API (IMDb → TMDB dönüşümü) ──────────────────────────
const TMDB_KEY = '500330721680edb6d5f7f12ba7cd9023';
const tmdbCache = new Map();

async function imdbToTmdb(imdbId, type) {
  const cacheKey = imdbId + ':' + type;
  if (tmdbCache.has(cacheKey)) return tmdbCache.get(cacheKey);
  const mediaType = type === 'series' ? 'tv' : 'movie';
  try {
    const res = await fetch(
      `https://api.themoviedb.org/3/find/${imdbId}?api_key=${TMDB_KEY}&external_source=imdb_id`
    );
    const data = await res.json();
    const results = mediaType === 'tv' ? (data.tv_results || []) : (data.movie_results || []);
    if (!results.length) return null;
    const tmdbId = String(results[0].id);
    tmdbCache.set(cacheKey, tmdbId);
    return tmdbId;
  } catch (e) {
    console.error('[imdbToTmdb] Hata:', e.message);
    return null;
  }
}

function toStremioStream(s) {
  if (!s || !s.url) return null;
  const stream = { name: s.name || 'TR', title: s.title || s.quality || '', url: s.url };
  if (s.headers && Object.keys(s.headers).length > 0) {
    stream.behaviorHints = { notWebReady: true, bingeGroup: 'turkish-addon', headers: s.headers };
  }
  return stream;
}

// ── Manifest ──────────────────────────────────────────────────
const builder = new addonBuilder({
  id: 'org.wekmed.turkish',
  version: '1.1.0',
  name: '🇹🇷 Wekmed Turkish',
  description: 'WebteIzle, SezonlukDizi, SineWix, FullHDFilmizlesene, ÇizgiVeDizi, CizgiMax',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  logo: 'https://upload.wikimedia.org/wikipedia/en/thumb/b/b9/Flag_of_Turkey.svg/1200px-Flag_of_Turkey.svg.png',
  catalogs: [],
  behaviorHints: { configurable: false, adult: false },
});

// ── Stream handler ────────────────────────────────────────────
builder.defineStreamHandler(async ({ type, id }) => {
  console.log(`[Addon] İstek: type=${type} id=${id}`);

  const parts   = id.split(':');
  const imdbId  = parts[0];
  const season  = parts[1] || null;
  const episode = parts[2] || null;

  const tmdbId = await imdbToTmdb(imdbId, type);
  if (!tmdbId) {
    console.warn(`[Addon] TMDB ID bulunamadı: ${imdbId}`);
    return { streams: [] };
  }
  console.log(`[Addon] ${imdbId} → tmdbId=${tmdbId}`);

  const mediaType = type === 'series' ? 'tv' : 'movie';

  // Normal provider'lar
  const activeProviders = Object.entries(providers).filter(([, cfg]) => cfg.types.includes(type));

  const normalResults = await Promise.allSettled(
    activeProviders.map(([name, cfg]) =>
      cfg.mod.getStreams(tmdbId, mediaType, season, episode)
        .then(s => { console.log(`[${name}] ${s.length} stream`); return s; })
        .catch(e => { console.error(`[${name}] Hata: ${e.message}`); return []; })
    )
  );

  // SineWix — kendi id formatıyla çağır: "tt1234567" veya "tt1234567:1:5"
  const sinewixResult = await sinewix.getStreams(type, id)
    .then(r => { console.log(`[sinewix] ${(r.streams||[]).length} stream`); return r.streams || []; })
    .catch(e => { console.error(`[sinewix] Hata: ${e.message}`); return []; });

  const allStreams = [];
  const seen = new Set();

  // Normal provider stream'leri
  normalResults.forEach(r => {
    if (r.status === 'fulfilled') {
      r.value.forEach(s => {
        const st = toStremioStream(s);
        if (st && !seen.has(st.url)) { seen.add(st.url); allStreams.push(st); }
      });
    }
  });

  // SineWix stream'leri (zaten Stremio formatında)
  sinewixResult.forEach(s => {
    if (s && s.url && !seen.has(s.url)) { seen.add(s.url); allStreams.push(s); }
  });

  console.log(`[Addon] Toplam ${allStreams.length} benzersiz stream`);
  return { streams: allStreams };
});

// ── Sunucu ────────────────────────────────────────────────────
const PORT = process.env.PORT || 7000;
serveHTTP(builder.getInterface(), { port: PORT });
console.log(`\n🇹🇷 Wekmed Turkish Stremio Addon`);
console.log(`📡 http://localhost:${PORT}/manifest.json\n`);
