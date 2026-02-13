// =============================================================================
// State
// =============================================================================

// App's built-in trail threshold defaults (never changes at runtime)
// Precip values in mm: A=3.0in→76.2mm, D=0.3in→7.62mm, F=0.5in→12.7mm, H=0.5in→12.7mm
// Day values: B=3d, C=1d, E=2d, G=2d
const TRAIL_DEFAULTS = { A: 76.2, B: 3, C: 1, D: 7.62, E: 2, F: 12.7, G: 2, H: 12.7 };

const state = {
  locations: [],       // { id, name, country, lat, lon, weather, trailOverrides, useGlobalTrail }
  unit: 'F',           // 'F' or 'C'
  timezone: 'auto',    // 'auto' or IANA timezone string
  provider: 'weatherapi',
  apiKeys: {},         // { weatherapi: '...', openweathermap: '...' } (plaintext in memory)
  savedLocations: [],
  trailDefaults: { ...TRAIL_DEFAULTS },
};

const MAX_LOCATIONS = 4;
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

const COMMON_TIMEZONES = [
  { value: 'auto', label: 'Auto (location timezone)' },
  { value: 'America/New_York', label: 'US Eastern' },
  { value: 'America/Chicago', label: 'US Central' },
  { value: 'America/Denver', label: 'US Mountain' },
  { value: 'America/Los_Angeles', label: 'US Pacific' },
  { value: 'America/Anchorage', label: 'US Alaska' },
  { value: 'Pacific/Honolulu', label: 'US Hawaii' },
  { value: 'Europe/London', label: 'UK / GMT' },
  { value: 'Europe/Paris', label: 'Central Europe' },
  { value: 'Asia/Tokyo', label: 'Japan' },
  { value: 'Australia/Sydney', label: 'Australia Eastern' },
  { value: 'UTC', label: 'UTC' },
];

const PROVIDER_INFO = {
  'open-meteo': {
    name: 'Open-Meteo',
    icon: '🌍',
    needsKey: false,
    note: 'Free & open-source. Best coverage: current, 7-day history, 7-day forecast with precipitation amounts. No key needed.',
    tip: 'Best for trail readiness — only provider with 7-day precipitation history.',
    hasHistory: true,
  },
  'weatherapi': {
    name: 'WeatherAPI.com',
    icon: '⚡',
    needsKey: true,
    keyField: 'weatherapi',
    note: 'Fast and accurate. Free tier: current + 3-day forecast + 7-day history.',
    tip: 'Recommended — accurate forecasts, fast response, generous free tier.',
    hasHistory: true,
    forecastDays: 3,
  },
  'openweathermap': {
    name: 'OpenWeatherMap',
    icon: '🌦️',
    needsKey: true,
    keyField: 'openweathermap',
    note: 'Widely used. Free tier: current + 5-day forecast (3-hour intervals aggregated daily).',
    tip: 'Good alternative with 5-day forecast. New keys can take a few hours to activate.',
    hasHistory: false,
    forecastDays: 5,
  },
  'synoptic': {
    name: 'Synoptic',
    icon: '📡',
    needsKey: true,
    keyField: 'synoptic',
    note: 'Station-based observations from 170k+ stations. Current conditions + 7-day precip history from nearest station. Forecast via Open-Meteo.',
    tip: 'Great for hyper-local conditions from nearby weather stations.',
    hasHistory: true,
    forecastDays: 7,
  },
};

// =============================================================================
// Key Obfuscation (NOT encryption — just deters casual snooping in localStorage)
// =============================================================================
function obfuscate(plaintext) {
  // Simple reversible obfuscation: reverse + base64.
  // This is NOT secure encryption — it only prevents keys from being
  // visible in plaintext when casually browsing localStorage.
  const reversed = plaintext.split('').reverse().join('');
  return btoa(reversed);
}

function deobfuscate(encoded) {
  try {
    const reversed = atob(encoded);
    return reversed.split('').reverse().join('');
  } catch { return ''; }
}

// =============================================================================
// DOM Elements
// =============================================================================
const searchInput = document.getElementById('location-search');
const searchResults = document.getElementById('search-results');
const comparisonGrid = document.getElementById('comparison-grid');
const emptyState = document.getElementById('empty-state');
const unitToggle = document.getElementById('unit-toggle');
const savedSelect = document.getElementById('saved-locations');
const tzSelect = document.getElementById('timezone-select');
const settingsBtn = document.getElementById('settings-btn');
const settingsOverlay = document.getElementById('settings-overlay');
const settingsCloseBtn = document.getElementById('settings-close');
const providerSelect = document.getElementById('provider-select');
const providerNote = document.getElementById('provider-note');
const settingsSave = document.getElementById('settings-save');
const settingsError = document.getElementById('settings-error');
const footerProvider = document.getElementById('footer-provider');
const activeProviderSelect = document.getElementById('active-provider-select');

const keyInputs = {
  weatherapi: document.getElementById('key-weatherapi'),
  openweathermap: document.getElementById('key-openweathermap'),
  synoptic: document.getElementById('key-synoptic'),
};

const keyStatuses = {
  weatherapi: document.getElementById('status-weatherapi'),
  openweathermap: document.getElementById('status-openweathermap'),
  synoptic: document.getElementById('status-synoptic'),
};

// =============================================================================
// Init
// =============================================================================
function init() {
  loadPreferences();
  updateUnitButton();
  renderSavedDropdown();
  renderTimezoneDropdown();
  updateProviderUI();
  updateFooter();

  searchInput.addEventListener('input', debounce(handleSearch, 350));
  searchInput.addEventListener('keydown', handleSearchKeydown);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrap')) hideResults();
  });
  unitToggle.addEventListener('click', toggleUnit);
  savedSelect.addEventListener('change', handleSavedSelect);
  tzSelect.addEventListener('change', handleTimezoneChange);

  settingsBtn.addEventListener('click', openSettings);
  activeProviderSelect.addEventListener('change', handleProviderSwitch);
  settingsCloseBtn.addEventListener('click', closeSettings);
  settingsOverlay.addEventListener('click', (e) => {
    if (e.target === settingsOverlay) closeSettings();
  });
  providerSelect.addEventListener('change', updateProviderUI);
  settingsSave.addEventListener('click', saveSettings);

  // Trail defaults reset button
  const trailResetBtn = document.getElementById('trail-defaults-reset');
  if (trailResetBtn) {
    trailResetBtn.addEventListener('click', () => {
      state.trailDefaults = { ...TRAIL_DEFAULTS };
      saveTrailDefaults();
      populateTrailDefaults();
    });
  }

  // Key visibility toggles
  document.querySelectorAll('.key-toggle-vis').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (input) {
        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';
        btn.textContent = isPassword ? '🙈' : '👁';
      }
    });
  });

  updateEmptyState();
  restoreActiveLocations();
}

// =============================================================================
// LocalStorage
// =============================================================================
function loadPreferences() {
  const unit = localStorage.getItem('tw-unit');
  if (unit === 'C' || unit === 'F') state.unit = unit;

  const tz = localStorage.getItem('tw-timezone');
  if (tz) state.timezone = tz;

  const provider = localStorage.getItem('tw-provider');
  if (provider && PROVIDER_INFO[provider]) state.provider = provider;

  // Load obfuscated keys
  try {
    const raw = localStorage.getItem('tw-k');
    if (raw) {
      const parsed = JSON.parse(raw);
      for (const [k, v] of Object.entries(parsed)) {
        state.apiKeys[k] = deobfuscate(v);
      }
    }
  } catch {}

  // Migrate plaintext keys from old format
  try {
    const old = localStorage.getItem('tw-apikeys');
    if (old) {
      const parsed = JSON.parse(old);
      for (const [k, v] of Object.entries(parsed)) {
        if (v && !state.apiKeys[k]) state.apiKeys[k] = v;
      }
      localStorage.removeItem('tw-apikeys');
      saveApiKeys(); // re-save obfuscated
    }
  } catch {}

  const saved = localStorage.getItem('tw-saved');
  if (saved) {
    try { state.savedLocations = JSON.parse(saved); } catch {}
  }

  // Load trail defaults
  try {
    const td = localStorage.getItem('tw-trail-defaults');
    if (td) {
      const parsed = JSON.parse(td);
      state.trailDefaults = { ...TRAIL_DEFAULTS, ...parsed };
    }
  } catch {}
}

function saveUnit() { localStorage.setItem('tw-unit', state.unit); }
function saveTimezone() { localStorage.setItem('tw-timezone', state.timezone); }
function saveProvider() { localStorage.setItem('tw-provider', state.provider); }
function saveFavorites() { localStorage.setItem('tw-saved', JSON.stringify(state.savedLocations)); }

