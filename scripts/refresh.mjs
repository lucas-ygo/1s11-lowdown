// Daily data refresh for LS11 Lowdown. Node 20+, no dependencies.
// Needs FOOTBALL_DATA_KEY (free key from football-data.org). Without it, only news is refreshed.
import { readFile, writeFile } from 'node:fs/promises';

const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const API = process.env.API_BASE || 'https://api.football-data.org/v4';
const KEY = process.env.FOOTBALL_DATA_KEY || '';
const FILE = new URL('../data.json', import.meta.url);
const LEEDS_ID = 341;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const NAME = { 'Leeds United FC':'Leeds United','Arsenal FC':'Arsenal','Aston Villa FC':'Aston Villa','AFC Bournemouth':'AFC Bournemouth','Brentford FC':'Brentford','Brighton & Hove Albion FC':'Brighton & Hove Albion','Chelsea FC':'Chelsea','Coventry City FC':'Coventry City','Crystal Palace FC':'Crystal Palace','Everton FC':'Everton','Fulham FC':'Fulham','Hull City AFC':'Hull City','Ipswich Town FC':'Ipswich Town','Liverpool FC':'Liverpool','Manchester City FC':'Manchester City','Manchester United FC':'Manchester United','Newcastle United FC':'Newcastle United','Nottingham Forest FC':'Nottingham Forest','Sunderland AFC':'Sunderland','Tottenham Hotspur FC':'Tottenham Hotspur' };
const club = n => NAME[n] || String(n).replace(/ (FC|AFC)$/, '');
const shortTable = n => ({ 'Brighton & Hove Albion':'Brighton','AFC Bournemouth':'Bournemouth' }[n] || n);
const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function api(path) {
  const r = await fetch(API + path, { headers: { 'X-Auth-Token': KEY } });
  if (r.status === 429) { await sleep(65000); return api(path); }
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json();
}
function ukLocal(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const today = () => ukLocal(new Date().toISOString()).date;


// Premier League fantasy feed (public, no key): injury and suspension news for every club.
let FPL = null;
const FPLNAME = { 'Man City': 'Manchester City', 'Man Utd': 'Manchester United', "Nott'm Forest": 'Nottingham Forest', Spurs: 'Tottenham Hotspur', Leeds: 'Leeds United', Brighton: 'Brighton & Hove Albion', Bournemouth: 'AFC Bournemouth' };
async function loadFpl() {
  try { const r = await fetch('https://fantasy.premierleague.com/api/bootstrap-static/', { headers: { 'User-Agent': 'LS11-Lowdown/1.0' } }); if (r.ok) FPL = await r.json(); } catch (e) { console.warn('fpl failed', e.message); }
}
function fplInjuries(teamName) {
  if (!FPL) return null;
  const t = FPL.teams.find(x => (FPLNAME[x.name] || x.name) === teamName); if (!t) return null;
  return FPL.elements.filter(p => p.team === t.id && ['i', 'd', 's'].includes(p.status) && p.news).map(p => {
    const [issue, ...rest] = p.news.split(' - ');
    return { full: p.web_name.includes(' ') ? p.web_name : p.first_name + ' ' + p.second_name, web: p.web_name, second: p.second_name, issue, ret: rest.join(' - '), s: p.status === 'd' ? 'doubt' : 'out', added: p.news_added };
  });
}
function leedsInjuries(d) {
  const list = fplInjuries('Leeds United'); if (!list) return 'injuries kept';
  d.injuries = list.map(p => {
    const sq = (d.squad || []).find(x => fold(x[1]) === fold(p.full) || fold(x[1]).endsWith(' ' + fold(p.web)) || fold(x[1].split(' ').pop()) === fold(p.second.split(' ').pop()));
    return { name: sq ? sq[1] : p.full, issue: p.issue, ret: p.ret || 'Return date unknown', s: p.s };
  }).sort((a, b) => (a.s === 'out' ? 0 : 1) - (b.s === 'out' ? 0 : 1));
  d.injurySrc = [['Premier League injury and availability feed', 'https://fantasy.premierleague.com/']];
  return 'injuries ' + d.injuries.length;
}

// Squad: ESPN's roster (shirt numbers and positions) checked against the Premier League feed, so players who have left or are on loan are dropped.
async function buildSquad(d) {
  if (!FPL) return 'squad kept';
  const r = await (await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/teams/357/roster')).json();
  const fp = FPL.elements.filter(p => FPL.teams.find(t => t.id === p.team && t.name === 'Leeds'));
  const POS = { G: 'GK', D: 'DF', M: 'MF', F: 'FW' }, order = { GK: 0, DF: 1, MF: 2, FW: 3 };
  const find = n => fp.find(p => fold(p.first_name + ' ' + p.second_name) === fold(n) || fold(p.second_name + ' ' + p.first_name) === fold(n) || fold(p.web_name) === fold(n) || (fold(n.split(' ').pop()) === fold(p.second_name.split(' ').pop()) && fold(n[0]) === fold(p.first_name[0])));
  const old = d.squad || [], keep = n => (old.find(x => fold(x[1]) === fold(n)) || [])[1] || n;
  const out = [], used = new Set();
  for (const a of r.athletes || []) {
    const f = find(a.displayName); if (!f || f.status === 'u') continue;
    used.add(f.id);
    out.push([String(a.jersey || ''), keep(a.displayName), POS[a.position?.abbreviation] || 'MF']);
    if (a.citizenship) { d.players = d.players || {}; const k = keep(a.displayName); d.players[k] = d.players[k] || {}; if (!d.players[k].nat) d.players[k].nat = a.citizenship === 'USA' ? 'United States' : a.citizenship; }
  }
  for (const f of fp) if (!used.has(f.id) && f.status !== 'u') out.push(['', keep(f.web_name.includes(' ') ? f.web_name : f.first_name + ' ' + f.second_name), ({ 1: 'GK', 2: 'DF', 3: 'MF', 4: 'FW' })[f.element_type]]);
  // departures the Premier League feed knows about but our list doesn't yet
  d.tout = d.tout || [];
  for (const f of fp.filter(f => f.status === 'u')) {
    const m = (f.news || '').match(/joined (.+?) (on loan|permanently)/i); if (!m) continue;
    const nm = f.web_name.includes(' ') ? f.web_name : f.first_name + ' ' + f.second_name;
    if (d.tout.some(x => fold(x[0]).split(' ').pop() === fold(nm).split(' ').pop())) continue;
    d.tout.push([nm.replace(/^Wilfried Gnonto$/, 'Wilfried Gnonto'), m[1].replace(/^ACF /, '').replace(/ SV$/, ''), /loan/i.test(m[2]) ? 'Loan' : 'Undisclosed']);
  }
  if (out.length < 18) return 'squad kept';
  out.sort((a, b) => order[a[2]] - order[b[2]] || (+a[0] || 999) - (+b[0] || 999));
  d.squad = out;
  if (d.players) for (const k of Object.keys(d.players)) if (!out.some(x => x[1] === k)) delete d.players[k];
  return 'squad ' + out.length;
}

async function buildPreview(d, m, sc) {
  const nx = m.matches.find(x => ['SCHEDULED', 'TIMED'].includes(x.status)); if (!nx) return;
  const home = club(nx.homeTeam.name) === 'Leeds United', oppT = home ? nx.awayTeam : nx.homeTeam, opp = club(oppT.name);
  const old = d.match && d.match.opp === opp ? d.match : {};
  const M = { opp, ...old };
  const pos = d.table.findIndex(r => r[0] === shortTable(opp));
  if (pos >= 0) { const r = d.table[pos]; M.oppPos = `${ord(pos + 1)} with ${r[7]} points from ${r[1]} games`; }
  try {
    const all = await api('/competitions/PL/matches?status=FINISHED');
    d.forms = {};
    for (const t of d.table.map(r => r[0])) {
      const tm = all.matches.filter(x => [x.homeTeam.name, x.awayTeam.name].some(n => shortTable(club(n)) === t)).sort((a, b) => b.utcDate.localeCompare(a.utcDate)).slice(0, 5);
      d.forms[t] = tm.map(x => { const h = shortTable(club(x.homeTeam.name)) === t, f = h ? x.score.fullTime.home : x.score.fullTime.away, a = h ? x.score.fullTime.away : x.score.fullTime.home; return f > a ? 'W' : f < a ? 'L' : 'D'; }).join('');
    }
    M.oppForm = all.matches.filter(x => x.homeTeam.id === oppT.id || x.awayTeam.id === oppT.id).sort((a, b) => b.utcDate.localeCompare(a.utcDate)).slice(0, 5).map(x => {
      const h = x.homeTeam.id === oppT.id, f = h ? x.score.fullTime.home : x.score.fullTime.away, a = h ? x.score.fullTime.away : x.score.fullTime.home;
      return [shortTable(club(h ? x.awayTeam.name : x.homeTeam.name)), h ? 'H' : 'A', f + '-' + a, f > a ? 'W' : f < a ? 'L' : 'D'];
    });
  } catch (e) { /* keep */ }
  try { const t = await api('/teams/' + oppT.id); if (t.coach?.name) M.oppMgr = t.coach.name; } catch (e) { /* keep */ }
  const top = (sc?.scorers || []).filter(x => club(x.team.name) === opp).sort((a, b) => b.goals - a.goals)[0];
  if (top) M.oppKey = `${top.player.name} is their top scorer with ${top.goals} league goal${top.goals === 1 ? '' : 's'}${top.assists ? ' and ' + top.assists + ' assist' + (top.assists === 1 ? '' : 's') : ''}.`;
  const inj = fplInjuries(opp);
  if (inj) M.oppOut = inj.map(p => [p.full, p.issue + (p.ret ? ', ' + p.ret.charAt(0).toLowerCase() + p.ret.slice(1) : ''), p.s]);
  // every Premier League meeting since 2001, from ESPN's season schedules (old seasons are cached in the data file)
  try {
    const hist = d.plHistory = d.plHistory || { seasons: {} };
    const cur = new Date().getUTCMonth() >= 6 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1;
    for (const yr of [cur, cur - 1, 2022, 2021, 2020, 2003, 2002, 2001]) {
      if (hist.seasons[yr] && yr < cur - 1) continue;
      try {
        const sc = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/teams/357/schedule?season=${yr}`)).json();
        hist.seasons[yr] = (sc.events || []).filter(e => /FULL_TIME/.test(e.competitions?.[0]?.status?.type?.name || '')).map(e => {
          const c = e.competitions[0].competitors, L = c.find(x => String(x.team.id) === '357'), O = c.find(x => String(x.team.id) !== '357');
          const sv = x => +(x.score?.displayValue ?? x.score?.value ?? x.score);
          return { d: e.date.slice(0, 10), opp: O.team.displayName, ha: L.homeAway === 'home' ? 'H' : 'A', f: sv(L), a: sv(O) };
        });
      } catch (e) { /* keep what we have */ }
    }
    const nz = n => fold(n).replace(/\b(afc|fc|and)\b/g, '').replace(/&/g, '').replace(/\s+/g, ' ').trim();
    const list = Object.values(hist.seasons).flat().filter(x => nz(x.opp) === nz(opp) || nz(x.opp).includes(nz(opp)) || nz(opp).includes(nz(x.opp))).sort((x, y) => y.d.localeCompare(x.d));
    if (list.length) {
      M.h2hList = list.slice(0, 10).map(x => ({ d: x.d, ha: x.ha, f: x.f, a: x.a }));
      M.h2hTally = { w: list.filter(x => x.f > x.a).length, d: list.filter(x => x.f === x.a).length, l: list.filter(x => x.f < x.a).length, n: list.length };
    }
  } catch (e) { console.warn('h2h failed', e.message); }
  // referee, if ESPN has named one yet
  try {
    const sch = await (await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/teams/357/schedule')).json();
    const e = (sch.events || []).find(x => ukLocal(x.date).date === ukLocal(nx.utcDate).date);
    if (e) {
      const g = await (await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/summary?event=' + e.id)).json();
      const ref = (g.gameInfo?.officials || []).find(o => /referee/i.test(o.position?.name || o.position?.displayName || '') && !/assistant|video/i.test(o.position?.name || ''));
      if (ref?.fullName || ref?.displayName) M.ref = ref.fullName || ref.displayName;
    }
  } catch (e) { /* keep */ }
  if (opp !== old.opp) { for (const k of ['ref', 'tv', 'prediction', 'oppXI']) if (!M[k] || opp !== old.opp) delete M[k]; M.src = []; }
  M.src = [['Premier League, football-data.org and ESPN', 'https://www.premierleague.com/']];
  M.auto = true; M.h2h = M.h2h || []; M.oppOut = M.oppOut || []; M.oppForm = M.oppForm || [];
  d.match = M;
}

async function football(d) {
  let SC = null;
  const log = [];
  // standings
  const st = await api('/competitions/PL/standings');
  const rows = st.standings.find(s => s.type === 'TOTAL')?.table || [];
  if (rows.length) {
    d.table = rows.map(r => [shortTable(club(r.team.name)), r.playedGames, r.won, r.draw, r.lost, r.goalsFor, r.goalsAgainst, r.points]);
    d.tableDate = new Intl.DateTimeFormat('en-GB', { timeZone:'Europe/London', day:'numeric', month:'short', year:'numeric' }).format(new Date());
    log.push('table');
  }
  // Leeds matches
  const season = new Date().getUTCMonth() >= 6 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1;
  const m = await api(`/teams/${LEEDS_ID}/matches?season=${season}&competitions=PL`);
  const known = new Map((d.results || []).map(r => [r.d + '|' + r.opp, r]));
  const fixtures = [], newRes = [];
  for (const x of m.matches) {
    const home = club(x.homeTeam.name) === 'Leeds United', opp = club(home ? x.awayTeam.name : x.homeTeam.name), t = ukLocal(x.utcDate);
    if (x.status === 'FINISHED') {
      const f = home ? x.score.fullTime.home : x.score.fullTime.away, a = home ? x.score.fullTime.away : x.score.fullTime.home;
      const old = known.get(t.date + '|' + opp);
      const r = old || { d: t.date, opp, ha: home ? 'H' : 'A', comp: 'Premier League', ev: null, id: x.id };
      Object.assign(r, { f, a, id: x.id });
      if (!old) newRes.push(r);
      known.set(t.date + '|' + opp, r);
    } else if (['SCHEDULED', 'TIMED'].includes(x.status)) {
      fixtures.push({ d: `${t.date} ${t.time}`, opp, ha: home ? 'H' : 'A', comp: 'Premier League' });
    }
  }
  // cup fixtures we already have stay unless played
  const cups = (d.fixtures || []).filter(f => f.comp !== 'Premier League' && f.d.slice(0, 10) >= today());
  d.fixtures = [...fixtures, ...cups].sort((a, b) => a.d.localeCompare(b.d));
  d.results = [...known.values()].sort((a, b) => b.d.localeCompare(a.d));
  log.push(`fixtures ${d.fixtures.length}`, `results ${d.results.length}`);
  // goals and red cards from ESPN's public match feed (no key needed), for results without events
  const need = d.results.filter(r => r.comp === 'Premier League' && (r.ev == null || (!r.ev.length && r.f + r.a > 0)));
  if (need.length) {
    try {
      const ES = 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1';
      const sch = await (await fetch(ES + '/teams/357/schedule')).json();
      for (const r of need) {
        try {
          const e = (sch.events || []).find(x => ukLocal(x.date).date === r.d);
          if (!e) continue;
          const g = await (await fetch(ES + '/summary?event=' + e.id)).json();
          const ev = [];
          for (const k of g.keyEvents || []) {
            const ty = k.type?.type || '';
            const mine = String(k.team?.id) === '357';
            const nm = k.participants?.[0]?.athlete?.displayName || '';
            const min = String(k.clock?.displayValue || '').replace(/'/g, '');
            if (ty === 'own-goal' || /^own/.test(ty)) ev.push([mine ? 'L' : 'O', 'og', nm, min]);
            else if (/^goal|^penalty---scored/.test(ty) && k.scoringPlay !== false) ev.push([mine ? 'L' : 'O', ty.startsWith('penalty') ? 'pen' : 'g', nm, min]);
            else if (/red-card|yellow-red/.test(ty)) ev.push([mine ? 'L' : 'O', 'red', nm, min]);
          }
          ev.sort((x, y) => parseInt(x[3]) - parseInt(y[3]) || (String(x[3]).includes('+') ? 1 : 0) - (String(y[3]).includes('+') ? 1 : 0));
          const cnt = side => ev.filter(x => x[0] === side && ['g', 'pen', 'og'].includes(x[1])).length;
          if (cnt('L') === r.f && cnt('O') === r.a) { r.ev = ev; log.push('events ' + r.d); }   // only keep events that add up to the score
          else if (r.ev == null) r.ev = [];
        } catch (e) { console.error("espn", r.d, e.message); if (r.ev == null) r.ev = []; }
      }
    } catch (e) { console.error("espn-sched", e.message, e.cause?.message); for (const r of need) if (r.ev == null) r.ev = []; }
  }
  // scorers and assists
  try {
    const sc = await api('/competitions/PL/scorers?limit=200'); SC = sc;
    const mine = sc.scorers.filter(s => club(s.team.name) === 'Leeds United');
    if (mine.length) {
      const league = d.results.filter(r => r.comp === 'Premier League');
      const complete = league.every(r => (r.f + r.a === 0) || (r.ev && r.ev.filter(e => ['g', 'pen', 'og'].includes(e[1])).length === r.f + r.a));
      if (complete) {
        const c = {};
        for (const r of league) for (const e of r.ev) if (e[0] === 'L' && ['g', 'pen'].includes(e[1])) c[e[2]] = (c[e[2]] || 0) + 1;
        d.scorers = Object.entries(c).sort((a, b) => b[1] - a[1]);
      } else d.scorers = mine.filter(s => s.goals).map(s => [s.player.name, s.goals]);
      d.assists = mine.filter(s => s.assists).sort((a, b) => b.assists - a.assists).map(s => [s.player.name, s.assists]);
      d.players = d.players || {};
      for (const s of mine) {
        const key = Object.keys(d.players).find(k => fold(k) === fold(s.player.name)) || s.player.name;
        const p = d.players[key] = d.players[key] || {};
        if (p.apps !== s.playedMatches) delete p.mins;   // minutes are not in the free feed, so drop stale ones
        Object.assign(p, { apps: s.playedMatches, g: (d.scorers.find(x => fold(x[0]) === fold(s.player.name)) || [0, s.goals || 0])[1], a: s.assists || 0 });
      }
      log.push('scorers');
    }
  } catch (e) { /* optional */ }
  try { await buildPreview(d, m, SC); log.push('preview'); } catch (e) { console.warn('preview failed', e.message); }
  d.updated = today();
  return log;
}

const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
function strip(s) { s = s.replace(/<!\[CDATA\[|\]\]>/g, ''); s = unesc(s); s = s.replace(/<[^>]+>/g, ' '); return unesc(s).replace(/\s+/g, ' ').trim(); }
async function feed(url, defSrc) {
  const r = await fetch(url, { headers: { 'User-Agent': 'LS11-Lowdown/1.0' } });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  const xml = await r.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
    const b = m[1], g = tag => (b.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)) || [])[1] || '';
    let t = strip(g('title')); const full = strip(g('source')) || defSrc, src = full.split(' | ')[0];
    if (full && t.endsWith(' - ' + full)) t = t.slice(0, -(full.length + 3));
    const date = new Date(strip(g('pubDate')));
    let s = strip(g('description'));
    if (s === t || s.startsWith(t) || t.startsWith(s) || s.startsWith(t.slice(0, 30)) || /^https?:/.test(s) || s.length < 25) s = '';
    const mm = [...b.matchAll(/<media:(?:thumbnail|content)[^>]*url="([^"]+)"/g)];
    const im = ((mm.length ? mm[mm.length - 1] : null) || b.match(/<enclosure[^>]*type="image[^"]*"[^>]*url="([^"]+)"/) || b.match(/<enclosure[^>]*url="([^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/) || [])[1] || '';
    return { img: /^https:\/\//.test(unesc(im)) ? unesc(im) : '', t, s: s.slice(0, 220), date: isNaN(date) ? today() : date.toISOString().slice(0, 10), ts: +date || 0, src, url: strip(g('link')) };
  }).filter(i => i.t && /^https:\/\//.test(i.url));
}
let ALLNEWS = [];
async function news(d) {
  const feeds = [
    ['https://news.google.com/rss/search?q=%22Leeds+United%22+when:7d&hl=en-GB&gl=GB&ceid=GB:en', 'News'],
    ['https://feeds.bbci.co.uk/sport/football/teams/leeds-united/rss.xml', 'BBC Sport'],
    // direct publisher feeds carry cover images (each is optional: a failing feed is skipped)
    ['https://www.theguardian.com/football/leeds/rss', 'The Guardian'],
    ['https://www.yorkshireeveningpost.co.uk/sport/football/leeds-united/rss', 'Yorkshire Evening Post'],
    ['https://www.leeds-live.co.uk/sport/football/football-news/?service=rss', 'Leeds Live'],
    ['https://the72.co.uk/feed', 'The72'],
    ['https://www.footballleagueworld.co.uk/feed/', 'Football League World'],
    ['https://www.skysports.com/rss/12040', 'Sky Sports']   // general football feed with thumbnails; Leeds stories only (filtered below)
  ];
  let items = [];
  for (const [u, s] of feeds) { try { items.push(...await feed(u, s)); } catch (e) { console.warn('feed failed', e.message); } }
  const seen = new Set();
  const keep = new Map();
  for (const i of items.sort((a, b) => b.ts - a.ts)) {
    if (/football-league-world|footballleagueworld|the72|skysports\.com/i.test(i.url) && !/leeds/i.test(i.t + ' ' + i.s)) continue;   // general feeds: Leeds stories only
    const k = fold(i.t).slice(0, 50), o = keep.get(k);
    if (!o) keep.set(k, i); else if (!o.img && i.img) keep.set(k, { ...i, ts: o.ts });
  }
  items = [...keep.values()].sort((a, b) => b.ts - a.ts);
  ALLNEWS = items.filter(i => !/news\.google\./.test(i.url));   // every direct-link story, for the match report
  items = items.slice(0, 16);
  // other publishers' stories without an image: read og:image from the article page (direct links only, capped)
  let tried = 0;
  for (const i of items.filter(i => !i.img && i.src !== 'Leeds United' && !/news\.google\./.test(i.url))) {
    if (tried++ >= 10) break;
    try {
      const h = await (await fetch(i.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LS11-Lowdown/1.0)' }, signal: AbortSignal.timeout(8000) })).text();
      const m = h.match(/property="og:image"\s+content="([^"]+)"/) || h.match(/content="([^"]+)"\s+property="og:image"/);
      if (m && /^https:/.test(unesc(m[1]))) i.img = unesc(m[1]);
    } catch (e) { /* no image */ }
  }
  // official club stories: read the cover image (and the direct link) from the club's own article page
  for (const i of items.filter(i => i.src === 'Leeds United' && !i.img)) {
    try {
      const slug = fold(i.t).replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const h = await page('https://www.leedsunited.com/en/news/' + slug);
      const m = h.match(/property="og:image"\s+content="([^"]+)"/) || h.match(/content="([^"]+)"\s+property="og:image"/);
      if (m) { i.img = unesc(m[1]); i.url = 'https://www.leedsunited.com/en/news/' + slug; }
    } catch (e) { /* no image */ }
  }
  if (items.length >= 3) { d.news = items.map(({ t, s, date, src, url, img }) => ({ t, s, date, src, url, ...(img ? { img } : {}) })); return 'news ' + items.length; }
  return 'news kept';
}

// Match report: news and videos about the latest result (opponent name + dates after the match)
async function report(d) {
  const r = [...(d.results || [])].sort((a, b) => b.d.localeCompare(a.d))[0]; if (!r) return 'report none';
  const full = fold(r.opp).toLowerCase();
  const multi = /^(manchester|west|aston|crystal|nottingham|brighton|newcastle|sheffield|wolverhampton|tottenham|leicester|norwich|stoke|hull|ipswich|coventry|derby|cardiff|swansea|queens|preston|west bromwich)/.test(full);
  const key = multi ? full : full.split(' ')[0];
  const t0 = new Date(r.d + 'T00:00:00Z').getTime(), t1 = t0 + 5 * 864e5;
  const hit = t => fold(t).toLowerCase().includes(key);
  let pool = [];
  try { pool = await feed(`https://news.google.com/rss/search?q=%22Leeds+United%22+${encodeURIComponent(r.opp)}+when:7d&hl=en-GB&gl=GB&ceid=GB:en`, 'News'); } catch (e) { /* optional */ }
  const arts = [...pool, ...ALLNEWS, ...(d.news || []).map(n => ({ ...n, ts: new Date(n.date + 'T12:00:00Z').getTime() }))];
  const best = new Map();
  for (const i of arts) {
    if (i.ts < t0 || i.ts > t1 || !hit(i.t)) continue;
    const k = fold(i.t).replace(/ - [^-]+$/, '').slice(0, 40), o = best.get(k);
    const score = x => (x.img ? 2 : 0) + (/news\.google\./.test(x.url) ? 0 : 1);
    if (!o || score(i) > score(o)) best.set(k, { ...i, img: i.img || o?.img });
  }
  const news = [...best.values()].sort((a, b) => (b.img ? 1 : 0) - (a.img ? 1 : 0) || b.ts - a.ts).slice(0, 8)
    .map(i => ({ t: i.t, date: i.date, src: i.src, url: i.url, ...(i.img ? { img: i.img } : {}) }));
  for (const i of news.filter(i => !i.img && !/news\.google\./.test(i.url)).slice(0, 6)) {
    try { const h = await page(i.url); const m = h.match(/property="og:image"\s+content="([^"]+)"/) || h.match(/content="([^"]+)"\s+property="og:image"/); if (m && /^https:/.test(unesc(m[1]))) i.img = unesc(m[1]); } catch (e) { /* none */ }
  }
  const vids = (d.videos || []).filter(v => hit(v.t) && v.date >= r.d && new Date(v.date + 'T00:00:00Z').getTime() <= t1).slice(0, 8);
  d.report = { d: r.d, opp: r.opp, ha: r.ha, f: r.f, a: r.a, news, videos: vids };
  return `report ${news.length} articles ${vids.length} videos`;
}

// Latest YouTube videos from the channels listed in youtube-channels.json (keyless channel RSS feeds)
async function videos(d) {
  const chans = JSON.parse(await readFile(new URL('../youtube-channels.json', import.meta.url), 'utf8'));
  const all = [];
  for (const c of chans) {
    try {
      const r = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + c.id, { headers: { 'User-Agent': 'LS11-Lowdown/1.0' } });
      if (!r.ok) throw new Error(c.name + ' ' + r.status);
      const xml = await r.text();
      for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const g = tag => (m[1].match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1] || '';
        const t = strip(g('title')), id = g('yt:videoId'), pub = g('published');
        if (!t || !id || /#shorts?\b/i.test(t)) continue;
        // general football channels: keep only videos that mention Leeds, the manager or a current Leeds player
        if (!c.leedsOnly) {
          const txt = fold(t + ' ' + strip(g('media:description')));
          const names = (d.squad || []).map(x => fold(x[1]).split(' ').slice(-1)[0]).filter(n => n.length > 4 && !['james', 'wilson', 'justin'].includes(n));
          if (!/leeds|lufc|elland|farke|\bwhites\b/.test(txt) && !names.some(n => txt.includes(n))) continue;
        }
        all.push({ id, t, ch: c.name, ts: +new Date(pub), date: pub.slice(0, 10) });
      }
    } catch (e) { console.warn('youtube failed', e.message); }
  }
  // drop YouTube Shorts: /shorts/<id> answers 200 for a Short and redirects for a normal video (results are remembered)
  const known = d.shortsCheck = d.shortsCheck || {};
  const live = new Set(all.map(v => v.id));
  for (const k of Object.keys(known)) if (!live.has(k)) delete known[k];
  const seen = new Set(), per = {};
  const cand = all.sort((a, b) => b.ts - a.ts).filter(v => !seen.has(v.id) && seen.add(v.id)).slice(0, 70);
  for (const v of cand) {
    if (v.id in known) continue;
    try { const r = await fetch('https://www.youtube.com/shorts/' + v.id, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) }); known[v.id] = r.status === 200 ? 1 : 0; } catch (e) { /* unknown: keep */ }
  }
  const items = cand.filter(v => !known[v.id] && (per[v.ch] = (per[v.ch] || 0) + 1) <= 3).slice(0, 36);
  if (items.length >= 3) { d.videos = items.map(({ id, t, ch, date }) => ({ id, t, ch, date })); return 'videos ' + items.length; }
  return 'videos kept';
}

// Women's Division One North (FA Women's National League site) and U21 Premier League 2 (Crystal Palace's club site) tables.
// Both are plain server-rendered HTML. If a page changes shape or returns too few rows, the previous table is kept.
async function page(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LS11-Lowdown/1.0)' } });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.text();
}

// Women's fixtures and recent results, read from the club page on the FA Women's National League site.
async function womenMatches(d) {
  const h = await page('https://wnl.thefa.com/clubs/leeds-united');
  const t = unesc(h.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<img[^>]*>/g, '').replace(/<[^>]+>/g, '|')).replace(/\s+/g, ' ').replace(/\|\s*/g, '|').replace(/\|+/g, '|');
  const a = t.indexOf('Recent results|'), b = t.indexOf('Upcoming fixtures|'), c = t.indexOf('|Full table', b);
  if (a < 0 || b < 0) throw new Error('layout changed');
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const now = new Date(), cy = now.getUTCFullYear(), cm = now.getUTCMonth() + 1;
  const iso = (day, mon, future) => { let y = cy; if (!future && mon > cm + 1) y--; if (future && mon < cm - 1) y++; return `${y}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`; };
  const fix = n => n === 'Chester Le Street Town' ? 'Chester-le-Street Town' : n;
  const results = [], fixtures = [];
  for (const m of t.slice(a, b).matchAll(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (\w{3})\|([^|]+)\|(\d+)\|-\|(\d+)\|([^|]+)\|([HA])\|/g)) {
    const mon = MON[m[2]]; if (!mon) continue;
    results.push({ d: iso(+m[1], mon, false), opp: fix(m[6]), ha: m[7], f: +m[4], a: +m[5], comp: m[3].replace('Division 1 North', 'Division One North').replace(/’/g, "'") });
  }
  for (const m of t.slice(b, c > 0 ? c : undefined).matchAll(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (\w{3})\|([^|]+)\|vs\|(\d{2}:\d{2})\|([^|]+)\|([HA])\|/g)) {
    const mon = MON[m[2]]; if (!mon) continue;
    fixtures.push({ d: `${iso(+m[1], mon, true)} ${m[4]}`, opp: fix(m[5]), ha: m[6], comp: m[3].replace('Division 1 North', 'Division One North') });
  }
  if (!fixtures.length && !results.length) throw new Error('nothing parsed');
  const W = d.women; const keep = new Map((W.results || []).map(r => [r.d + r.opp, r]));
  for (const r of results) keep.set(r.d + r.opp, r);
  W.results = [...keep.values()].sort((x, y) => y.d.localeCompare(x.d)).slice(0, 8);
  W.fixtures = fixtures;
  const pp = [...t.slice(a, b).matchAll(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (\w{3})\|[^|]+\|P-P\|Postponed\|([^|]+)\|([HA])\|/g)].map(m => `${m[4] === 'H' ? 'Home' : 'Away'} game against ${fix(m[3])} on ${m[1]} ${m[2]} was postponed.`);
  W.note = pp.join(' ');
  return 'women matches ' + (results.length + fixtures.length);
}

