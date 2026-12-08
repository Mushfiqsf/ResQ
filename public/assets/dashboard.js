'use strict';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));
const icon = name => '<i class="bi bi-' + name + '" aria-hidden="true"></i>';
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const sourceText = { DRIVER_PHONE: 'Paired phone', CROWD_RELAY: 'Crowd sighting', LAST_KNOWN: 'Last known', UNAVAILABLE: 'Unavailable' };
const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const readable = (value, suffix = '', digits = 1) => Number.isFinite(value) ? value.toFixed(digits) + suffix : '—';
const incidentName = event => event?.hazards?.join(' + ') || 'Incident';
const portalCenter = [23.7739, 90.3967];
let state, node = '', selection, view = '', map, missionMap, markers, missionMarkers;
let mapKey = '', mapPosition = portalCenter, runningMission, toastTimer, refreshing = false;
let mapTiles = false;

function age(milliseconds) {
  if (milliseconds < 60_000) return Math.max(0, Math.floor(milliseconds / 1000)) + 's ago';
  if (milliseconds < 3_600_000) return Math.floor(milliseconds / 60_000) + 'm ago';
  if (milliseconds < 86_400_000) return Math.floor(milliseconds / 3_600_000) + 'h ago';
  return Math.floor(milliseconds / 86_400_000) + 'd ago';
}

function request(path, body) {
  return window.ResQDemo.request(path, body);
}

function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3800);
}

