/**********************
 *  MausamDost script
 *  - auto location on load
 *  - next 24h (3-hourly) + 5-day forecast
 *  - map search + click
 *  - map overlays (temp, wind, clouds, precip)
 *  - charts (Chart.js)
 *
 *  Uses only the FREE OpenWeatherMap endpoints:
 *  /weather, /forecast and /geo (the old One Call 2.5 API is shut down).
 **********************/

const apiKey = "e71e76f815b33385d5087b1506e4bee4"; // <-- your OpenWeatherMap API key
const API = "https://api.openweathermap.org";

// Used when location permission is denied / unavailable (Pune). Change if you like.
const FALLBACK = { lat: 18.5204, lon: 73.8567, name: "Pune" };

/* ------------------ Map init (Leaflet) ------------------ */
const map = L.map('map').setView([20.5937, 78.9629], 4);

// Base street tiles (Carto Voyager)
L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
  attribution: '&copy; OSM &copy; CARTO'
}).addTo(map);

// Overlay layers (OpenWeatherMap tiles)
const overlayLayers = {
  temp:   L.tileLayer(`https://tile.openweathermap.org/map/temp_new/{z}/{x}/{y}.png?appid=${apiKey}`,          { opacity: 0.6 }),
  wind:   L.tileLayer(`https://tile.openweathermap.org/map/wind_new/{z}/{x}/{y}.png?appid=${apiKey}`,          { opacity: 0.6 }),
  clouds: L.tileLayer(`https://tile.openweathermap.org/map/clouds_new/{z}/{x}/{y}.png?appid=${apiKey}`,        { opacity: 0.55 }),
  precip: L.tileLayer(`https://tile.openweathermap.org/map/precipitation_new/{z}/{x}/{y}.png?appid=${apiKey}`, { opacity: 0.6 })
};

let currentOverlay = null;

/* markers group */
const markers = L.layerGroup().addTo(map);

/* Chart instances */
let hourlyChart = null;
let dailyChart  = null;

/* DOM references */
const currentDiv        = document.getElementById('current-weather');
const hourlyContainer   = document.getElementById('hourly');
const forecastContainer = document.getElementById('forecast');
const resultDiv         = document.getElementById('result');
const cityInput         = document.getElementById('city');
const searchBtn         = document.getElementById('searchBtn');
const refreshBtn        = document.getElementById('refresh-btn');
const locNote           = document.getElementById('loc-note');

/* ==================== Icons (local images) ==================== */
/* Maps an OpenWeatherMap icon code (e.g. "10d", "01n") to a file in /images */
function iconFor(code = '01d') {
  const night = code.endsWith('n');
  const kind  = code.slice(0, 2);
  const file = {
    '01': night ? 'moon' : 'sunny',
    '02': night ? 'cloudy_moon' : 'cloudy',
    '03': night ? 'cloudy_moon' : 'cloudy',
    '04': night ? 'cloudy_moon' : 'cloudy',
    '09': 'rain',
    '10': 'rain',
    '11': 'thunderstorm',
    '13': 'snow',
    '50': 'mist'
  }[kind] || 'cloudy';
  return `images/${file}.png`;
}

function iconImg(code, size, alt = '') {
  return `<img class="wx-icon" src="${iconFor(code)}" width="${size}" height="${size}" alt="${alt}" />`;
}

const HUM  = `<img class="mini-icon" src="images/humidity.png" alt="Humidity" />`;
const WIND = `<img class="mini-icon" src="images/wind.png" alt="Wind" />`;

/* ------------------- Section Toggle ------------------- */
document.getElementById('tabCurrent').addEventListener('click', () => showSection('current'));
document.getElementById('tabMap').addEventListener('click',     () => showSection('map'));

function showSection(which) {
  const isCurrent = which === 'current';
  document.getElementById('current-section').style.display = isCurrent ? 'block' : 'none';
  document.getElementById('map-section').style.display     = isCurrent ? 'none'  : 'block';
  document.getElementById('tabCurrent').classList.toggle('active', isCurrent);
  document.getElementById('tabMap').classList.toggle('active', !isCurrent);
  if (!isCurrent) map.invalidateSize();
}

/* ------------------- Locate + show ------------------- */
function locateAndShow(isRefresh = false) {
  const useFallback = (msg) => {
    locNote.textContent = msg;
    showCurrentWeather(FALLBACK.lat, FALLBACK.lon);
  };

  if (!navigator.geolocation) {
    useFallback(`Geolocation not supported — showing ${FALLBACK.name}.`);
    return;
  }

  locNote.textContent = '';
  navigator.geolocation.getCurrentPosition(
    pos => showCurrentWeather(pos.coords.latitude, pos.coords.longitude, 'You are here'),
    () => {
      if (isRefresh) alert('Location access denied');
      useFallback(`Location access denied — showing ${FALLBACK.name}.`);
    },
    { timeout: 8000 }
  );
}