// U21 fixtures and results, read from the club's own U21 pages (server-rendered HTML).
async function u21Matches(d) {
  const flat = async u => unesc((await page(u)).replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<img[^>]*>/g, '').replace(/<[^>]+>/g, '|')).replace(/\s+/g, ' ').replace(/\|\s*/g, '|').replace(/\|+/g, '|');
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const dt = (day, mon, yr) => `${yr}-${String(MON[mon]).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const nm = n => /U21$/.test(n) || /^(Fleetwood|Hartlepool|Oldham|Barnsley)/.test(n) ? n : n + ' U21';
  const yr = (new Date().getUTCMonth() >= 6 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1);
  const rt = await flat(`https://www.leedsunited.com/en/matches/u21s-team/results/english-premier-league-2/${yr}${yr + 1}-premier-league-2`);
  const results = [];
  for (const m of rt.matchAll(/\|([HA])\|(\d+)\|([^|]+)\|(\d+)\|([^|]+)\|(?:HT\|\d+\|-\|\d+\|)?[^|]*\|([^|]+)\|\d{2}:\d{2}\|\/\|(\d+)(?:st|nd|rd|th) (\w{3}) (\d{4})\|/g)) {
    const home = m[1] === 'H', hs = +m[2], as = +m[4];
    results.push({ d: dt(m[7], m[8], m[9]), opp: nm(home ? m[5] : m[3]), ha: m[1], f: home ? hs : as, a: home ? as : hs, comp: m[6] });
  }
  const ft = await flat('https://www.leedsunited.com/en/matches/u21s-team/fixtures');
  const fixtures = [];
  for (const m of ft.matchAll(/\|(?:Home|Away)\|([HA])\|([^|]+)\|[^|]+\|([^|]+)\|(\d{2}:\d{2})\|\/\|(\d+)(?:st|nd|rd|th) (\w{3}) (\d{4})\|/g)) fixtures.push({ d: `${dt(m[5], m[6], m[7])} ${m[4]}`, opp: nm(m[2]), ha: m[1], comp: m[3] });
  if (!results.length && !fixtures.length) throw new Error('nothing parsed');
  const U = d.u21, keep = new Map((U.results || []).map(r => [r.d + r.opp.replace(/ U21$/, ''), r]));
  for (const r of results) keep.set(r.d + r.opp.replace(/ U21$/, ''), r);
  U.results = [...keep.values()].sort((x, y) => y.d.localeCompare(x.d)).slice(0, 10);
  if (fixtures.length) U.fixtures = fixtures;
  U.src = ['Leeds United', 'https://www.leedsunited.com/en/matches/u21s-team/fixtures'];
  return 'u21 matches ' + (results.length + fixtures.length);
}

