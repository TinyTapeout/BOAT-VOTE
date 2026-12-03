/** @OnlyCurrentDoc */

/**
 * BOAT 26 favourites vote: the storage side.
 *
 * Paste this into the Apps Script editor of a Google Sheet
 * (Extensions > Apps Script), run setup() once, then deploy as a web app.
 * See README.md for the full steps.
 *
 * Ballots live in the "Voters" tab. Settings and the admin key live in
 * Script properties (Project Settings > Script properties).
 *
 * @OnlyCurrentDoc (first line) limits the script to this one spreadsheet.
 */

const MAX_PICKS = 10;
const MAX_NAME = 80;
const SHEET = 'Voters';
const HEAD = ['token', 'name', 'created', 'picks', 'updated',
  'rank 1', 'rank 2', 'rank 3', 'rank 4', 'rank 5', 'rank 6', 'rank 7', 'rank 8', 'rank 9', 'rank 10'];
const DEFAULT_CONFIG = { open: true, revealed: false, budget: 69, nogo: [] };

/** Run once from the editor. Creates the Voters tab and the admin key. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEET) || ss.insertSheet(SHEET);
  if (sh.getLastRow() === 0) sh.appendRow(HEAD);
  sh.setFrozenRows(1);
  sh.getRange('A:E').setNumberFormat('@'); // keep tokens and timestamps as plain text
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_KEY')) {
    props.setProperty('ADMIN_KEY', Utilities.getUuid().replace(/-/g, ''));
  }
  Logger.log('Admin key: ' + props.getProperty('ADMIN_KEY'));
  Logger.log('Admin link: <your GitHub Pages URL>?admin=' + props.getProperty('ADMIN_KEY'));
}

/* ---------- web app entry points ---------- */

function doGet(e) {
  // Only the public settings are readable by GET, so keys never end up in URLs.
  return handle_({ action: 'public' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return out_({ ok: false, status: 400, error: 'Invalid request' });
  }
  if (!body || typeof body !== 'object') return out_({ ok: false, status: 400, error: 'Invalid request' });
  return handle_(body);
}

function handle_(b) {
  try {
    return out_(Object.assign({ ok: true }, route_(b)));
  } catch (err) {
    if (err && err.status) return out_({ ok: false, status: err.status, error: err.message });
    console.error(err);
    return out_({ ok: false, status: 500, error: 'Something went wrong on the vote service. Try again.' });
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(status, message) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

function route_(b) {
  switch (b.action) {
    case 'public': return { config: publicConfig_(config_()), maxPicks: MAX_PICKS };
    case 'me': {
      const v = findVoter_(b.v);
      return { name: v.name, picks: v.picks };
    }
    case 'ballot': return saveBallot_(b.v, b.picks);
    case 'shuttle': return shuttle_();
    case 'results': {
      if (!config_().revealed) fail_(403, "Results haven't been shared yet");
      return { ballots: voters_().map(v => v.picks).filter(p => p.length) };
    }
    case 'admin':
      requireAdmin_(b);
      return { config: config_(), voters: voters_().map(v => ({ token: v.token, name: v.name, created: v.created, picks: v.picks, updated: v.updated })) };
    case 'config':
      requireAdmin_(b);
      return { config: setConfig_(b.patch || {}) };
    case 'addVoter':
      requireAdmin_(b);
      return addVoter_(b.name);
    case 'removeVoter':
      requireAdmin_(b);
      return removeVoter_(b.token);
    default:
      fail_(400, 'Unknown action');
  }
}

/* ---------- settings ---------- */

function config_() {
  const raw = PropertiesService.getScriptProperties().getProperty('CONFIG');
  let saved = {};
  try { saved = raw ? JSON.parse(raw) : {}; } catch (e) { saved = {}; }
  return Object.assign({}, DEFAULT_CONFIG, saved);
}

function publicConfig_(c) {
  return { open: c.open, revealed: c.revealed, budget: c.budget, nogo: c.nogo };
}

function setConfig_(patch) {
  return withLock_(() => {
    const c = config_();
    if ('open' in patch) c.open = !!patch.open;
    if ('revealed' in patch) c.revealed = !!patch.revealed;
    if ('budget' in patch) {
      const n = patch.budget;
      if (typeof n !== 'number' || n !== Math.floor(n) || n < 1 || n > 1000) fail_(400, 'Budget must be a whole number of tiles');
      c.budget = n;
    }
    if ('nogo' in patch) {
      if (!Array.isArray(patch.nogo) || !patch.nogo.every(isId_)) fail_(400, 'Invalid no-go list');
      const known = candidateIds_();
      if (known && patch.nogo.some(id => known.indexOf(id) < 0)) fail_(400, 'Unknown design in no-go list');
      c.nogo = Array.from(new Set(patch.nogo)).sort();
    }
    PropertiesService.getScriptProperties().setProperty('CONFIG', JSON.stringify(c));
    return c;
  });
}

function requireAdmin_(b) {
  const key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!key || typeof b.key !== 'string' || !safeEqual_(b.key, key)) fail_(401, 'Admin key not recognised');
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/* ---------- what's already on the shuttle ---------- */

const SHUTTLE = 'ttboat26';
const STATS_URL = 'https://app.tinytapeout.com/api/shuttles/submission-stats';

/**
 * The top modules already submitted to the BOAT shuttle. The Tiny Tapeout API
 * can't be called from a browser on another site, so the script fetches it and
 * keeps only this shuttle's entries, cached for 5 minutes.
 */
function shuttle_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('shuttle');
  if (hit) return JSON.parse(hit);
  const res = UrlFetchApp.fetch(STATS_URL, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) fail_(502, "Couldn't reach the Tiny Tapeout API");
  let data;
  try { data = JSON.parse(res.getContentText()); } catch (e) { fail_(502, 'The Tiny Tapeout API sent an unreadable reply'); }
  const sh = (data.shuttles || []).find(s => s.slug === SHUTTLE);
  if (!sh) fail_(502, 'Shuttle ' + SHUTTLE + ' not found in the Tiny Tapeout API');
  const out = {
    shuttle: SHUTTLE,
    tilesUsed: sh.tiles_used,
    tilesTotal: sh.tiles_total,
    checked: new Date().toISOString(),
    projects: (data.submissions || [])
      .filter(p => p.shuttle_id === sh.id)
      .map(p => ({ module: String(p.top_module), tiles: p.tile_count })),
  };
  cache.put('shuttle', JSON.stringify(out), 300);
  return out;
}

/* ---------- candidates (optional check against the published list) ---------- */

function isId_(x) {
  return typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x);
}

/** If the CANDIDATES_URL script property is set, picks are checked against that list. */
function candidateIds_() {
  const url = PropertiesService.getScriptProperties().getProperty('CANDIDATES_URL');
  if (!url) return null;
  const cache = CacheService.getScriptCache();
  let ids = cache.get('candidate_ids');
  if (!ids) {
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return null;
    try {
      ids = JSON.stringify(JSON.parse(res.getContentText()).map(c => c.id));
    } catch (e) {
      return null;
    }
    cache.put('candidate_ids', ids, 300);
  }
  return JSON.parse(ids);
}

/* ---------- voters and ballots ---------- */

function sheet_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET);
  if (!sh) fail_(500, 'The Voters tab is missing. Run setup() in the script editor.');
  return sh;
}