refreshBtn.addEventListener('click', () => locateAndShow(true));

/* ------------------- Map Click ------------------- */
map.on('click', e => {
  fetchWeatherAndShow(e.latlng.lat, e.latlng.lng, 'result');
});

/* ------------------- Overlay Radio Buttons ------------------- */
document.querySelectorAll('input[name="overlay"]').forEach(r => {
  r.addEventListener('change', () => {
    const val = document.querySelector('input[name="overlay"]:checked').value;
    if (currentOverlay) { map.removeLayer(currentOverlay); currentOverlay = null; }
    if (val !== 'none') {
      currentOverlay = overlayLayers[val];
      currentOverlay.addTo(map);
    }
  });
});

/* ------------------- Search ------------------- */
searchBtn.addEventListener('click', () => {
  const city = cityInput.value.trim();
  if (!city) return alert('Please enter a city name');
  getWeatherByCity(city);
});

cityInput.addEventListener('keypress', e => {
  if (e.key === 'Enter') searchBtn.click();
});

/* ==================== Helper Functions ==================== */

/* All times are shown in the *location's* timezone (tz = seconds offset from UTC, as given by the API) */
function formatTime(ts, tz = 0) {
  return new Date((ts + tz) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
}

function formatDay(ts, tz = 0) {
  return new Date((ts + tz) * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

async function getJSON(url) {
  const res  = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;

/* Dynamic background based on weather condition */
function applyDynamicBackground(main, iconCode = '') {
  const classes = ['weather-sunny','weather-cloudy','weather-rainy','weather-stormy',
                   'weather-snowy','weather-foggy','weather-night','weather-default'];
  document.body.classList.remove(...classes);

  if (!main) { document.body.classList.add('weather-sunny'); return; }

  const m = main.toLowerCase();
  const isNight = iconCode.endsWith('n');

  if (m === 'thunderstorm')                               document.body.classList.add('weather-stormy');
  else if (m === 'drizzle' || m === 'rain')               document.body.classList.add('weather-rainy');
  else if (m === 'snow')                                  document.body.classList.add('weather-snowy');
  else if (m === 'mist' || m === 'fog' || m === 'haze' ||
           m === 'smoke' || m === 'dust' || m === 'sand') document.body.classList.add('weather-foggy');
  else if (m === 'clouds')                                document.body.classList.add('weather-cloudy');
  else if (m === 'clear' && isNight)                      document.body.classList.add('weather-night');
  else if (m === 'clear')                                 document.body.classList.add('weather-sunny');
  else                                                    document.body.classList.add('weather-default');
}

/* Build current weather HTML */
function buildCurrentHtml(data) {
  const name     = data.name || 'Unknown Location';
  const temp     = Math.round(data.main.temp);
  const feels    = Math.round(data.main.feels_like);
  const humidity = data.main.humidity;
  const wind     = data.wind.speed;
  const cond     = data.weather[0].description;
  const icon     = data.weather[0].icon;
  const tz       = data.timezone || 0;

  return `
    <div style="display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap">
      <div style="text-align:left;">
        <h3 style="margin-bottom:6px">${name}</h3>
        <p style="margin:2px">🌡 <strong>${temp}°C</strong> &nbsp; <span style="color:#555">Feels: ${feels}°C</span></p>
        <p style="margin:2px">${HUM} Humidity: ${humidity}% &nbsp; ${WIND} Wind: ${wind} m/s</p>
        <p style="margin:2px;text-transform:capitalize">☁ ${cond}</p>
      </div>
      <div style="text-align:center;">
        ${iconImg(icon, 72, cond)}
        <p style="font-size:12px;color:#666;margin-top:4px">
          🌅 ${formatTime(data.sys.sunrise, tz)} &nbsp; 🌇 ${formatTime(data.sys.sunset, tz)}
        </p>
      </div>
    </div>
  `;
}

/* ==================== Next 24 hours (3-hour steps) ==================== */
function buildHourlyUI(entries, tz) {
  hourlyContainer.innerHTML = '';
  const labels = [];
  const temps  = [];
  const pops   = [];

  entries.forEach(h => {
    const time = formatTime(h.dt, tz);
    const pop  = Math.round((h.pop || 0) * 100);
    labels.push(time);
    temps.push(Math.round(h.main.temp));
    pops.push(pop);

    const card = document.createElement('div');
    card.className = 'hour-card';
    card.innerHTML = `
      <div style="font-weight:600;font-size:12px;margin-bottom:4px">${time}</div>
      ${iconImg(h.weather[0].icon, 40, h.weather[0].description)}
      <div style="font-size:16px;font-weight:700;margin-top:4px">${Math.round(h.main.temp)}°C</div>
      <div style="font-size:11px">${HUM} ${h.main.humidity}%</div>
      <div style="font-size:11px">🌧 ${pop}%</div>
      <div style="font-size:11px">${WIND} ${h.wind.speed} m/s</div>
    `;
    hourlyContainer.appendChild(card);
  });

  // Hourly Chart: Temperature + Rain chance
  const ctx = document.getElementById('hourlyChart').getContext('2d');
  if (hourlyChart) hourlyChart.destroy();
  hourlyChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Temp (°C)',
          data: temps,
          yAxisID: 'y',
          fill: true,
          tension: 0.4,
          borderColor: '#ff6a00',
          backgroundColor: 'rgba(255,106,0,0.15)',
          borderWidth: 2,
          pointRadius: 3
        },
        {
          label: 'Rain % chance',
          data: pops,
          yAxisID: 'y1',
          type: 'bar',
          backgroundColor: 'rgba(74,144,226,0.5)',
          borderColor: 'rgba(74,144,226,0.8)',
          borderWidth: 1
        }
      ]
    },
    options: {
      responsive: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom', labels: { color: '#fff', font: { size: 11 } } }
      },
      scales: {
        x: { ticks: { color: '#fff', maxRotation: 45, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.1)' } },
        y: {
          position: 'left',
          ticks: { color: '#fff', font: { size: 10 } },
          grid: { color: 'rgba(255,255,255,0.1)' },
          title: { display: true, text: '°C', color: '#fff' }
        },
        y1: {
          position: 'right',
          min: 0, max: 100,
          ticks: { color: '#9cc4f5', font: { size: 10 }, callback: v => v + '%' },
          grid: { drawOnChartArea: false },
          title: { display: true, text: 'Rain %', color: '#9cc4f5' }
        }
      }
    }
  });
}