function saveTrailDefaults() { localStorage.setItem('tw-trail-defaults', JSON.stringify(state.trailDefaults)); }

function saveApiKeys() {
  const obfuscated = {};
  for (const [k, v] of Object.entries(state.apiKeys)) {
    if (v) obfuscated[k] = obfuscate(v);
  }
  localStorage.setItem('tw-k', JSON.stringify(obfuscated));
}

function saveActiveLocations() {
  const locs = state.locations.map(l => ({
    name: l.name, country: l.country, lat: l.lat, lon: l.lon,
    trailOverrides: l.trailOverrides || null,
    useGlobalTrail: l.useGlobalTrail !== false,
  }));
  localStorage.setItem('tw-active', JSON.stringify(locs));
}

async function restoreActiveLocations() {
  try {
    const raw = localStorage.getItem('tw-active');
    if (!raw) return;
    const locs = JSON.parse(raw);
    if (!Array.isArray(locs) || locs.length === 0) return;
    for (const s of locs) {
      if (!s.lat || !s.lon) continue;
      const loc = {
        id: Date.now() + Math.random(),
        name: s.name,
        country: s.country,
        lat: s.lat,
        lon: s.lon,
        weather: null,
        trailOverrides: s.trailOverrides || null,
        useGlobalTrail: s.useGlobalTrail !== false,
      };
      state.locations.push(loc);
      updateEmptyState();
      renderCard(loc);
    }
    for (const loc of state.locations) {
      await fetchWeather(loc);
    }
  } catch {}
}

// =============================================================================
// Settings Panel
// =============================================================================
function openSettings() {
  providerSelect.value = state.provider;
  updateProviderUI();

  // Populate key inputs
  for (const [id, input] of Object.entries(keyInputs)) {
    input.value = state.apiKeys[id] || '';
    input.type = 'password';
  }

  // Reset statuses
  for (const el of Object.values(keyStatuses)) {
    el.textContent = '';
    el.className = 'key-status';
  }

  // Show saved key status
  for (const [id, input] of Object.entries(keyInputs)) {
    if (state.apiKeys[id]) {
      setKeyStatus(id, 'Saved key loaded', 'valid');
    }
  }

  // Populate trail threshold inputs
  populateTrailDefaults();

  settingsError.classList.add('hidden');
  settingsOverlay.classList.remove('hidden');
}

function populateTrailDefaults() {
  const t = state.trailDefaults;
  const toDisp = state.unit === 'C' ? (v) => v.toFixed(1) : (v) => (v * 0.03937).toFixed(1);
  const fields = { A: 'td-A', B: 'td-B', C: 'td-C', D: 'td-D', E: 'td-E', F: 'td-F', G: 'td-G', H: 'td-H' };
  const precipKeys = ['A', 'D', 'F', 'H'];
  for (const [key, id] of Object.entries(fields)) {
    const el = document.getElementById(id);
    if (el) el.value = precipKeys.includes(key) ? toDisp(t[key]) : t[key];
  }
  // Update unit labels
  document.querySelectorAll('.trail-defaults-group .threshold-unit').forEach(el => {
    el.textContent = precipUnit();
  });
}

function closeSettings() {
  settingsOverlay.classList.add('hidden');
}

function updateProviderUI() {
  const p = providerSelect.value;
  const info = PROVIDER_INFO[p];

  // Update note with tip
  providerNote.innerHTML = `${esc(info.note)}<br><em style="color:var(--color-text)">${esc(info.tip)}</em>`;

  // Highlight which keys are needed
  for (const [id, input] of Object.entries(keyInputs)) {
    const group = input.closest('.setting-group');
    const isNeeded = info.needsKey && info.keyField === id;
    group.style.borderLeft = isNeeded ? '3px solid var(--color-accent)' : 'none';
    group.style.paddingLeft = isNeeded ? '0.75rem' : '0';
  }
}

function setKeyStatus(provider, msg, cls) {
  const el = keyStatuses[provider];
  if (!el) return;
  el.textContent = msg;
  el.className = 'key-status ' + (cls || '');
}

async function saveSettings() {
  const p = providerSelect.value;
  const info = PROVIDER_INFO[p];

  settingsError.classList.add('hidden');

  // Read keys from inputs
  const newKeys = {};
  for (const [id, input] of Object.entries(keyInputs)) {
    const val = input.value.trim();
    if (val) newKeys[id] = val;
  }

  // Validate key for selected provider if it needs one
  if (info.needsKey) {
    const keyId = info.keyField;
    const key = newKeys[keyId];
    if (!key) {
      settingsError.textContent = `${info.name} requires an API key. Paste your key in the ${info.name} field above.`;
      settingsError.classList.remove('hidden');
      setKeyStatus(keyId, 'Key required for selected provider', 'invalid');
      return;
    }

    // Validate the key with a test API call
    setKeyStatus(keyId, 'Validating key...', 'checking');
    settingsSave.disabled = true;
    settingsSave.textContent = 'Validating...';
    const result = await validateApiKey(keyId, key);
    settingsSave.disabled = false;
    settingsSave.textContent = 'Save & Reload Data';

    if (!result.valid) {
      setKeyStatus(keyId, result.message, 'invalid');
      settingsError.textContent = result.message;
      settingsError.classList.remove('hidden');
      return;
    }
    setKeyStatus(keyId, 'Key is valid', 'valid');
  }

  // Also validate the other key if it was entered (so user gets feedback)
  for (const [id, key] of Object.entries(newKeys)) {
    if (info.needsKey && id === info.keyField) continue; // already validated
    if (key && key !== state.apiKeys[id]) {
      setKeyStatus(id, 'Validating key...', 'checking');
      const result = await validateApiKey(id, key);
      setKeyStatus(id, result.valid ? 'Key is valid' : result.message, result.valid ? 'valid' : 'invalid');
    }
  }

  // Save trail thresholds
  const toMm = state.unit === 'C' ? 1 : 25.4;
  const tdEls = {};
  for (const id of ['A','B','C','D','E','F','G','H']) {
    tdEls[id] = document.getElementById('td-' + id);
  }
  if (Object.values(tdEls).every(Boolean)) {
    const precipKeys = ['A', 'D', 'F', 'H'];
    const vals = {};
    for (const [k, el] of Object.entries(tdEls)) {
      const v = parseFloat(el.value) || 0;
      vals[k] = precipKeys.includes(k) ? v * toMm : v;
    }
    state.trailDefaults = vals;
    saveTrailDefaults();
  }

  // Save everything
  state.apiKeys = newKeys;
  saveApiKeys();
  state.provider = p;
  saveProvider();
  updateFooter();
  closeSettings();
  refetchAll();
}

async function validateApiKey(provider, key) {
  try {
    if (provider === 'weatherapi') {
      const res = await fetch(
        `https://api.weatherapi.com/v1/current.json?key=${encodeURIComponent(key)}&q=London&aqi=no`
      );
      if (res.status === 401 || res.status === 403) {
        return { valid: false, message: 'WeatherAPI.com key is invalid or expired. Check your key at weatherapi.com/my.' };
      }
      if (!res.ok) {
        return { valid: false, message: `WeatherAPI.com returned error ${res.status}. Try again later.` };
      }
      return { valid: true };
    }

    if (provider === 'openweathermap') {
      const res = await fetch(
        `https://api.openweathermap.org/data/2.5/weather?q=London&units=metric&appid=${encodeURIComponent(key)}`
      );
      if (res.status === 401) {
        return { valid: false, message: 'OpenWeatherMap key is invalid. New keys can take up to 2 hours to activate.' };
      }
      if (!res.ok) {
        return { valid: false, message: `OpenWeatherMap returned error ${res.status}. Try again later.` };
      }
      return { valid: true };
    }

    if (provider === 'synoptic') {
      const res = await fetch(
        `https://api.synopticdata.com/v2/stations/latest?token=${encodeURIComponent(key)}&radius=40.76,-111.84,5&vars=air_temp&limit=1`
      );
      if (!res.ok) {
        return { valid: false, message: `Synoptic API returned error ${res.status}. Check your token.` };
      }
      const data = await res.json();
      if (data.SUMMARY?.RESPONSE_CODE === 2) {
        return { valid: false, message: 'Synoptic token is invalid or expired. Check your token at synopticdata.com.' };
      }
      return { valid: true };
    }

    return { valid: true };
  } catch (err) {
    return { valid: false, message: 'Network error during validation. Check your connection and try again.' };
  }
}

function updateFooter() {
  const info = PROVIDER_INFO[state.provider];
  footerProvider.textContent = `${info.icon} ${info.name}`;
  activeProviderSelect.value = state.provider;
}