async function academyTables(d) {
  const out = [], stamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
  try {
    const h = await page('https://wnl.thefa.com/overview/division-1-north');
    const rows = [];
    for (const m of h.matchAll(/<tr class="league-division-table__row">([\s\S]*?)<\/tr>/g)) {
      const cell = k => { const x = m[1].match(new RegExp('data-column="' + k + '"[^>]*>([\\s\\S]*?)</(?:td|th)>')); return x ? x[1] : ''; };
      const name = strip((cell('Team').match(/title="([^"]+)"/) || [])[1] || '');
      const form = [...cell('Form').matchAll(/>([WDL])<\/b/g)].map(x => x[1]).join('');
      const n = k => parseInt(strip(cell(k)).replace('+', ''), 10);
      if (name && [n('GP'), n('GD'), n('P')].every(Number.isFinite)) rows.push({ row: [name === 'Chester Le Street Town' ? 'Chester-le-Street Town' : name, n('GP'), n('GD'), n('P')], form });
    }
    if (rows.length >= 8 && d.women) {
      d.women.table = rows.map(r => r.row); d.women.tableDate = 'Updated ' + stamp;
      const i = rows.findIndex(r => r.row[0] === 'Leeds United');
      if (i >= 0) Object.assign(d.women, { pos: ord(i + 1), pts: rows[i].row[3], pl: rows[i].row[1] }, rows[i].form ? { form: rows[i].form.slice(-5) } : {});
      out.push('women table');
    }
  } catch (e) { console.warn('women table failed', e.message); }
  try {
    const h = await page('https://www.cpfc.co.uk/matches/tables/under-21/premier-league-2-division-1/2026-27/');
    const t = unesc(h.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<img[^>]*>/g, '').replace(/<[^>]+>/g, '|')).replace(/\|\s*/g, '|').replace(/\|+/g, '|');
    const rows = [];
    for (const m of t.matchAll(/\|(\d{1,2})\|([^|]+)\|\2\|(\d+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)\|([+-]?\d+)\|(\d+)(?=\|)/g)) {
      const nm = m[2].replace(/ and /g, ' & ').replace(/^Birmingham U21$/, 'Birmingham City U21');
      const [p, w, dr, l, gf, ga, pt] = [3, 4, 5, 6, 7, 8, 10].map(i => +m[i]);
      rows.push([nm, p, gf - ga, w, dr, l, gf, ga, pt]);
    }
    if (rows.length >= 20 && d.u21) {
      d.u21.table = rows; d.u21.tableDate = 'Updated ' + stamp;
      const i = rows.findIndex(r => r[0] === 'Leeds United U21');
      if (i >= 0) Object.assign(d.u21, { pos: ord(i + 1), pts: rows[i][8], pl: rows[i][1] });
      out.push('u21 table');
    }
  } catch (e) { console.warn('u21 table failed', e.message); }
  return out.length ? out.join(', ') : 'academy tables kept';
}