/* ==================== 5-Day Forecast ==================== */
/* The free /forecast API gives 3-hourly data; group it by local calendar day. */
function aggregateDaily(list, tz) {
  const days = new Map();
  list.forEach(e => {
    const key = new Date((e.dt + tz) * 1000).toISOString().slice(0, 10);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(e);
  });

  const localHour = e => new Date((e.dt + tz) * 1000).getUTCHours();

  return [...days.values()].map(entries => {
    // representative entry = the one closest to midday
    const mid = entries.reduce((best, e) =>
      Math.abs(localHour(e) - 12) < Math.abs(localHour(best) - 12) ? e : best);

    return {
      dt:       mid.dt,
      tempDay:  mid.main.temp,
      max:      Math.max(...entries.map(e => e.main.temp_max)),
      min:      Math.min(...entries.map(e => e.main.temp_min)),
      humidity: Math.round(avg(entries.map(e => e.main.humidity))),
      pop:      Math.max(...entries.map(e => e.pop || 0)),
      wind:     Math.max(...entries.map(e => e.wind.speed)),
      icon:     mid.weather[0].icon.slice(0, 2) + 'd', // daily view always uses the day icon
      desc:     mid.weather[0].description
    };
  });
}

function buildDailyUI(daily, tz) {
  forecastContainer.innerHTML = '';
  const labels   = [];
  const tempsMax = [];
  const tempsMin = [];

  daily.forEach(d => {
    const dayLabel = formatDay(d.dt, tz);
    labels.push(dayLabel);
    tempsMax.push(Math.round(d.max));
    tempsMin.push(Math.round(d.min));

    const box = document.createElement('div');
    box.className = 'forecast-day';
    box.innerHTML = `
      <div style="font-weight:600;font-size:12px;margin-bottom:4px">${dayLabel}</div>
      ${iconImg(d.icon, 48, d.desc)}
      <div style="font-size:15px;font-weight:700;margin-top:4px">${Math.round(d.tempDay)}°C</div>
      <div style="font-size:11px;color:#e74c3c">▲ ${Math.round(d.max)}°C</div>
      <div style="font-size:11px;color:#3498db">▼ ${Math.round(d.min)}°C</div>
      <div style="font-size:11px;margin-top:4px">${HUM} ${d.humidity}%</div>
      <div style="font-size:11px">🌧 ${Math.round(d.pop * 100)}%</div>
      <div style="font-size:11px">${WIND} ${d.wind.toFixed ? d.wind.toFixed(1) : d.wind} m/s</div>
      <div style="font-size:10px;color:#555;margin-top:4px;text-transform:capitalize">${d.desc}</div>
    `;
    forecastContainer.appendChild(box);
  });

  // Daily Chart: Max & Min temperature
  const ctx2 = document.getElementById('dailyChart').getContext('2d');
  if (dailyChart) dailyChart.destroy();
  dailyChart = new Chart(ctx2, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Max °C',
          data: tempsMax,
          fill: false,
          tension: 0.4,
          borderColor: '#e74c3c',
          backgroundColor: '#e74c3c',
          borderWidth: 2,
          pointRadius: 4,
          pointBackgroundColor: '#e74c3c'
        },
        {
          label: 'Min °C',
          data: tempsMin,
          fill: false,
          tension: 0.4,
          borderColor: '#3498db',
          backgroundColor: '#3498db',
          borderWidth: 2,
          pointRadius: 4,
          pointBackgroundColor: '#3498db'
        }
      ]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#fff', font: { size: 11 } } }
      },
      scales: {
        x: { ticks: { color: '#fff', maxRotation: 45, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.1)' } },
        y: {
          ticks: { color: '#fff', font: { size: 10 } },
          grid: { color: 'rgba(255,255,255,0.1)' },
          title: { display: true, text: 'Temperature (°C)', color: '#fff' }
        }
      }
    }
  });
}