function text_(v) {
  return v instanceof Date ? v.toISOString() : String(v == null ? '' : v);
}

function voters_() {
  const sh = sheet_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 5).getValues().map((r, i) => {
    let picks = [];
    try { picks = r[3] ? JSON.parse(r[3]) : []; } catch (e) { picks = []; }
    if (!Array.isArray(picks)) picks = [];
    return { row: i + 2, token: text_(r[0]), name: text_(r[1]), created: text_(r[2]), picks: picks.filter(isId_), updated: text_(r[4]) };
  }).filter(v => v.token);
}

function findVoter_(token) {
  if (typeof token !== 'string' || !token) fail_(404, "This voting link isn't recognised");
  const v = voters_().find(x => x.token === token);
  if (!v) fail_(404, "This voting link isn't recognised");
  return v;
}

function saveBallot_(token, picks) {
  return withLock_(() => {
    const v = findVoter_(token);
    const c = config_();
    if (!c.open) fail_(409, 'Voting is closed');
    if (!Array.isArray(picks) || picks.length > MAX_PICKS) fail_(400, 'Pick at most ' + MAX_PICKS + ' designs');
    if (!picks.every(isId_)) fail_(400, 'Invalid pick');
    if (new Set(picks).size !== picks.length) fail_(400, 'Each design can only be ranked once');
    const known = candidateIds_();
    if (picks.some(p => c.nogo.indexOf(p) >= 0 || (known && known.indexOf(p) < 0))) {
      fail_(400, 'One of your picks is no longer on the ballot. Reload and try again.');
    }
    const ranks = picks.concat(Array(MAX_PICKS - picks.length).fill(''));
    sheet_().getRange(v.row, 4, 1, 2 + MAX_PICKS).setValues([[JSON.stringify(picks), new Date().toISOString()].concat(ranks)]);
    return { name: v.name, picks: picks };
  });
}

function addVoter_(name) {
  // Strip leading = + - @ so Sheets never reads a name as a formula.
  name = String(name == null ? '' : name).trim().replace(/^[=+\-@\s]+/, '');
  if (!name || name.length > MAX_NAME) fail_(400, 'Give the voter a name (up to ' + MAX_NAME + ' characters)');
  return withLock_(() => {
    const token = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
    sheet_().appendRow([token, name, new Date().toISOString(), '', ''].concat(Array(MAX_PICKS).fill('')));
    return { token: token };
  });
}

function removeVoter_(token) {
  return withLock_(() => {
    const v = findVoter_(token);
    sheet_().deleteRow(v.row);
    return { removed: true };
  });
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_(503, 'The vote service is busy. Try again in a moment.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}