async function handleProviderSwitch() {
  const newProvider = activeProviderSelect.value;
  const info = PROVIDER_INFO[newProvider];

  // Check if the new provider needs a key and we don't have one
  if (info.needsKey) {
    const key = state.apiKeys[info.keyField];
    if (!key) {
      // Revert dropdown and open settings so user can add key
      activeProviderSelect.value = state.provider;
      openSettings();
      providerSelect.value = newProvider;
      updateProviderUI();
      return;
    }
  }

  state.provider = newProvider;
  saveProvider();
  updateFooter();
  // Sync settings panel dropdown
  providerSelect.value = newProvider;
  updateProviderUI();
  // Reload data with new provider
  if (state.locations.length > 0) {
    await refetchAll();
  }
}

// =============================================================================
// Unit Toggle
// =============================================================================
function toggleUnit() {
  state.unit = state.unit === 'F' ? 'C' : 'F';
  saveUnit();
  updateUnitButton();
  rerenderAllCards();
}

function updateUnitButton() {
  unitToggle.textContent = state.unit === 'F' ? '°F / in' : '°C / mm';
}

function toDisplay(tempC) {
  if (tempC == null) return '--';
  if (state.unit === 'C') return Math.round(tempC);
  return Math.round(tempC * 9 / 5 + 32);
}

function unitLabel() { return '°' + state.unit; }

function precipToDisplay(mm) {
  if (state.unit === 'C') return mm;
  return mm * 0.03937;
}

function precipUnit() { return state.unit === 'C' ? 'mm' : 'in'; }

function formatPrecip(mm) {
  if (mm == null) return '--';
  const val = precipToDisplay(mm);
  return state.unit === 'C' ? val.toFixed(1) : val.toFixed(2);
}

function windToDisplay(kmh) {
  if (kmh == null) return null;
  if (state.unit === 'C') return Math.round(kmh);
  return Math.round(kmh * 0.621371);
}

function windUnit() { return state.unit === 'C' ? 'km/h' : 'mph'; }

// =============================================================================
// Timezone
// =============================================================================
function renderTimezoneDropdown() {
  tzSelect.innerHTML = '';
  COMMON_TIMEZONES.forEach(tz => {
    const opt = document.createElement('option');
    opt.value = tz.value;
    opt.textContent = tz.label;
    if (tz.value === state.timezone) opt.selected = true;
    tzSelect.appendChild(opt);
  });
}

function handleTimezoneChange() {
  state.timezone = tzSelect.value;
  saveTimezone();
  refetchAll();
}

async function refetchAll() {
  for (const loc of state.locations) {
    const card = document.getElementById(`card-${loc.id}`);
    if (card) {
      card.querySelector('.card-body').innerHTML = '<div class="card-loading"><div class="spinner"></div></div>';
    }
  }
  for (const loc of state.locations) {
    await fetchWeather(loc);
  }
}

// =============================================================================
// Search (always uses Open-Meteo geocoding regardless of provider)
// =============================================================================
let activeResultIndex = -1;

async function handleSearch() {
  const q = searchInput.value.trim();
  if (q.length < 2) { hideResults(); return; }
  try {
    const res = await fetch(`${GEOCODING_URL}?name=${encodeURIComponent(q)}&count=6&language=en`);
    const data = await res.json();
    if (!data.results || data.results.length === 0) { hideResults(); return; }
    showResults(data.results);
  } catch { hideResults(); }
}

function showResults(results) {
  activeResultIndex = -1;
  searchResults.innerHTML = '';
  results.forEach((r, i) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.dataset.index = i;
    const region = [r.admin1, r.country].filter(Boolean).join(', ');
    li.innerHTML = `${esc(r.name)} <span class="country">${esc(region)}</span>`;
    li.addEventListener('click', () => selectResult(r));
    searchResults.appendChild(li);
  });
  searchResults.hidden = false;
  searchResults._results = results;
}

function hideResults() {
  searchResults.hidden = true;
  searchResults.innerHTML = '';
  activeResultIndex = -1;
}

function handleSearchKeydown(e) {
  if (searchResults.hidden) return;
  const items = searchResults.querySelectorAll('li');
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    activeResultIndex = Math.min(activeResultIndex + 1, items.length - 1);
    updateActiveResult(items);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    activeResultIndex = Math.max(activeResultIndex - 1, 0);
    updateActiveResult(items);
  } else if (e.key === 'Enter' && activeResultIndex >= 0) {
    e.preventDefault();
    selectResult(searchResults._results[activeResultIndex]);
  } else if (e.key === 'Escape') { hideResults(); }
}

function updateActiveResult(items) {
  items.forEach((li, i) => li.classList.toggle('active', i === activeResultIndex));
}

async function selectResult(r) {
  hideResults();
  searchInput.value = '';
  if (state.locations.length >= MAX_LOCATIONS) {
    alert(`Maximum ${MAX_LOCATIONS} locations. Remove one first.`);
    return;
  }
  if (state.locations.some(l => l.lat === r.latitude && l.lon === r.longitude)) return;
  const loc = {
    id: Date.now(),
    name: r.name,
    country: [r.admin1, r.country].filter(Boolean).join(', '),
    lat: r.latitude,
    lon: r.longitude,
    weather: null,
    trailOverrides: null,
    useGlobalTrail: true,
  };
  state.locations.push(loc);
  saveActiveLocations();
  updateEmptyState();
  renderCard(loc);
  await fetchWeather(loc);
}

// =============================================================================
// Weather Fetching — dispatches to the active provider
// =============================================================================
async function fetchWeather(loc) {
  const info = PROVIDER_INFO[state.provider];

  // Pre-flight: check key before making request
  if (info.needsKey) {
    const key = state.apiKeys[info.keyField];
    if (!key) {
      renderCardError(loc,
        `${info.icon} ${info.name} requires an API key. Click the gear icon to open Settings and add your key.`
      );
      return;
    }
  }

  try {
    const data = await providers[state.provider].fetch(loc.lat, loc.lon);
    // Compute trail readiness using resolved thresholds for this location
    const thresholds = getThresholds(loc);
    if (data.precipForReadiness) {
      data.trailReadiness = computeTrailReadiness(
        data.totalPastPrecip, data.daysSinceRain, data.precipForReadiness, thresholds
      );
    } else {
      data.trailReadiness = { level: 'yellow', label: 'No data' };
    }
    loc.weather = data;
    renderCardContent(loc);
  } catch (err) {
    console.error(`[${state.provider}]`, err);
    let msg = err.message || 'Failed to load weather data';
    // Add actionable hint for key errors
    if (msg.toLowerCase().includes('key') || msg.toLowerCase().includes('401') || msg.toLowerCase().includes('403')) {
      msg += '\n\nOpen Settings (gear icon) to update your API key.';
    }
    renderCardError(loc, msg);
  }
}

// =============================================================================
// PROVIDER IMPLEMENTATIONS
// =============================================================================
const providers = {};