/* ==================== Main: Show Current + Forecasts ==================== */
async function showCurrentWeather(lat, lon, popupText) {
  try {
    currentDiv.innerHTML = '⏳ Loading current weather...';

    // Current weather + forecast, fetched together
    const [cur, fc] = await Promise.all([
      getJSON(`${API}/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`),
      getJSON(`${API}/data/2.5/forecast?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`)
    ]);

    currentDiv.innerHTML = buildCurrentHtml(cur);
    applyDynamicBackground(cur.weather[0].main, cur.weather[0].icon);

    const tz = (fc.city && fc.city.timezone) || cur.timezone || 0;

    buildHourlyUI(fc.list.slice(0, 8), tz);               // 8 x 3h = next 24 hours
    buildDailyUI(aggregateDaily(fc.list, tz).slice(0, 5), tz); // 5 days

    // Update map marker
    markers.clearLayers();
    L.marker([lat, lon]).addTo(markers).bindPopup(popupText || cur.name || 'Your Location');
    map.setView([lat, lon], 7);

  } catch (err) {
    console.error(err);
    currentDiv.innerHTML = `❌ Could not load weather (${err.message}). Check your internet connection or API key.`;
    hourlyContainer.innerHTML = '';
    forecastContainer.innerHTML = '';
  }
}

/* ==================== Map / Search: Show in Result Box ==================== */
async function fetchWeatherAndShow(lat, lon, target = 'result') {
  const box = document.getElementById(target);
  try {
    box.innerHTML = '⏳ Loading...';
    const data = await getJSON(`${API}/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`);

    box.innerHTML = buildCurrentHtml(data);
    markers.clearLayers();
    L.marker([lat, lon]).addTo(markers).bindPopup(data.name || 'Selected place').openPopup();
  } catch (err) {
    console.error(err);
    box.innerHTML = `❌ Error fetching weather (${err.message})`;
  }
}

/* ==================== Search by City Name ==================== */
async function getWeatherByCity(city) {
  try {
    resultDiv.innerHTML = '⏳ Searching...';
    const geo = await getJSON(`${API}/geo/1.0/direct?q=${encodeURIComponent(city)}&limit=1&appid=${apiKey}`);

    if (!geo || geo.length === 0) {
      resultDiv.innerHTML = '❌ City not found. Try a different name.';
      return;
    }

    const { lat, lon } = geo[0];
    await fetchWeatherAndShow(lat, lon, 'result');

    if (document.getElementById('useGeocode')?.checked) {
      map.setView([lat, lon], 7);
    }
  } catch (err) {
    console.error(err);
    resultDiv.innerHTML = `❌ Error searching city (${err.message})`;
  }
}

/* ==================== Auto-detect on Load ==================== */
window.addEventListener('load', () => {
  showSection('current');
  locateAndShow();
});

/* Expose for console debugging */
window.MausamDost = { showCurrentWeather, getWeatherByCity, fetchWeatherAndShow, aggregateDaily, iconFor };