function setView() {
  const labels = {
    overview: ['Overview', '', ''],
    incidents: ['Incidents', 'Incident history', 'Review detected hazards and operator acknowledgements.'],
    missions: ['Rescue simulation', 'Rescue simulation', 'Review and approve a virtual reconnaissance route.'],
    project: ['Project & Features', 'Project & Features', 'How the BDT 4,000 prototype detects hazards and reports incidents.'],
    developers: ['Developers', 'Developers', 'The students and instructor behind the EEE-212 project.']
  };
  const key = location.hash.slice(1);
  const next = Object.hasOwn(labels, key) ? key : 'overview';
  const [short, title, description] = labels[next];
  $('breadcrumb-group').textContent = ['project', 'developers'].includes(next) ? 'Project' : 'Operations';
  $('breadcrumb').textContent = short;
  $('section-top').hidden = next === 'overview';
  $('page-title').textContent = title;
  $('page-subtitle').textContent = description;
  for (const name of Object.keys(labels)) $(name).hidden = name !== next;
  document.querySelectorAll('[data-view]').forEach(link => {
    const active = link.dataset.view === next;
    link.classList.toggle('current', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  $('scenario-open').hidden = !state?.demo || next !== 'overview';
  if (view !== next && runningMission) {
    clearInterval(runningMission);
    runningMission = null;
    $('mission-stage').textContent = 'Simulation stopped.';
  }
  if (view !== next) window.scrollTo(0, 0);
  view = next;
  $('sidebar').classList.remove('show');
  $('menu').setAttribute('aria-expanded', 'false');
  if (state) render();
  if (map && next === 'overview') requestAnimationFrame(() => map.invalidateSize(false));
  if (missionMap && next === 'missions') requestAnimationFrame(() => missionMap.invalidateSize(false));
}

function mapSetup(id) {
  const instance = L.map(id, { zoomControl: false, attributionControl: false, scrollWheelZoom: false }).setView(portalCenter, 14);
  L.control.zoom({ position: 'topright' }).addTo(instance);
  L.control.attribution({ position: 'bottomright', prefix: false }).addTo(instance);
  const tilePath = document.documentElement.dataset.tiles || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  L.tileLayer(tilePath, {
    minZoom: 3, maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).on('tileload', () => {
    if (id === 'map') {
      mapTiles = true;
      renderMapStatus();
    }
  }).addTo(instance);
  return instance;
}

function renderMapStatus() {
  const item = $('map-empty');
  const found = item.dataset.hasLocation === 'true';
  item.textContent = found ? 'Basemap unavailable · coordinates below' : 'Location unavailable';
  item.hidden = found && mapTiles;
}

function renderMap(event) {
  if (!map) {
    map = mapSetup('map');
    markers = L.layerGroup().addTo(map);
  }
  const fix = event?.location?.lat != null ? event.location : state.location;
  const eventFix = event?.location?.lat != null;
  const found = fix?.lat != null;
  $('map-empty').dataset.hasLocation = String(found);
  renderMapStatus();
  $('map-legend').hidden = !found;
  $('map-legend').firstElementChild.lastChild.textContent = eventFix ? ' Incident location' : ' Phone location';
  $('map-legend').lastElementChild.hidden = state.history.length < 2;
  $('map-source').textContent = sourceText[fix?.source] || 'Unavailable';
  $('map-coords').textContent = found ? fix.lat.toFixed(5) + '°, ' + fix.lon.toFixed(5) + '°  ·  ±' + Math.round(fix.accuracy) + ' m' : 'No coordinates available';
  $('map-updated').innerHTML = found ? icon('clock') + esc(timeFmt.format(fix.at) + ' BST · ' + age(fix.age)) : icon('clock') + 'Awaiting location';
  $('recenter').disabled = !found;
  const route = state.history.filter(point => !eventFix || Math.abs(event.at - point.at) < 300_000).map(point => [point.lat, point.lon]);
  const fence = state.settings.geofence;
  const key = JSON.stringify([eventFix ? event.id : '', found ? [fix.lat, fix.lon, fix.accuracy] : null, route, fence]);
  if (key === mapKey) return;
  const updateCenter = mapKey === '' || (found && (Math.abs(mapPosition[0] - fix.lat) > .001 || Math.abs(mapPosition[1] - fix.lon) > .001));
  mapKey = key;
  markers.clearLayers();
  if (route.length >= 2) L.polyline(route, { color: '#b590ff', opacity: .9, weight: 3, dashArray: '5 6' }).addTo(markers);
  if (fence) L.circle([fence.lat, fence.lon], { radius: fence.radius, color: '#70dbc1', opacity: .7, fillOpacity: .07 }).addTo(markers);
  if (found) {
    mapPosition = [fix.lat, fix.lon];
    const marker = L.marker(mapPosition, { icon: L.divIcon({
      className: 'map-pin' + (eventFix ? '' : ' normal'), html: icon(eventFix ? 'exclamation-triangle' : 'geo-alt'), iconSize: [25, 25], iconAnchor: [12, 12]
    }) }).addTo(markers);
    marker.bindTooltip(esc(eventFix ? 'Incident ' + event.id : sourceText[fix.source]), {
      permanent: true, direction: 'right', offset: [14, 0], className: 'map-label'
    });
    if (fix.accuracy) L.circle(mapPosition, { radius: fix.accuracy, color: '#fa85a5', weight: 1, fillOpacity: .17 }).addTo(markers);
    if (updateCenter) map.setView(mapPosition, state.demo ? 14 : 15);
  }
}

function value(id, number, unit = '') {
  $(id).innerHTML = esc(number) + (unit ? ' <span class="metric-unit">' + esc(unit) + '</span>' : '');
}

function metricNote(id, text) {
  $(id).textContent = text;
}

function waterName(value) {
  return value == null ? '—' : ['Dry', 'Lower wet', 'Upper wet', 'Both wet'][value] || '—';
}

function reading(label, i, result, warning = false) {
  return '<div class="reading-row"><span>' + icon(i) + esc(label) + '</span><strong class="' + (warning ? 'alert-text' : '') + '">' + esc(result) + '</strong></div>';
}

function renderDetail(event) {
  const target = $('incident-body');
  $('incident-state').hidden = !event;
  if (!event) {
    target.innerHTML = '<p class="empty">Waiting for an incident. The node will report hazards and SOS events here.</p>';
    return;
  }
  const seen = !!event.acknowledged;
  $('incident-state').className = 'pill ' + (seen ? 'resolved' : 'critical');
  $('incident-state').innerHTML = '<span></span> ' + (seen ? 'Acknowledged' : 'Active');
  const r = event.readings;
  const source = sourceText[event.location.source] || 'Unavailable';
  const time = dateFmt.format(event.at) + ' BST';
  target.innerHTML = '<div class="incident-id">INCIDENT ' + esc(event.id) + '</div>' +
    '<h3 class="incident-title">' + esc(incidentName(event)) + '</h3>' +
    '<div class="incident-meta">' + icon('cpu') + esc(event.node) + ' <span class="sep">·</span> ' +
    esc(event.profile) + ' <span class="sep">·</span> ' + esc(time) + '</div>' +
    (!event.clock_synced ? '<p class="warning-note">Time reflects server receipt.</p>' : '') +
    '<div class="reading-stack">' + reading('Impact', 'activity', readable(r.impact, ' g'), r.impact >= 4.2) +
    reading('Temperature', 'thermometer-half', readable(r.temperature, ' °C'), r.temperature >= 55) +
    reading('Water probes', 'droplet', waterName(r.water), !!r.water) +
    reading('Smoke / gas ADC', 'wind', readable(r.smoke, '', 0), !!(event.mask & 516)) + '</div>' +
    '<div class="loc-note">' + icon('geo-alt') + esc(source + (event.location.accuracy != null ? ' · ±' + Math.round(event.location.accuracy) + ' m accuracy' : '')) + '</div>' +
    '<div class="incident-actions"><button class="button primary" id="ack-event" ' + (seen ? 'disabled' : '') + '>' +
    icon('check2') + (seen ? 'Acknowledged' : 'Acknowledge') + '</button><a class="button secondary" href="#missions">' +
    icon('airplane') + 'Simulate route</a></div>';
  $('ack-event').onclick = async () => {
    try {
      await request('/api/ack', { node, id: event.id });
      await refresh();
      toast('Incident ' + event.id + ' acknowledged.');
    } catch (error) { toast(error.message); }
  };
}

function eventTable(events) {
  if (!events.length) return '<p class="empty">No incidents match this view.</p>';
  return '<table class="event-table"><thead><tr><th>Incident</th><th>Profile</th><th>Time (BST)</th><th>Status</th></tr></thead><tbody>' +
    events.map(event => '<tr><td><button type="button" class="event-link" data-event="' + esc(event.id) + '">' + esc(incidentName(event)) +
      '</button></td><td><span class="event-profile">' + esc(event.profile) + '</span></td><td>' + esc(dateFmt.format(event.at)) +
      '</td><td><span class="pill ' + (event.acknowledged ? 'resolved' : 'critical') + '">' +
      (event.acknowledged ? 'Acknowledged' : 'Active') + '</span></td></tr>').join('') + '</tbody></table>';
}

function renderHistory() {
  const filter = $('event-filter').value;
  const events = state.events.filter(event => filter === 'all' || (filter === 'active') === !event.acknowledged);
  $('recent-events').innerHTML = eventTable(state.events.slice(0, 3));
  $('all-events').innerHTML = eventTable(events);
}

function renderLinks() {
  const paths = [
    ['Wi-Fi', 'direct', 'wifi', state.demo ? 'Online' : 'No receipt'],
    ['BLE relay', 'ble', 'bluetooth', state.demo ? 'Online' : 'No receipt'],
    ['GSM / SMS', 'sms', 'reception-4', state.demo ? 'Standby' : 'Device log only'],
    ['LoRa gateway', 'lora', 'broadcast-pin', state.demo ? 'Deferred' : 'No receipt']
  ];
  let count = 0;
  $('links').innerHTML = paths.map(([label, key, i, fallback]) => {
    const received = state.links[key];
    const live = received && state.at - received < 120_000;
    const status = live ? 'Online' : received ? 'Seen ' + age(state.at - received) : fallback;
    if (status === 'Online') count++;
    const css = { Online: 'online', Standby: 'standby', Deferred: 'deferred' }[status] || '';
    return '<div class="link-cell"><span class="glyph">' + icon(i) + '</span><div><strong>' + label +
      '</strong><small class="' + css + '">' + esc(status) + '</small></div></div>';
  }).join('');
  value('m-links', count, state.demo ? '/ 3' : '/ 4');
  metricNote('m-links-note', state.demo ? 'BDT 4,000 prototype routes' : 'Recent verified transport receipts');
}

function renderTelemetry() {
  const sample = state.telemetry;
  const history = state.history.filter(fix => Number.isFinite(fix.speed)).slice(-24);
  $('speed-history').innerHTML = history.length ? '<div class="spark">' + history.map(fix => {
    const speed = Math.round(fix.speed);
    return '<span style="height:' + Math.min(100, speed / Math.max(80, ...history.map(h => h.speed)) * 100) +
      '%" title="' + speed + ' km/h at ' + esc(timeFmt.format(fix.at)) + '"></span>';
  }).join('') + '</div><div class="spark-caption"><span>' + timeFmt.format(history[0].at) +
    '</span><span>' + timeFmt.format(history.at(-1).at) + ' BST</span></div>' : '<p class="empty">No paired phone speed samples.</p>';
  $('telemetry-age').textContent = sample ? age(state.at - sample.at) : '';
  const r = sample?.readings;
  $('telemetry').innerHTML = r ? reading('Impact', 'activity', readable(r.impact, ' g')) +
    reading('Temperature', 'thermometer-half', readable(r.temperature, ' °C')) +
    reading('Water', 'droplet', waterName(r.water)) + reading('Gas ADC', 'wind', readable(r.smoke, '', 0)) +
    reading('Tilt', 'compass', readable(r.tilt, '°')) + reading('Descent', 'airplane', readable(r.descent, ' m/s')) +
    reading('Pressure', 'speedometer2', readable(r.pressure, ' hPa')) : '<p class="empty">No sensor readings received.</p>';
}

function missionPreview() {
  if (view !== 'missions') return;
  if (!missionMap) {
    missionMap = mapSetup('mission-map');
    missionMarkers = L.layerGroup().addTo(missionMap);
  }
  const event = state.events.find(item => item.id === $('mission-event').value);
  const fix = event?.location;
  $('mission-start').disabled = fix?.lat == null;
  $('mission-description').textContent = fix?.lat != null ?
    'Destination: ' + fix.lat.toFixed(5) + '°, ' + fix.lon.toFixed(5) + '° · ' + sourceText[fix.source] + ' · ±' + Math.round(fix.accuracy) + ' m.' :
    'A reported location is required to plan the route.';
  if (!runningMission) {
    missionMarkers.clearLayers();
    if (fix?.lat != null) {
      L.circleMarker([fix.lat, fix.lon], { radius: 6, color: '#f589a4' }).addTo(missionMarkers);
      missionMap.setView([fix.lat, fix.lon], 15);
    }
  }
}

function missionRun() {
  const event = state.events.find(item => item.id === $('mission-event').value);
  if (!event || event.location.lat == null) return;
  if (!$('approve-mission').checked) {
    toast('Approve the virtual route before starting.');
    return;
  }
  clearInterval(runningMission);
  $('approve-mission').checked = false;
  const { lat, lon } = event.location;
  const points = [[lat - .008, lon - .009], [lat - .004, lon - .004], [lat, lon], [lat + .002, lon + .001], [lat - .008, lon - .009]];
  missionMarkers.clearLayers();
  const route = L.polyline(points, { color: '#b99aff', dashArray: '7 6', weight: 3 }).addTo(missionMarkers);
  missionMap.fitBounds(route.getBounds().pad(.2), { animate: false });
  const drone = L.circleMarker(points[0], { radius: 7, fillColor: '#79ead0', fillOpacity: 1, color: '#e0fff9' }).addTo(missionMarkers);
  L.circleMarker(points[2], { radius: 6, color: '#f589a4' }).addTo(missionMarkers);
  $('mission-stage').textContent = 'Simulated takeoff · heading to incident';
  let step = 0;
  runningMission = setInterval(() => {
    step++;
    const leg = Math.min(points.length - 2, Math.floor(step / 16));
    const part = Math.min(1, step / 16 - leg);
    drone.setLatLng(points[leg].map((value, index) => value + (points[leg + 1][index] - value) * part));
    if (step === 32) $('mission-stage').textContent = 'Simulated arrival · scanning incident area';
    if (step === 49) $('mission-stage').textContent = 'Simulated scan complete · returning to start';
    if (step >= 64) {
      clearInterval(runningMission);
      runningMission = null;
      $('mission-stage').textContent = 'Simulation complete · virtual aircraft returned';
    }
  }, 85);
}

function render() {
  const event = state.events.find(item => item.id === selection) || state.events[0];
  const previousMissionEvent = $('mission-event').value;
  if (!runningMission) {
    $('mission-event').innerHTML = state.events.length ? state.events.map(entry =>
      '<option value="' + esc(entry.id) + '">' + esc(entry.id + ' · ' + incidentName(entry)) + '</option>').join('') :
      '<option value="">No incidents available</option>';
    const nextEvent = state.events.find(item => item.id === previousMissionEvent);
    $('mission-event').value = nextEvent?.id || event?.id || '';
  }
  $('mode-tag').className = 'pill ' + (state.demo ? 'demo' : 'live');
  $('mode-tag').innerHTML = '<span></span> ' + (state.demo ? 'Simulation' : 'Live mode');
  $('connection-name').textContent = 'Demo ready';
  $('connection-note').textContent = state.demo ? 'Browser storage' : state.firebase ? 'Firebase mirror enabled' : 'Local database';
  $('main-dot').className = 'status-dot good';
  $('logout').hidden = state.demo;
  $('scenario-open').hidden = !state.demo || view !== 'overview';
  $('watch-rules').disabled = !node;
  const select = $('node-select');
  if (select.dataset.nodes !== state.nodes.join(',')) {
    select.innerHTML = state.nodes.map(item => '<option>' + esc(item) + '</option>').join('') || '<option>No nodes</option>';
    select.dataset.nodes = state.nodes.join(',');
  }
  select.disabled = state.nodes.length < 2;
  if (node) select.value = node;
  $('nav-count').hidden = !state.active;
  $('nav-count').textContent = state.active;
  $('messages').innerHTML = state.warnings.map(message => '<div class="notice">' + esc(message) + '</div>').join('');
  value('m-active', String(state.active).padStart(2, '0'));
  metricNote('m-active-note', state.active ? state.active + ' awaiting acknowledgement' : 'No active incidents');
  const fix = state.location;
  value('m-speed', readable(fix.speed, '', 0), fix.speed != null ? 'km/h' : '');
  metricNote('m-speed-note', fix.speed != null ? 'Paired phone' + (fix.course != null ? ' · ' + compass[Math.round(fix.course / 45) % 8] + ' course' : '') : 'Vehicle speed unavailable');
  const accuracy = event?.location?.accuracy != null ? event.location : fix;
  value('m-location', accuracy.accuracy != null ? '±' + Math.round(accuracy.accuracy) : '—', accuracy.accuracy != null ? 'm' : '');
  metricNote('m-location-note', sourceText[accuracy.source]);
  renderLinks();
  renderDetail(event);
  renderHistory();
  renderTelemetry();
  if (view === 'overview') renderMap(event);
  if (view === 'missions' && !runningMission && !$('mission-stage').textContent.includes('complete')) missionPreview();
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const result = await request('/api/state?node=' + encodeURIComponent(node));
    state = result;
    node = result.node;
    if ($('login-dialog').open) $('login-dialog').close();
    render();
  } catch (error) {
    if (error.status === 401) {
      if (!$('login-dialog').open) $('login-dialog').showModal();
      $('connection-name').textContent = 'Sign-in required';
      $('connection-note').textContent = 'Operator access';
    } else {
      $('main-dot').className = 'status-dot bad';
      $('connection-name').textContent = 'Demo data unavailable';
    }
  } finally { refreshing = false; }
}

$('overview').addEventListener('click', event => {
  if (event.target.closest('a[href="#missions"]') && selection) $('mission-event').value = selection;
});
for (const id of ['recent-events', 'all-events']) $(id).onclick = event => {
  const button = event.target.closest('[data-event]');
  if (!button) return;
  selection = button.dataset.event;
  $('mission-stage').textContent = '';
  $('mission-event').value = selection;
  if (view !== 'overview') location.hash = '';
  else render();
};
$('menu').onclick = () => $('menu').setAttribute('aria-expanded', String($('sidebar').classList.toggle('show')));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('sidebar').classList.contains('show')) {
    $('sidebar').classList.remove('show');
    $('menu').setAttribute('aria-expanded', 'false');
    $('menu').focus();
  }
});