// Per-player Premier League stats, summed from ESPN's match rosters (appearances, starts, minutes, goals, assists, cards, saves, clean sheets).
async function playerStats(d) {
  const ES = 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1';
  const sch = await (await fetch(ES + '/teams/357/schedule')).json();
  const league = (d.results || []).filter(r => r.comp === 'Premier League');
  const tot = {};
  let used = 0;
  const mnt = v => { const m = String(v || '').replace(/'/g, '').match(/^(\d+)(?:\+(\d+))?/); return m ? +m[1] + (+m[2] || 0) : 0; };
  for (const r of league) {
    const e = (sch.events || []).find(x => ukLocal(x.date).date === r.d);
    if (!e) continue;
    let g;
    try { g = await (await fetch(ES + '/summary?event=' + e.id)).json(); } catch { continue; }
    if (g.gameInfo?.attendance) r.att = g.gameInfo.attendance;
    if (g.gameInfo?.venue?.fullName) r.venue = g.gameInfo.venue.fullName;
    const side = (g.rosters || []).find(x => String(x.team?.id) === '357');
    if (!side) continue;
    used++;
    const T = {};   // minutes on/off per player in this match
    for (const x of side.roster) T[x.athlete.displayName] = { start: x.starter ? 0 : null, end: 90, x };
    for (const k of g.keyEvents || []) {
      if (k.type?.type !== 'substitution' || String(k.team?.id) !== '357') continue;
      const m = Math.min(mnt(k.clock?.displayValue), 90);
      for (const pt of k.participants || []) {
        const t = T[pt.athlete?.displayName]; if (!t) continue;
        if (t.start === null) t.start = m; else t.end = m;
      }
    }
    for (const k of g.keyEvents || []) {
      if (/red-card|yellow-red/.test(k.type?.type || '') && String(k.team?.id) === '357') { const t = T[k.participants?.[0]?.athlete?.displayName]; if (t) t.end = Math.min(t.end, mnt(k.clock?.displayValue)); }
    }
    for (const [name, t] of Object.entries(T)) {
      if (t.start === null) continue;   // unused sub
      const st = {}; for (const q of t.x.stats || []) st[q.name] = q.value || 0;
      const o = tot[name] = tot[name] || { apps: 0, starts: 0, mins: 0, g: 0, a: 0, y: 0, r: 0, saves: 0, cs: 0, pos: t.x.position?.abbreviation };
      const mins = Math.max(t.end - t.start, 0);
      o.apps++; o.starts += t.x.starter ? 1 : 0; o.mins += mins;
      o.g += st.totalGoals || 0; o.a += st.goalAssists || 0; o.y += st.yellowCards || 0; o.r += st.redCards || 0; o.saves += st.saves || 0;
      if (t.x.position?.abbreviation === 'G' && (st.goalsConceded || 0) === 0 && mins >= 60) o.cs++;
    }
  }
  if (!used) return 'player stats kept';
  d.players = d.players || {};
  let n = 0;
  for (const sq of d.squad || []) {
    const key = Object.keys(tot).find(k => fold(k) === fold(sq[1])) || Object.keys(tot).find(k => fold(k.split(' ').pop()) === fold(sq[1].split(' ').pop()) && fold(k[0]) === fold(sq[1][0]));
    const cur = d.players[sq[1]] = d.players[sq[1]] || {};
    if (!key) { if (cur.apps == null) Object.assign(cur, { apps: 0, starts: 0, mins: 0, g: 0, a: 0, y: 0, r: 0 }); continue; }
    const { pos, ...v } = tot[key]; Object.assign(cur, v); n++;
  }
  // assists: ESPN credits them per match, which is more complete than the football-data.org leaderboard
  d.assists = Object.entries(d.players).filter(([, v]) => v.a > 0).sort((x, y) => y[1].a - x[1].a || x[0].localeCompare(y[0])).map(([k, v]) => [k, v.a]);
  d.playersSrc = ['ESPN match data (league games only)', 'https://www.espn.com/soccer/team/_/id/357/leeds-united'];
  return 'player stats ' + n;
}

const d = JSON.parse(await readFile(FILE, 'utf8'));
const log = [];
await loadFpl();
if (KEY) { try { log.push(...await football(d)); } catch (e) { console.error('football-data failed:', e.message); process.exitCode = 0; } }
else console.warn('No FOOTBALL_DATA_KEY set: skipping fixtures, results and table.');
try { log.push(await buildSquad(d)); } catch (e) { console.warn('squad failed', e.message); }
log.push(leedsInjuries(d));
log.push(await news(d));
log.push(await videos(d));
try { log.push(await report(d)); } catch (e) { console.warn('report failed', e.message); }
log.push(await academyTables(d));
try { log.push(await womenMatches(d)); } catch (e) { console.warn('women matches failed', e.message); }
try { log.push(await u21Matches(d)); } catch (e) { console.warn('u21 matches failed', e.message); }
try { log.push(await playerStats(d)); } catch (e) { console.warn('player stats failed', e.message); }
d.updatedAt = new Date().toISOString();
const out = JSON.stringify(d, null, 1);
await writeFile(FILE, out);
console.log('refreshed:', log.join(', '));