// ---------------------------------------------------------------------------
// Shared: Fetch Open-Meteo history + today's hourly split
// Used directly by Open-Meteo provider, and as a supplement for others.
// Returns { past7, todayPrecip, totalPastPrecip, daysSinceRain, trailReadiness, meta }
// ---------------------------------------------------------------------------
async function fetchOpenMeteoHistory(lat, lon, forecastDays) {
  const tzParam = state.timezone === 'auto' ? 'auto' : state.timezone;
  const fd = forecastDays || 1;
  const params = new URLSearchParams({
    latitude: lat, longitude: lon,
    current: 'temperature_2m',
    hourly: 'precipitation',
    daily: 'precipitation_sum',
    past_days: 7, forecast_days: fd, timezone: tzParam,
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (!res.ok) throw new Error('Open-Meteo history error: ' + res.status);
  const d = await res.json();

  const daily = d.daily;
  const todayIndex = 7; // past_days=7 → today at index 7

  // Compute today's actual vs forecast from hourly data
  const currentHour = parseInt((d.current.time || '').split('T')[1]?.split(':')[0] || '0', 10);
  const todayHourStart = todayIndex * 24;
  const hourly = d.hourly.precipitation || [];
  let todayActual = 0, todayForecastRemaining = 0;
  for (let h = 0; h < 24; h++) {
    const val = hourly[todayHourStart + h] || 0;
    if (h <= currentHour) todayActual += val;
    else todayForecastRemaining += val;
  }
  const todayTotal = todayActual + todayForecastRemaining;

  // Build past7: indices 0-6 are past days, index 7 is today with accurate total
  const past7Dates = daily.time.slice(0, todayIndex + 1);
  const past7Precip = daily.precipitation_sum.slice(0, todayIndex).concat([todayTotal]);

  const past7 = { dates: past7Dates, precip: past7Precip };
  const todayPrecip = { actual: todayActual, forecastRemaining: todayForecastRemaining, total: todayTotal };

  // Trail readiness based on past completed days only (indices 0-6)
  const pastOnly = daily.precipitation_sum.slice(0, todayIndex);
  const totalPastPrecip = pastOnly.reduce((s, v) => s + (v || 0), 0);
  // Include today's actual rain in trail assessment
  const totalWithToday = totalPastPrecip + todayActual;
  const precipForReadiness = pastOnly.concat([todayActual]);
  const daysSinceRain = calcDaysSinceRain(precipForReadiness);

  return {
    past7, todayPrecip, totalPastPrecip: totalWithToday, daysSinceRain, precipForReadiness,
    timezone: d.timezone,
    tzAbbrev: d.timezone_abbreviation,
    todayDate: daily.time[todayIndex],
  };
}

// ---------------------------------------------------------------------------
// Open-Meteo (full provider)
// ---------------------------------------------------------------------------
providers['open-meteo'] = {
  async fetch(lat, lon) {
    const tzParam = state.timezone === 'auto' ? 'auto' : state.timezone;
    const params = new URLSearchParams({
      latitude: lat, longitude: lon,
      current: 'temperature_2m,weather_code,wind_speed_10m,wind_direction_10m',
      hourly: 'precipitation',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max',
      past_days: 7, forecast_days: 7, timezone: tzParam,
    });
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!res.ok) throw new Error('Open-Meteo API error: ' + res.status);
    const d = await res.json();

    const daily = d.daily;
    const todayIndex = 7;

    // Today's actual vs forecast from hourly
    const currentHour = parseInt((d.current.time || '').split('T')[1]?.split(':')[0] || '0', 10);
    const todayHourStart = todayIndex * 24;
    const hourly = d.hourly.precipitation || [];
    let todayActual = 0, todayForecastRemaining = 0;
    for (let h = 0; h < 24; h++) {
      const val = hourly[todayHourStart + h] || 0;
      if (h <= currentHour) todayActual += val;
      else todayForecastRemaining += val;
    }
    const todayTotal = todayActual + todayForecastRemaining;
    const todayPrecip = { actual: todayActual, forecastRemaining: todayForecastRemaining, total: todayTotal };

    // Past 7 + today with accurate total
    const past7 = {
      dates: daily.time.slice(0, todayIndex + 1),
      precip: daily.precipitation_sum.slice(0, todayIndex).concat([todayTotal]),
    };

    const end = Math.min(todayIndex + 7, daily.time.length);
    const forecast = {
      dates: daily.time.slice(todayIndex, end),
      icons: daily.weather_code.slice(todayIndex, end).map(wmoIcon),
      descs: daily.weather_code.slice(todayIndex, end).map(wmoDesc),
      maxTemps: daily.temperature_2m_max.slice(todayIndex, end),
      minTemps: daily.temperature_2m_min.slice(todayIndex, end),
      precip: daily.precipitation_sum.slice(todayIndex, end),
      precipProb: daily.precipitation_probability_max.slice(todayIndex, end),
      windGusts: (daily.wind_gusts_10m_max || []).slice(todayIndex, end),
    };
    // Override today's precip in forecast with our accurate combined value
    forecast.precip[0] = todayTotal;

    const pastOnly = daily.precipitation_sum.slice(0, todayIndex);
    const totalPastPrecip = pastOnly.reduce((s, v) => s + (v || 0), 0) + todayActual;
    const precipForReadiness = pastOnly.concat([todayActual]);
    const daysSinceRain = calcDaysSinceRain(precipForReadiness);

    return {
      current: {
        temp_c: d.current.temperature_2m,
        desc: wmoDesc(d.current.weather_code),
        icon: wmoIcon(d.current.weather_code),
        wind_kmh: d.current.wind_speed_10m,
        wind_dir_deg: d.current.wind_direction_10m,
      },
      past7, forecast, todayPrecip, totalPastPrecip, daysSinceRain, precipForReadiness,
      meta: {
        timezone: d.timezone,
        tzAbbrev: d.timezone_abbreviation,
        todayDate: daily.time[todayIndex],
        providerName: 'Open-Meteo',
        providerIcon: '🌍',
        notes: [],
      },
    };
  },
};

// ---------------------------------------------------------------------------
// WeatherAPI.com
// ---------------------------------------------------------------------------
providers['weatherapi'] = {
  async fetch(lat, lon) {
    const key = state.apiKeys['weatherapi'];
    if (!key) throw new Error('No API key configured for WeatherAPI.com. Open Settings to add your key.');

    // Build history date requests for past 7 days
    const today = new Date();
    const historyDates = [];
    for (let i = 7; i >= 1; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      historyDates.push(d.toISOString().slice(0, 10));
    }

    // Fetch forecast + 7 history days in parallel (all from WeatherAPI.com)
    const waUrl = `https://api.weatherapi.com/v1/forecast.json?key=${encodeURIComponent(key)}&q=${lat},${lon}&days=3&aqi=no&alerts=no`;
    const historyFetches = historyDates.map(dt =>
      fetch(`https://api.weatherapi.com/v1/history.json?key=${encodeURIComponent(key)}&q=${lat},${lon}&dt=${dt}`)
    );
    const [waRes, ...historyResponses] = await Promise.all([fetch(waUrl), ...historyFetches]);

    if (waRes.status === 401 || waRes.status === 403) {
      throw new Error('WeatherAPI.com key is invalid or expired. Check your key at weatherapi.com/my.');
    }
    if (!waRes.ok) throw new Error('WeatherAPI error: ' + waRes.status);
    const d = await waRes.json();

    // Parse history responses
    const pastDates = [];
    const pastPrecip = [];
    for (const hRes of historyResponses) {
      if (!hRes.ok) continue;
      const hData = await hRes.json();
      const fd = hData.forecast?.forecastday?.[0];
      if (fd) {
        pastDates.push(fd.date);
        pastPrecip.push(fd.day.totalprecip_mm || 0);
      }
    }

    const current = d.current;
    const forecastDays = d.forecast.forecastday;
    const todayFd = forecastDays[0];
    const todayDate = todayFd?.date || today.toISOString().slice(0, 10);

    // Today's precipitation: actual so far from current API, forecast remaining from hourly
    const todayActual = current.precip_mm || 0;
    const todayTotalForecast = todayFd?.day?.totalprecip_mm || 0;
    const todayForecastRemaining = Math.max(0, todayTotalForecast - todayActual);
    const todayTotal = todayActual + todayForecastRemaining;

    // Build past7: 7 past days + today
    const past7 = {
      dates: [...pastDates, todayDate],
      precip: [...pastPrecip, todayTotal],
    };

    const forecast = {
      dates: forecastDays.map(fd => fd.date),
      icons: forecastDays.map(fd => weatherApiIcon(fd.day.condition.code, true)),
      descs: forecastDays.map(fd => fd.day.condition.text),
      maxTemps: forecastDays.map(fd => fd.day.maxtemp_c),
      minTemps: forecastDays.map(fd => fd.day.mintemp_c),
      precip: forecastDays.map(fd => fd.day.totalprecip_mm),
      precipProb: forecastDays.map(fd => fd.day.daily_chance_of_rain),
      windGusts: forecastDays.map(fd => fd.day.maxwind_kph),
    };
    // Override today's forecast precip with combined actual + remaining
    forecast.precip[0] = todayTotal;

    // Trail readiness based on past days + today's actual
    const precipForReadiness = [...pastPrecip, todayActual];
    const totalPastPrecip = precipForReadiness.reduce((s, v) => s + (v || 0), 0);
    const daysSinceRain = calcDaysSinceRain(precipForReadiness);

    const todayPrecip = { actual: todayActual, forecastRemaining: todayForecastRemaining, total: todayTotal };

    return {
      current: {
        temp_c: current.temp_c,
        desc: current.condition.text,
        icon: weatherApiIcon(current.condition.code, current.is_day),
        wind_kmh: current.wind_kph,
        wind_dir_deg: current.wind_degree,
      },
      past7,
      forecast,
      todayPrecip,
      totalPastPrecip,
      daysSinceRain,
      precipForReadiness,
      meta: {
        timezone: d.location.tz_id,
        tzAbbrev: '',
        todayDate: forecastDays[0]?.date || '',
        providerName: 'WeatherAPI.com',
        providerIcon: '⚡',
        notes: [],
      },
    };
  },
};

function weatherApiIcon(code, isDay) {
  if (code === 1000) return isDay ? '☀️' : '🌙';
  if (code === 1003) return '⛅';
  if (code === 1006 || code === 1009) return '☁️';
  if (code >= 1030 && code <= 1039) return '🌫️';
  if (code >= 1063 && code <= 1072) return '🌦️';
  if (code >= 1150 && code <= 1171) return '🌧️';
  if (code >= 1180 && code <= 1201) return '🌧️';
  if (code >= 1204 && code <= 1237) return '🌨️';
  if (code >= 1240 && code <= 1246) return '🌧️';
  if (code >= 1249 && code <= 1264) return '🌨️';
  if (code >= 1273) return '⛈️';
  return '🌡️';
}

// ---------------------------------------------------------------------------
// OpenWeatherMap
// ---------------------------------------------------------------------------
providers['openweathermap'] = {
  async fetch(lat, lon) {
    const key = state.apiKeys['openweathermap'];
    if (!key) throw new Error('No API key configured for OpenWeatherMap. Open Settings to add your key.');

    // Fetch OWM current + forecast + Open-Meteo history in parallel
    const [curRes, fcRes, history] = await Promise.all([
      fetch(`https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&units=metric&appid=${encodeURIComponent(key)}`),
      fetch(`https://api.openweathermap.org/data/2.5/forecast?lat=${lat}&lon=${lon}&units=metric&appid=${encodeURIComponent(key)}`),
      fetchOpenMeteoHistory(lat, lon, 1),
    ]);
    if (curRes.status === 401 || fcRes.status === 401) {
      throw new Error('OpenWeatherMap key is invalid. New keys can take up to 2 hours to activate after signup.');
    }
    if (!curRes.ok) throw new Error('OWM current error: ' + curRes.status);
    if (!fcRes.ok) throw new Error('OWM forecast error: ' + fcRes.status);

    const cur = await curRes.json();
    const fc = await fcRes.json();

    const dailyMap = {};
    const tzOffsetSec = fc.city?.timezone || 0; // seconds offset from UTC
    for (const entry of fc.list) {
      // Convert UTC timestamp to local date using the location's timezone offset
      const localMs = (entry.dt + tzOffsetSec) * 1000;
      const ld = new Date(localMs);
      const date = ld.getUTCFullYear() + '-' +
        String(ld.getUTCMonth() + 1).padStart(2, '0') + '-' +
        String(ld.getUTCDate()).padStart(2, '0');
      if (!dailyMap[date]) {
        dailyMap[date] = { maxTemp: -999, minTemp: 999, precip: 0, probMax: 0, gustMax: 0, codes: [], descs: [] };
      }
      const rain3h = entry.rain?.['3h'] || 0;
      const snow3h = entry.snow?.['3h'] || 0;
      const dm = dailyMap[date];
      dm.maxTemp = Math.max(dm.maxTemp, entry.main.temp_max);
      dm.minTemp = Math.min(dm.minTemp, entry.main.temp_min);
      dm.precip += rain3h + snow3h;
      dm.probMax = Math.max(dm.probMax, Math.round((entry.pop || 0) * 100));
      dm.gustMax = Math.max(dm.gustMax, ((entry.wind?.gust || 0) * 3.6)); // m/s to km/h
      dm.codes.push(entry.weather[0].id);
      dm.descs.push(entry.weather[0].description);
    }

    const dates = Object.keys(dailyMap).sort();
    const forecast = {
      dates,
      icons: dates.map(d => owmIcon(mostFrequent(dailyMap[d].codes))),
      descs: dates.map(d => capitalize(mostFrequent(dailyMap[d].descs))),
      maxTemps: dates.map(d => dailyMap[d].maxTemp),
      minTemps: dates.map(d => dailyMap[d].minTemp),
      precip: dates.map(d => dailyMap[d].precip),
      precipProb: dates.map(d => dailyMap[d].probMax),
      windGusts: dates.map(d => dailyMap[d].gustMax || null),
    };
    // Override today's forecast precip with the combined actual+remaining from Open-Meteo
    if (history.todayPrecip) {
      forecast.precip[0] = history.todayPrecip.total;
    }

    return {
      current: {
        temp_c: cur.main.temp,
        desc: capitalize(cur.weather[0].description),
        icon: owmIcon(cur.weather[0].id),
        wind_kmh: (cur.wind.speed || 0) * 3.6,
        wind_dir_deg: cur.wind.deg || 0,
      },
      past7: history.past7,
      forecast,
      todayPrecip: history.todayPrecip,
      totalPastPrecip: history.totalPastPrecip,
      daysSinceRain: history.daysSinceRain,
      precipForReadiness: history.precipForReadiness,
      meta: {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        tzAbbrev: '',
        todayDate: dates[0] || '',
        providerName: 'OpenWeatherMap',
        providerIcon: '🌦️',
        notes: ['Forecast: OpenWeatherMap', 'History & today actual: Open-Meteo'],
      },
    };
  },
};

function owmIcon(id) {
  if (id >= 200 && id < 300) return '⛈️';
  if (id >= 300 && id < 400) return '🌦️';
  if (id >= 500 && id < 600) return '🌧️';
  if (id >= 600 && id < 700) return '❄️';
  if (id >= 700 && id < 800) return '🌫️';
  if (id === 800) return '☀️';
  if (id === 801) return '🌤️';
  if (id === 802) return '⛅';
  if (id >= 803) return '☁️';
  return '🌡️';
}

// ---------------------------------------------------------------------------
// Synoptic Data
// Current conditions + precipitation history from nearest weather station;
// forecast via Open-Meteo
// ---------------------------------------------------------------------------
providers['synoptic'] = {
  async fetch(lat, lon) {
    const key = state.apiKeys['synoptic'];
    if (!key) throw new Error('No API token configured for Synoptic. Open Settings to add your token.');

    // Build start date for 7-day history: YYYYmmddHHMM format
    const now = new Date();
    const histStart = new Date(now);
    histStart.setDate(histStart.getDate() - 7);
    histStart.setHours(0, 0, 0, 0);
    const fmtDate = (d) => d.getFullYear() +
      String(d.getMonth() + 1).padStart(2, '0') +
      String(d.getDate()).padStart(2, '0') +
      String(d.getHours()).padStart(2, '0') +
      String(d.getMinutes()).padStart(2, '0');

    // Fetch Synoptic current + Synoptic precip history + Open-Meteo forecast in parallel
    const [synRes, precipRes, omForecast] = await Promise.all([
      fetch(`https://api.synopticdata.com/v2/stations/latest?token=${encodeURIComponent(key)}&radius=${lat},${lon},30&vars=air_temp,wind_speed,wind_direction,weather_condition&units=metric&limit=1`),
      fetch(`https://api.synopticdata.com/v2/stations/precip?token=${encodeURIComponent(key)}&radius=${lat},${lon},30&start=${fmtDate(histStart)}&end=${fmtDate(now)}&pmode=intervals&interval=day&units=metric&limit=1`),
      fetchOpenMeteoForecast(lat, lon),
    ]);

    if (!synRes.ok) throw new Error('Synoptic API error: ' + synRes.status);
    const syn = await synRes.json();

    if (syn.SUMMARY?.RESPONSE_CODE === 2) {
      throw new Error('Synoptic token is invalid or expired. Check your token at synopticdata.com.');
    }

    const station = syn.STATION?.[0];
    if (!station) {
      throw new Error('No Synoptic weather stations found within 30 miles of this location.');
    }

    const obs = station.OBSERVATIONS || {};
    const tempC = obs.air_temp_value_1?.value ?? null;
    const windMs = obs.wind_speed_value_1?.value ?? null;
    const windDir = obs.wind_direction_value_1?.value ?? null;
    const weatherCond = obs.weather_condition_value_1d?.value ?? null;

    const desc = weatherCond ? String(weatherCond) : (tempC != null ? 'Station observation' : 'No data');
    const icon = synopticIcon(weatherCond, tempC);

    // Parse Synoptic precipitation history
    let past7, todayPrecip, totalPastPrecip, daysSinceRain, precipForReadiness;
    let historySource = 'Synoptic';

    if (precipRes.ok) {
      const precipData = await precipRes.json();
      const precipStation = precipData.STATION?.[0];
      const precipObs = precipStation?.OBSERVATIONS?.precipitation;

      if (precipObs && precipObs.length > 0) {
        // Build daily precip array from Synoptic intervals
        // Each entry has: total, first_report, last_report
        const dailyPrecip = buildSynopticDailyPrecip(precipObs, histStart, now);

        // dailyPrecip is [d-7, d-6, ..., d-1, today] — 8 entries
        const todayVal = dailyPrecip[dailyPrecip.length - 1] || 0;
        const pastOnly = dailyPrecip.slice(0, -1); // days d-7 through d-1

        // Build date labels
        const dates = [];
        for (let i = 7; i >= 0; i--) {
          const d = new Date(now);
          d.setDate(d.getDate() - i);
          dates.push(d.toISOString().slice(0, 10));
        }

        past7 = { dates, precip: dailyPrecip };
        todayPrecip = { actual: todayVal, forecastRemaining: 0, total: todayVal };
        precipForReadiness = pastOnly.concat([todayVal]);
        totalPastPrecip = precipForReadiness.reduce((s, v) => s + (v || 0), 0);
        daysSinceRain = calcDaysSinceRain(precipForReadiness);
      }
    }

    // Fallback to Open-Meteo history if Synoptic precip data is unavailable
    if (!past7) {
      historySource = 'Open-Meteo';
      const history = await fetchOpenMeteoHistory(lat, lon, 1);
      past7 = history.past7;
      todayPrecip = history.todayPrecip;
      totalPastPrecip = history.totalPastPrecip;
      daysSinceRain = history.daysSinceRain;
      precipForReadiness = history.precipForReadiness;
    }

    const todayDate = new Date().toISOString().slice(0, 10);

    return {
      current: {
        temp_c: tempC,
        desc: desc,
        icon: icon,
        wind_kmh: windMs != null ? windMs * 3.6 : null,
        wind_dir_deg: windDir,
      },
      past7,
      forecast: omForecast,
      todayPrecip,
      totalPastPrecip,
      daysSinceRain,
      precipForReadiness,
      meta: {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        tzAbbrev: '',
        todayDate,
        providerName: 'Synoptic',
        providerIcon: '📡',
        notes: [`Station: ${station.NAME || station.STID}`, `History: ${historySource}`, 'Forecast: Open-Meteo'],
      },
    };
  },
};

// Build an 8-element daily precip array [d-7 .. today] from Synoptic interval data
function buildSynopticDailyPrecip(precipIntervals, histStart, now) {
  // Create a map of date string → total mm
  const dailyMap = {};
  for (let i = 7; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    dailyMap[d.toISOString().slice(0, 10)] = 0;
  }

  for (const interval of precipIntervals) {
    if (interval.total == null) continue;
    // Use first_report or last_report to determine which day this interval belongs to
    const reportDate = (interval.last_report || interval.first_report || '').slice(0, 10);
    if (reportDate && dailyMap.hasOwnProperty(reportDate)) {
      dailyMap[reportDate] += interval.total;
    }
  }

  // Return ordered array from oldest to newest
  const result = [];
  for (let i = 7; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    result.push(dailyMap[key] || 0);
  }
  return result;
}

// Fetch Open-Meteo 7-day forecast (used by Synoptic provider)
async function fetchOpenMeteoForecast(lat, lon) {
  const tzParam = state.timezone === 'auto' ? 'auto' : state.timezone;
  const params = new URLSearchParams({
    latitude: lat, longitude: lon,
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max',
    forecast_days: 7, timezone: tzParam,
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (!res.ok) throw new Error('Open-Meteo forecast error: ' + res.status);
  const d = await res.json();
  const daily = d.daily;
  return {
    dates: daily.time,
    icons: daily.weather_code.map(wmoIcon),
    descs: daily.weather_code.map(wmoDesc),
    maxTemps: daily.temperature_2m_max,
    minTemps: daily.temperature_2m_min,
    precip: daily.precipitation_sum,
    precipProb: daily.precipitation_probability_max,
    windGusts: daily.wind_gusts_10m_max || [],
  };
}

function synopticIcon(weatherCond, tempC) {
  if (!weatherCond) {
    if (tempC == null) return '🌡️';
    return '🌤️'; // default for station with no weather condition
  }
  const w = String(weatherCond).toLowerCase();
  if (w.includes('thunder')) return '⛈️';
  if (w.includes('snow') || w.includes('blizzard') || w.includes('ice')) return '❄️';
  if (w.includes('rain') || w.includes('drizzle') || w.includes('shower')) return '🌧️';
  if (w.includes('fog') || w.includes('mist') || w.includes('haze')) return '🌫️';
  if (w.includes('cloud') || w.includes('overcast')) return '☁️';
  if (w.includes('clear') || w.includes('fair') || w.includes('sunny')) return '☀️';
  if (w.includes('partly') || w.includes('scattered')) return '⛅';
  return '🌤️';
}

// =============================================================================
// WMO weather code helpers (Open-Meteo)
// =============================================================================
function wmoIcon(code) {
  const icons = {
    0: '☀️', 1: '🌤️', 2: '⛅', 3: '☁️',
    45: '🌫️', 48: '🌫️',
    51: '🌦️', 53: '🌦️', 55: '🌧️', 56: '🌨️', 57: '🌨️',
    61: '🌧️', 63: '🌧️', 65: '🌧️', 66: '🌨️', 67: '🌨️',
    71: '❄️', 73: '❄️', 75: '❄️', 77: '❄️',
    80: '🌦️', 81: '🌧️', 82: '🌧️', 85: '🌨️', 86: '🌨️',
    95: '⛈️', 96: '⛈️', 99: '⛈️',
  };
  return icons[code] || '🌡️';
}

function wmoDesc(code) {
  const descs = {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Depositing rime fog',
    51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle',
    56: 'Freezing drizzle', 57: 'Heavy freezing drizzle',
    61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain',
    66: 'Light freezing rain', 67: 'Heavy freezing rain',
    71: 'Slight snow', 73: 'Moderate snow', 75: 'Heavy snow', 77: 'Snow grains',
    80: 'Slight showers', 81: 'Moderate showers', 82: 'Violent showers',
    85: 'Slight snow showers', 86: 'Heavy snow showers',
    95: 'Thunderstorm', 96: 'Thunderstorm w/ hail', 99: 'Thunderstorm w/ heavy hail',
  };
  return descs[code] || 'Unknown';
}

// =============================================================================
// Trail Readiness
// =============================================================================
function calcDaysSinceRain(precipArr) {
  // precipArr includes today's actual as the last element
  for (let i = precipArr.length - 1; i >= 0; i--) {
    if ((precipArr[i] || 0) > 0.5) {
      return precipArr.length - 1 - i; // 0 = today, 1 = yesterday, etc.
    }
  }
  return null;
}

function getThresholds(loc) {
  if (loc && loc.useGlobalTrail === false && loc.trailOverrides) {
    return loc.trailOverrides;
  }
  return state.trailDefaults;
}

function computeTrailReadiness(total, daysSince, precipArr, thresholds) {
  const t = thresholds || state.trailDefaults;

  // Rule 1: no data
  if (total == null || daysSince === undefined) {
    return { level: 'yellow', label: 'No data' };
  }

  // No rain found in the entire window → green
  if (daysSince === null) return { level: 'green', label: 'Send It!' };

  // "last 2d total" = sum of last 2 elements of precipArr
  const last2d = (precipArr[precipArr.length - 1] || 0) + (precipArr[precipArr.length - 2] || 0);
  // "last 3d total" = sum of last 3 elements of precipArr
  const last3d = last2d + (precipArr[precipArr.length - 3] || 0);

  // Rule 2: 7d total > A AND last rain < B days → red
  if (total > t.A && daysSince < t.B) return { level: 'red', label: 'Too Muddy' };

  // Rule 3: last rain ≤ G days AND last 3d total > H → red
  if (daysSince <= t.G && last3d > t.H) return { level: 'red', label: 'Too Muddy' };

  // Rule 4: last rain ≤ C days AND last 2d total > D → red
  if (daysSince <= t.C && last2d > t.D) return { level: 'red', label: 'Too Muddy' };

  // Rule 5: last rain ≤ E days AND last 3d total ≤ F → yellow
  if (daysSince <= t.E && last3d <= t.F) return { level: 'yellow', label: 'Maybe Soft' };

  // Rule 6: otherwise → green
  return { level: 'green', label: 'Send It!' };
}

function shortTrailLabel(readiness) {
  if (readiness.level === 'red') return 'Muddy';
  if (readiness.level === 'yellow') return 'Soft';
  return 'Send';
}

// Compute trail status for each future forecast day
// Slides the 7-day history window forward, filling with forecast data
function computeForecastTrailStatuses(w, thresholds) {
  if (!w.past7 || !w.forecast) return [];
  const past = w.past7.precip;      // 8 elements: [d-7 .. d-1, today]
  const fcPrecip = w.forecast.precip; // [today, day+1, day+2, ...]
  const fcDates = w.forecast.dates;
  const results = [];

  for (let n = 1; n < fcPrecip.length; n++) {
    // Build 8-element window: shift history forward by n, append forecast days
    const historyPart = past.slice(n);                // (8-n) elements from original history
    const forecastPart = fcPrecip.slice(1, n + 1);    // n elements from forecast (days 1..n)
    const window = historyPart.concat(forecastPart);  // always 8 elements

    const total = window.reduce((s, v) => s + (v || 0), 0);
    const daysSince = calcDaysSinceRain(window);
    const readiness = computeTrailReadiness(total, daysSince, window, thresholds);

    results.push({ date: fcDates[n], level: readiness.level, label: readiness.label });
  }
  return results;
}

// =============================================================================
// Trail Threshold Helpers
// =============================================================================
function readTrailInputs(container) {
  const keys = ['A','B','C','D','E','F','G','H'];
  const precipKeys = ['A','D','F','H'];
  const toMm = state.unit === 'C' ? 1 : 25.4;
  const vals = {};
  for (const k of keys) {
    const v = parseFloat(container.querySelector('.ts-' + k)?.value) || 0;
    vals[k] = precipKeys.includes(k) ? v * toMm : v;
  }
  return vals;
}

function recomputeAndRerenderTrail(loc) {
  const w = loc.weather;
  if (!w || !w.precipForReadiness) return;
  const thresholds = getThresholds(loc);
  w.trailReadiness = computeTrailReadiness(w.totalPastPrecip, w.daysSinceRain, w.precipForReadiness, thresholds);
  // Preserve trail-settings panel open/closed state across re-render
  const card = document.getElementById(`card-${loc.id}`);
  const wasOpen = card && !card.querySelector('.trail-settings')?.classList.contains('hidden');
  renderCardContent(loc);
  if (wasOpen && card) {
    const panel = card.querySelector('.trail-settings');
    if (panel) panel.classList.remove('hidden');
  }
}

// =============================================================================
// Rendering
// =============================================================================
function updateEmptyState() {
  emptyState.classList.toggle('hidden', state.locations.length > 0);
}

function renderCard(loc) {
  const card = document.createElement('div');
  card.className = 'location-card';
  card.id = `card-${loc.id}`;
  card.innerHTML = `
    <div class="card-header">
      <h2>${esc(loc.name)}, ${esc(loc.country)}</h2>
      <div class="card-actions">
        <button class="bookmark-btn" title="Save location" data-id="${loc.id}">&#9734;</button>
        <button class="remove-btn" title="Remove" data-id="${loc.id}">&times;</button>
      </div>
    </div>
    <div class="card-body">
      <div class="card-loading"><div class="spinner"></div></div>
    </div>
  `;
  const bookmarkBtn = card.querySelector('.bookmark-btn');
  if (state.savedLocations.some(s => s.lat === loc.lat && s.lon === loc.lon)) {
    bookmarkBtn.innerHTML = '&#9733;';
    bookmarkBtn.classList.add('bookmarked');
  }
  bookmarkBtn.addEventListener('click', () => toggleBookmark(loc));
  card.querySelector('.remove-btn').addEventListener('click', () => removeLocation(loc.id));
  comparisonGrid.appendChild(card);
}

function renderCardContent(loc) {
  const card = document.getElementById(`card-${loc.id}`);
  if (!card) return;
  const body = card.querySelector('.card-body');
  const w = loc.weather;

  const thresholds = getThresholds(loc);
  const pUnit = precipUnit();
  const isGlobal = loc.useGlobalTrail !== false;
  const overrides = loc.trailOverrides || state.trailDefaults;

  // Convert mm thresholds to display units for inputs
  function threshDispPrecip(v) { return state.unit === 'C' ? v.toFixed(1) : (v * 0.03937).toFixed(1); }
  function threshDispDays(v) { return v; }

  body.innerHTML = `
    <div class="current-conditions">
      <div class="current-temp">${toDisplay(w.current.temp_c)}${unitLabel()}</div>
      <div class="current-details">
        <div class="current-icon">${w.current.icon}</div>
        <div class="current-desc">${esc(w.current.desc)}</div>
        <div class="current-wind">Wind: ${windToDisplay(w.current.wind_kmh)} ${windUnit()} ${windDir(w.current.wind_dir_deg)}</div>
      </div>
    </div>
    <div class="trail-badge-wrap">
      <div class="trail-badge ${w.trailReadiness.level}">${esc(w.trailReadiness.label)}</div>
      <button class="trail-gear" title="Trail threshold settings">&#9881;</button>
    </div>
    <div class="trail-settings hidden" data-loc-id="${loc.id}">
      <label class="trail-settings-check">
        <input type="checkbox" class="trail-global-toggle" ${isGlobal ? 'checked' : ''}> Use global defaults
      </label>
      <div class="trail-settings-fields ${isGlobal ? 'disabled' : ''}">
        <div class="trail-rule">
          <span class="rule-label red">Red:</span>
          7d &gt; <input type="number" step="0.1" class="threshold-input ts-A" value="${threshDispPrecip(overrides.A)}"> <span class="threshold-unit">${pUnit}</span>
          &amp; rain &lt; <input type="number" step="1" class="threshold-input threshold-days ts-B" value="${threshDispDays(overrides.B)}"> d
        </div>
        <div class="trail-rule">
          <span class="rule-label red">Red:</span>
          3d &gt; <input type="number" step="0.1" class="threshold-input ts-H" value="${threshDispPrecip(overrides.H)}"> <span class="threshold-unit">${pUnit}</span>
          &amp; rain &le; <input type="number" step="1" class="threshold-input threshold-days ts-G" value="${threshDispDays(overrides.G)}"> d
        </div>
        <div class="trail-rule">
          <span class="rule-label red">Red:</span>
          2d &gt; <input type="number" step="0.1" class="threshold-input ts-D" value="${threshDispPrecip(overrides.D)}"> <span class="threshold-unit">${pUnit}</span>
          &amp; rain &le; <input type="number" step="1" class="threshold-input threshold-days ts-C" value="${threshDispDays(overrides.C)}"> d
        </div>
        <div class="trail-rule">
          <span class="rule-label yellow">Yel:</span>
          3d &le; <input type="number" step="0.1" class="threshold-input ts-F" value="${threshDispPrecip(overrides.F)}"> <span class="threshold-unit">${pUnit}</span>
          &amp; rain &le; <input type="number" step="1" class="threshold-input threshold-days ts-E" value="${threshDispDays(overrides.E)}"> d
        </div>
      </div>
    </div>
    ${renderRainSection(w)}
    ${renderForecast(w, thresholds)}
    ${renderCardMeta(w)}
  `;

  // Wire up gear toggle
  const gearBtn = body.querySelector('.trail-gear');
  const settingsPanel = body.querySelector('.trail-settings');
  gearBtn.addEventListener('click', () => {
    settingsPanel.classList.toggle('hidden');
  });

  // Wire up global toggle checkbox
  const globalToggle = body.querySelector('.trail-global-toggle');
  const fieldsWrap = body.querySelector('.trail-settings-fields');
  globalToggle.addEventListener('change', () => {
    const useGlobal = globalToggle.checked;
    loc.useGlobalTrail = useGlobal;
    fieldsWrap.classList.toggle('disabled', useGlobal);
    if (useGlobal) {
      loc.trailOverrides = null;
    } else {
      // Initialize overrides from current global defaults if not set
      loc.trailOverrides = { ...state.trailDefaults };
    }
    recomputeAndRerenderTrail(loc);
    saveActiveLocations();
  });

  // Wire up threshold inputs
  body.querySelectorAll('.trail-settings-fields .threshold-input').forEach(input => {
    input.addEventListener('change', () => {
      if (loc.useGlobalTrail !== false) return;
      const vals = readTrailInputs(body);
      loc.trailOverrides = vals;
      recomputeAndRerenderTrail(loc);
      saveActiveLocations();
    });
  });
}

function renderCardError(loc, msg) {
  const card = document.getElementById(`card-${loc.id}`);
  if (!card) return;
  card.querySelector('.card-body').innerHTML = `
    <div style="padding:2rem 1rem;text-align:center;color:var(--red);white-space:pre-line;font-size:0.9rem;line-height:1.6">${esc(msg)}</div>
  `;
}

function renderRainSection(w) {
  if (!w.past7) {
    return `<div class="rain-unavailable">${w.meta.providerIcon} Precipitation history not available with ${esc(w.meta.providerName)}.<br>Switch to Open-Meteo or WeatherAPI in Settings for history.</div>`;
  }

  const tp = w.todayPrecip || { actual: 0, forecastRemaining: 0, total: 0 };
  const maxPrecip = Math.max(...w.past7.precip.map(v => v || 0), 1);

  const dayNames = w.past7.dates.map((d, i) => {
    const dt = new Date(d + 'T12:00:00');
    const short = dt.toLocaleDateString('en', { weekday: 'short' });
    const dateNum = d.slice(5);
    if (i === w.past7.dates.length - 1) return `Today\n${dateNum}`;
    return `${short}\n${dateNum}`;
  });

  const bars = w.past7.precip.map((val, i) => {
    const v = val || 0;
    const isToday = i === w.past7.dates.length - 1;
    const pct = Math.max((v / maxPrecip) * 100, v > 0 ? 8 : 3);
    const parts = dayNames[i].split('\n');

    if (isToday && tp.total > 0) {
      // Stacked bar: actual (solid) + forecast remaining (striped)
      const actualPct = tp.total > 0 ? (tp.actual / tp.total) * pct : 0;
      const remainPct = pct - actualPct;
      const cls = tp.actual > 10 ? 'heavy' : tp.actual > 3 ? 'medium' : '';
      return `
        <div class="rain-bar-wrap">
          <div class="rain-bar-stacked" style="height:${pct}%">
            <span class="rain-bar-value">${formatPrecip(tp.actual)}</span>
            <div class="rain-bar-remain" style="height:${remainPct > 0 ? (remainPct / pct * 100) : 0}%" title="Forecast remaining: ${formatPrecip(tp.forecastRemaining)} ${precipUnit()}"></div>
            <div class="rain-bar-actual ${cls}" style="height:${actualPct > 0 ? (actualPct / pct * 100) : 0}%" title="Actual so far: ${formatPrecip(tp.actual)} ${precipUnit()}"></div>
          </div>
          <span class="rain-bar-label">${parts[0]}<br><span class="rain-bar-date">${parts[1]}</span></span>
        </div>
      `;
    }

    const cls = v > 10 ? 'heavy' : v > 3 ? 'medium' : '';
    const valLabel = v > 0 ? formatPrecip(v) : '';
    return `
      <div class="rain-bar-wrap">
        <div class="rain-bar ${cls}" style="height:${pct}%">
          ${valLabel ? `<span class="rain-bar-value">${valLabel}</span>` : ''}
        </div>
        <span class="rain-bar-label">${parts[0]}<br><span class="rain-bar-date">${parts[1]}</span></span>
      </div>
    `;
  }).join('');

  const sinceText = w.daysSinceRain === null ? 'No rain in past 7 days'
    : w.daysSinceRain === 0 ? 'Raining today'
    : w.daysSinceRain === 1 ? 'Last rain: yesterday'
    : `Last rain: ${w.daysSinceRain}d ago`;

  // Today breakdown line
  let todayLine = '';
  if (tp.actual > 0 || tp.forecastRemaining > 0) {
    todayLine = `<div class="rain-note">Today: <strong>${formatPrecip(tp.actual)} ${precipUnit()}</strong> actual so far + ${formatPrecip(tp.forecastRemaining)} ${precipUnit()} forecast remaining</div>`;
  }

  return `
    <div class="rain-section">
      <h3>Past 7 Days + Today</h3>
      <div class="rain-summary">
        <span>Total incl. today: <strong>${formatPrecip(w.totalPastPrecip)} ${precipUnit()}</strong></span>
        <span>${sinceText}</span>
      </div>
      <div class="rain-chart">${bars}</div>
      ${todayLine}
    </div>
  `;
}

function renderForecast(w, thresholds) {
  const fc = w.forecast;
  const trailStatuses = computeForecastTrailStatuses(w, thresholds);

  const rows = fc.dates.map((d, i) => {
    const dt = new Date(d + 'T12:00:00');
    const isToday = i === 0;
    const dayLabel = dt.toLocaleDateString('en', { weekday: 'short' });
    const dateLabel = d.slice(5);
    const prob = fc.precipProb[i] != null ? fc.precipProb[i] + '%' : '-';
    const dailyPrecip = fc.precip[i];
    const precipDisplay = (dailyPrecip != null && dailyPrecip > 0)
      ? formatPrecip(dailyPrecip)
      : (dailyPrecip === null ? 'n/a' : '-');
    const high = toDisplay(fc.maxTemps[i]);
    const low = toDisplay(fc.minTemps[i]);
    const tempStr = (high !== '--' || low !== '--') ? `${high}°/${low}°` : '-';
    const gust = fc.windGusts && fc.windGusts[i] != null ? windToDisplay(fc.windGusts[i]) : null;
    const gustDisplay = gust != null ? `${gust}` : '-';

    // Today uses current trail readiness; future days use projected statuses
    let statusCell;
    if (isToday) {
      statusCell = `<span class="trail-fc-badge ${w.trailReadiness.level}">${esc(shortTrailLabel(w.trailReadiness))}</span>`;
    } else {
      const ts = trailStatuses[i - 1]; // trailStatuses is 0-indexed from tomorrow
      statusCell = ts ? `<span class="trail-fc-badge ${ts.level}">${esc(shortTrailLabel(ts))}</span>` : '—';
    }

    return `
      <tr>
        <td class="forecast-day">${dayLabel} <span class="forecast-date">${dateLabel}</span></td>
        <td class="icon-col">${fc.icons[i] || ''}</td>
        <td>${tempStr}</td>
        <td class="precip-col">${precipDisplay}</td>
        <td class="precip-col" style="opacity:0.6">${prob}</td>
        <td class="gust-col">${gustDisplay}</td>
        <td class="status-col">${statusCell}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="forecast-section">
      <h3>${fc.dates.length}-Day Forecast</h3>
      <table class="forecast-table">
        <thead><tr><th>Day</th><th></th><th>Hi/Lo</th><th class="precip-col">${precipUnit()}</th><th class="precip-col" style="opacity:0.6">Prob</th><th class="gust-col">${windUnit()}</th><th class="status-col">Trail</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function renderCardMeta(w) {
  const parts = [];
  if (w.meta.providerName) parts.push(`${w.meta.providerIcon || ''} ${w.meta.providerName}`);
  if (w.meta.timezone) parts.push(`TZ: ${w.meta.timezone}${w.meta.tzAbbrev ? ' (' + w.meta.tzAbbrev + ')' : ''}`);
  if (w.meta.todayDate) parts.push(`Today: ${w.meta.todayDate}`);
  const notes = (w.meta.notes || []).map(n => `<br>${esc(n)}`).join('');
  return `<div class="card-meta">${esc(parts.join(' · '))}${notes}</div>`;
}

function rerenderAllCards() {
  state.locations.forEach(loc => {
    if (loc.weather) {
      // Recompute trail readiness in case thresholds changed
      const w = loc.weather;
      if (w.precipForReadiness) {
        const thresholds = getThresholds(loc);
        w.trailReadiness = computeTrailReadiness(w.totalPastPrecip, w.daysSinceRain, w.precipForReadiness, thresholds);
      }
      renderCardContent(loc);
    }
  });
}


// =============================================================================
// Bookmark / Remove
// =============================================================================
function toggleBookmark(loc) {
  const idx = state.savedLocations.findIndex(s => s.lat === loc.lat && s.lon === loc.lon);
  if (idx >= 0) {
    state.savedLocations.splice(idx, 1);
  } else {
    state.savedLocations.push({ name: loc.name, country: loc.country, lat: loc.lat, lon: loc.lon });
  }
  saveFavorites();
  renderSavedDropdown();
  const card = document.getElementById(`card-${loc.id}`);
  if (card) {
    const btn = card.querySelector('.bookmark-btn');
    const isSaved = state.savedLocations.some(s => s.lat === loc.lat && s.lon === loc.lon);
    btn.innerHTML = isSaved ? '&#9733;' : '&#9734;';
    btn.classList.toggle('bookmarked', isSaved);
  }
}

function removeLocation(id) {
  state.locations = state.locations.filter(l => l.id !== id);
  saveActiveLocations();
  const card = document.getElementById(`card-${id}`);
  if (card) card.remove();
  updateEmptyState();
}

function renderSavedDropdown() {
  savedSelect.innerHTML = '<option value="">Saved Locations</option>';
  state.savedLocations.forEach((s, i) => {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = `${s.name}, ${s.country}`;
    savedSelect.appendChild(opt);
  });
}

function handleSavedSelect() {
  const idx = parseInt(savedSelect.value, 10);
  if (isNaN(idx)) return;
  savedSelect.value = '';
  const s = state.savedLocations[idx];
  if (!s) return;
  selectResult({
    name: s.name, admin1: '', country: s.country,
    latitude: s.lat, longitude: s.lon,
  });
}

// =============================================================================
// Utilities
// =============================================================================
function windDir(deg) {
  if (deg == null) return '';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

function debounce(fn, ms) {
  let t;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

function esc(s) {
  if (s == null) return '';
  const d = document.createElement('div');
  d.textContent = String(s);
  return d.innerHTML;
}

function mostFrequent(arr) {
  const counts = {};
  let maxVal = arr[0], maxCount = 0;
  for (const v of arr) {
    counts[v] = (counts[v] || 0) + 1;
    if (counts[v] > maxCount) { maxCount = counts[v]; maxVal = v; }
  }
  return maxVal;
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

// =============================================================================
// Start
// =============================================================================
init();