$('scenario-open').onclick = () => $('scenario-dialog').showModal();
document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => $(button.dataset.close).close());
async function simulateScenario(scenario) {
  const result = await request('/api/simulate', { scenario });
  selection = result.id;
  await refresh();
  toast('Simulated incident ' + result.id + ' created.');
}

$('scenario-list').onclick = async event => {
  const button = event.target.closest('[data-scenario]');
  if (!button) return;
  button.disabled = true;
  try {
    await simulateScenario(button.dataset.scenario);
    $('scenario-dialog').close();
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
};

const profileDetails = {
  LAND: {
    label: 'Land', title: 'Road incident & rollover',
    copy: 'Detect a sudden impact, sustained tilt or possible fire indicators. Review the motion and phone location around the event.',
    signals: 'Signals · acceleration, tilt, heat and gas'
  },
  AIR: {
    label: 'Air', title: 'Abnormal descent & impact',
    copy: 'Use pressure changes and recorded motion to model abnormal descent and impact. Then approve a virtual reconnaissance route to the reported location.',
    signals: 'Signals · barometric pressure, acceleration and inactivity'
  },
  WATER: {
    label: 'Water', title: 'Rising water & suspected capsizing',
    copy: 'The lower probe gives an early warning. The upper probe or sustained tilt with lower-probe wetness raises a water-ingress alert.',
    signals: 'Signals · lower probe, upper probe and tilt'
  }
};
const profileTabs = Array.from(document.querySelectorAll('[data-profile]'));
let activeProfile = 'LAND';

function selectProfile(tab) {
  activeProfile = tab.dataset.profile;
  const info = profileDetails[activeProfile];
  for (const choice of profileTabs) {
    choice.setAttribute('aria-selected', String(choice === tab));
    choice.tabIndex = choice === tab ? 0 : -1;
  }
  $('profile-details').setAttribute('aria-labelledby', tab.id);
  $('profile-title').textContent = info.title;
  $('profile-copy').textContent = info.copy;
  $('profile-sensors').textContent = info.signals;
  $('profile-try').innerHTML = icon('play-fill') + ' Try ' + info.label + ' scenario';
}

profileTabs.forEach((tab, index) => {
  tab.onclick = () => selectProfile(tab);
  tab.onkeydown = event => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % profileTabs.length;
    else if (event.key === 'ArrowLeft') next = (index + profileTabs.length - 1) % profileTabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = profileTabs.length - 1;
    else return;
    event.preventDefault();
    profileTabs[next].focus();
    selectProfile(profileTabs[next]);
  };
});

