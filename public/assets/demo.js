'use strict';

(() => {
  const storageKey = 'resq-nexus-public-demo-v1';
  const fixtures = fetch('/assets/demo-seed.json').then(response => {
    if (!response.ok) throw new Error('Demo scenarios could not be loaded.');
    return response.json();
  });
  let memory;

  function save(data) {
    memory = structuredClone(data);
    try { localStorage.setItem(storageKey, JSON.stringify(data)); }
    catch { /* The demo remains usable in the current tab. */ }
  }

  function initialize(seed) {
    const data = structuredClone(seed);
    const delta = Date.now() - data.at;
    for (const event of data.events) {
      event.at += delta;
      if (event.acknowledged) event.acknowledged += delta;
      if (event.received) event.received += delta;
      if (event.location?.at) event.location.at += delta;
    }
    if (data.location.at) data.location.at += delta;
    for (const point of data.history) point.at += delta;
    data.telemetry = structuredClone(data.events[0]);
    data.links = {};
    data.at += delta;
    save(data);
    return data;
  }

  function load(seed) {
    try {
      const cached = JSON.parse(localStorage.getItem(storageKey));
      if (cached?.events?.length && cached?.settings) return cached;
    } catch { /* Fall back to this tab's latest state. */ }
    return memory ? structuredClone(memory) : initialize(seed);
  }

  function advance(data, current) {
    if (current - data.location.at < 30_000) return;
    data.location.at = current;
    const { lat, lon, accuracy, speed } = data.location;
    data.history = [...data.history.slice(-119), { at: current, lat, lon, accuracy, speed }];
  }

  function summary(data, current) {
    const fix = data.location;
    const warnings = [];
    const { speed_limit: limit, geofence } = data.settings;
    if (fix.speed > limit) warnings.push('Overspeed · ' + Math.round(fix.speed) + ' km/h');
    if (geofence) {
      const radians = Math.PI / 180;
      const a = fix.lat * radians;
      const b = geofence.lat * radians;
      const longitude = (fix.lon - geofence.lon) * radians;
      const distance = 12_742_000 * Math.asin(Math.min(1, Math.sqrt(
        Math.sin((a - b) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(longitude / 2) ** 2
      )));
      if (distance > geofence.radius + fix.accuracy) warnings.push('Outside configured geofence');
    }
    const ageFix = location => location?.at ? { ...location, age: Math.max(0, current - location.at) } : location;
    const ageEvent = event => ({ ...event, location: ageFix(event.location) });
    return {
      ...data,
      at: current,
      active: data.events.filter(event => !event.acknowledged).length,
      location: ageFix(fix),
      telemetry: ageEvent(data.telemetry),
      events: data.events.map(ageEvent),
      warnings
    };
  }

  function inRange(value, low, high) {
    return Number.isFinite(value) && value >= low && value <= high;
  }

  async function request(path, body) {
    const seed = await fixtures;
    const data = load(seed.state);
    const current = Date.now();
    advance(data, current);
    switch (path.split('?')[0]) {
      case '/api/state':
        save(data);
        return summary(data, current);
      case '/api/simulate': {
        const scenario = seed.scenarios[body.scenario];
        if (!scenario) throw new Error('Unknown scenario.');
        const id = Array.from(crypto.getRandomValues(new Uint8Array(4)), number =>
          number.toString(16).padStart(2, '0')).join('').toUpperCase();
        const event = { ...scenario, id, at: current, received: current, location: { ...data.location, age: 0 } };
        data.events = [event, ...data.events].slice(0, 200);
        data.telemetry = event;
        save(data);
        return { id };
      }
      case '/api/ack': {
        const event = data.events.find(item => item.id === body.id && item.node === body.node);
        if (!event) throw new Error('Incident not found.');
        event.acknowledged ??= current;
        if (data.telemetry.id === event.id) data.telemetry.acknowledged = event.acknowledged;
        save(data);
        return { ok: true };
      }
      case '/api/settings': {
        const { speed_limit: limit, geofence } = body;
        if (!inRange(limit, 5, 200)) throw new Error('Speed limit must be between 5 and 200 km/h.');
        if (geofence && !(inRange(geofence.lat, -90, 90) && inRange(geofence.lon, -180, 180) &&
            inRange(geofence.radius, 10, 10_000))) throw new Error('Enter valid coordinates and a radius from 10 to 10,000 m.');
        data.settings = { speed_limit: limit, geofence };
        save(data);
        return { ok: true };
      }
      default:
        throw new Error('This action requires the live hardware server.');
    }
  }

  window.ResQDemo = { request };
})();