$('profile-try').onclick = async () => {
  const button = $('profile-try');
  button.disabled = true;
  try {
    await simulateScenario(activeProfile);
    location.hash = '';
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
};

$('watch-rules').onclick = () => {
  if (!state || !node) return;
  const settings = state.settings;
  $('speed-limit').value = settings.speed_limit;
  $('fence-enabled').checked = !!settings.geofence;
  $('fence-fields').hidden = !settings.geofence;
  $('fence-lat').value = settings.geofence?.lat ?? state.location.lat ?? '';
  $('fence-lon').value = settings.geofence?.lon ?? state.location.lon ?? '';
  $('fence-radius').value = settings.geofence?.radius ?? 200;
  $('rules-error').textContent = '';
  $('rules-dialog').showModal();
};
$('fence-enabled').onchange = () => { $('fence-fields').hidden = !$('fence-enabled').checked; };
$('rules-form').onsubmit = async event => {
  event.preventDefault();
  const rules = { node, speed_limit: $('speed-limit').valueAsNumber, geofence: null };
  if ($('fence-enabled').checked) rules.geofence = {
    lat: $('fence-lat').valueAsNumber, lon: $('fence-lon').valueAsNumber, radius: $('fence-radius').valueAsNumber
  };
  try {
    await request('/api/settings', rules);
    $('rules-dialog').close();
    await refresh();
    toast('Monitoring rules saved.');
  } catch (error) { $('rules-error').textContent = error.message; }
};
$('login-form').onsubmit = async event => {
  event.preventDefault();
  $('login-error').textContent = '';
  try {
    await request('/api/login', { password: $('operator-password').value });
    $('operator-password').value = '';
    await refresh();
  } catch (error) { $('login-error').textContent = error.message; }
};
$('login-dialog').addEventListener('cancel', event => event.preventDefault());
$('logout').onclick = async () => { await request('/api/logout', {}); location.reload(); };
$('node-select').onchange = event => { node = event.target.value; selection = null; mapKey = ''; refresh(); };
$('event-filter').onchange = renderHistory;
$('recenter').onclick = () => map?.setView(mapPosition, state.demo ? 14 : 15);
$('mission-event').onchange = () => {
  clearInterval(runningMission);
  runningMission = null;
  $('mission-stage').textContent = '';
  $('approve-mission').checked = false;
  missionPreview();
};
$('mission-start').onclick = missionRun;
window.addEventListener('hashchange', setView);
setView();
refresh();
setInterval(refresh, 6000);
