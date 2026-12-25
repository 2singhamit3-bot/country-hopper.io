'use strict';

const $ = id => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'wayfarer.journey.v1';
const TITLE_KEY = 'wayfarer.title.v1';
let journeyTitle = '';
try { journeyTitle = (localStorage.getItem(TITLE_KEY) || '').slice(0, 80); } catch {}
const countryById = new Map(WORLD.map(country => [country.id, country]));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let journey = [];
let isExporting = false;
let storageAvailable = true;
let undoJourney = null;
let frame = 0;
let mode = 'idle';
let leg = 0;
let fraction = 0;
let lastTime = null;
let segments = [];
let viewMode = 'journey';
let viewScale = 1;

function svgElement(tag, attributes = {}) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  if (Array.isArray(saved)) journey = [...new Set(saved.filter(id => countryById.has(id)))];
} catch { storageAvailable = false; }

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(journey)); storageAvailable = true; }
  catch { storageAvailable = false; }
  updateStorageMessage();
}

function updateStorageMessage() {
  $('save-status').textContent = storageAvailable
    ? 'Your journey stays in this browser.'
    : 'Browser storage is unavailable. This journey will last until you close the page.';
}

for (const country of WORLD) {
  const option = document.createElement('option');
  option.value = country.id;
  option.textContent = country.name;
  $('country-select').append(option);
  const shape = svgElement('path', {d: country.path, class: 'country', 'data-country': country.id});
  const title = svgElement('title');
  title.textContent = `${country.name} — click to add`;
  shape.append(title);
  $('countries').append(shape);
  // Tiny islands and microstates remain clickable even at this map scale.
  if (country.path.length < 150) {
    const dot = svgElement('circle', {cx: country.point[0], cy: country.point[1], r: 2.3,
      class: 'country small-country', 'data-country': country.id});
    const label = svgElement('title');
    label.textContent = country.name;
    dot.append(label);
    $('countries').append(dot);
  }
}

function feedback(message, error = false) {
  $('form-feedback').textContent = message;
  $('form-feedback').classList.toggle('error', error);
}

function addCountry(id) {
  if (isExporting || !countryById.has(id)) return;
  const country = countryById.get(id);
  if (journey.includes(id)) {
    feedback(`${country.name} is already in your journey.`, true);
    return;
  }
  journey.push(id);
  save();
  render();
  $('country-input').value = '';
  filterCountries();
  feedback(`${country.name} added. Where did you go next?`);
}

$('country-form').addEventListener('submit', event => {
  event.preventDefault();
  const query = $('country-input').value.trim().toLocaleLowerCase();
  const aliases = {usa: 'USA', 'united states': 'USA', us: 'USA', uk: 'GBR', britain: 'GBR', uae: 'ARE', 'south korea': 'KOR', 'north korea': 'PRK', czechia: 'CZE', 'vatican city': 'VAT'};
  const match = countryById.get($('country-select').value) || WORLD.find(country => country.name.toLocaleLowerCase() === query) || countryById.get(aliases[query]);
  if (!match) { feedback('Choose a country from the suggestions, then add it.', true); return; }
  addCountry(match.id);
  $('country-input').focus();
});
function filterCountries() {
  const query = $('country-input').value.trim().toLocaleLowerCase();
  const matches = WORLD.filter(country => !journey.includes(country.id) && country.name.toLocaleLowerCase().includes(query));
  const placeholder = document.createElement('option');
  placeholder.value = ''; placeholder.textContent = matches.length ? 'Choose a country…' : 'No countries found';
  $('country-select').replaceChildren(placeholder);
  for (const country of matches) {
    const option = document.createElement('option');
    option.value = country.id; option.textContent = country.name;
    $('country-select').append(option);
  }
  if (query && matches.length === 1) $('country-select').value = matches[0].id;
}
$('country-input').addEventListener('input', () => {
  filterCountries();
  feedback($('country-select').options.length > 1 ? 'Choose a country below, then tap +.' : 'No matching countries. Try another search.');
});
function displayTitle() { return journeyTitle.trim() || 'My journey'; }
function updateTitle() { $('map-title').textContent = displayTitle(); }
$('title-input').value = journeyTitle;
updateTitle();
$('title-input').addEventListener('input', () => {
  journeyTitle = $('title-input').value;
  updateTitle();
  try { localStorage.setItem(TITLE_KEY, journeyTitle); } catch { storageAvailable = false; updateStorageMessage(); }
});
function setPresentation(enabled) {
  document.body.classList.toggle('presentation', enabled);
  $('exit-presentation').hidden = !enabled;
  drawPins();
  (enabled ? $('exit-presentation') : $('presentation-view')).focus();
}
$('presentation-view').addEventListener('click', () => setPresentation(true));
$('exit-presentation').addEventListener('click', () => setPresentation(false));
document.addEventListener('keydown', event => { if (event.key === 'Escape' && document.body.classList.contains('presentation')) setPresentation(false); });

$('countries').addEventListener('click', event => {
  const id = event.target.closest('[data-country]')?.dataset.country;
  if (id) addCountry(id);
});
$('countries').addEventListener('pointermove', event => {
  const id = event.target.closest('[data-country]')?.dataset.country;
  if (!id || event.pointerType === 'touch') return;
  const country = countryById.get(id);
  const tooltip = $('tooltip');
  tooltip.textContent = `${country.name}${journey.includes(id) ? ' · Visited' : ' · Add to journey'}`;
  tooltip.hidden = false;
  const bounds = document.querySelector('.map-wrap').getBoundingClientRect();
  tooltip.style.left = `${Math.max(8, Math.min(event.clientX - bounds.left + 12, bounds.width - tooltip.offsetWidth - 8))}px`;
  tooltip.style.top = `${Math.max(8, event.clientY - bounds.top - 37)}px`;
});
$('countries').addEventListener('pointerleave', () => { $('tooltip').hidden = true; });

function setProgress(value) {
  $('progress').style.width = `${value}%`;
  document.querySelector('.progress-track').setAttribute('aria-valuenow', Math.round(value));
}

function resetPlayback() {
  cancelAnimationFrame(frame);
  mode = 'idle'; leg = 0; fraction = 0; lastTime = null;
  $('aircraft').style.display = 'none';
  $('play').querySelector('span').textContent = 'Play journey';
  $('play').querySelector('use').setAttribute('href', '#play-icon');
  $('play').disabled = journey.length < 2;
  $('playback-label').textContent = journey.length < 2
    ? (journey.length ? 'Add one more country to connect the dots' : 'Your next adventure starts here')
    : `${journey.length} places. One unforgettable journey.`;
  setProgress(0);
  markCurrent(null);
}

function markCurrent(id) {
  document.querySelectorAll('.country.active').forEach(element => element.classList.remove('active'));
  if (id) document.querySelectorAll(`[data-country="${id}"]`).forEach(element => element.classList.add('active'));
  document.querySelectorAll('.stop').forEach(element => element.classList.toggle('current', element.dataset.id === id));
}

function drawRoutes() {
  $('routes').replaceChildren();
  $('pins').replaceChildren();
  $('aircraft').replaceChildren();
  segments = [];
  for (let i = 1; i < journey.length; i++) {
    const [x1, y1] = countryById.get(journey[i - 1]).point;
    let [x2, y2] = countryById.get(journey[i]).point;
    // Use the short route across the date line, repeated at either edge.
    if (x2 - x1 > 500) x2 -= 1000;
    if (x2 - x1 < -500) x2 += 1000;
    const lift = Math.min(115, Math.max(2, Math.hypot(x2 - x1, y2 - y1) * .28));
    const d = `M${x1},${y1}Q${(x1+x2)/2},${Math.max(7, Math.min(y1,y2)-lift)} ${x2},${y2}`;
    let mainPath;
    for (const offset of [-1000, 0, 1000]) {
      const path = svgElement('path', {d, class: 'route-path', transform: `translate(${offset} 0)`});
      $('routes').append(path);
      if (!offset) mainPath = path;
    }
    segments.push({path: mainPath, length: mainPath.getTotalLength()});
  }
  drawPins();
  for (const offset of [-1000, 0, 1000]) {
    const wrapper = svgElement('g', {transform: `translate(${offset} 0)`});
    const plane = svgElement('g', {class: 'flying-plane'});
    plane.append(svgElement('circle', {r: 15, fill: '#fff', stroke: '#c5713f', 'stroke-width': 1}));
    plane.append(svgElement('path', {d: 'M11 0 -9 -7 -5 -1 -11 -3 -11 3 -5 1 -9 7Z', fill: '#315b44', stroke: '#315b44', 'stroke-width': .5}));
    wrapper.append(plane);
    $('aircraft').append(wrapper);
  }
}

function showUndo(message, previousJourney) {
  undoJourney = previousJourney;
  $('toast-message').textContent = message;
  $('toast').hidden = false;
}
$('undo').addEventListener('click', () => {
  if (undoJourney) {
    journey = undoJourney; undoJourney = null;
    save(); render(); feedback('Your previous journey has been restored.');
  }
  $('toast').hidden = true;
});
$('dismiss-toast').addEventListener('click', () => { $('toast').hidden = true; });

function render() {
  resetPlayback();
  $('country-count').textContent = journey.length;
  $('journey-count').textContent = journey.length;
  $('continent-count').textContent = new Set(journey.map(id => countryById.get(id).region).filter(region => region !== 'Seven seas (open ocean)')).size;
  $('empty-state').hidden = journey.length > 0;
  $('list-actions').hidden = journey.length === 0;
  document.querySelectorAll('.country').forEach(element => {
    const selected = journey.includes(element.dataset.country);
    element.classList.toggle('visited', selected);
    const title = element.querySelector('title');
    if (title) title.textContent = `${countryById.get(element.dataset.country).name}${selected ? ' — visited' : ' — click to add'}`;
  });
  $('journey-list').replaceChildren();
  journey.forEach((id, index) => {
    const country = countryById.get(id);
    const item = document.createElement('li');
    item.className = 'stop'; item.dataset.id = id;
    const number = document.createElement('span');
    number.className = 'stop-number'; number.textContent = index + 1;
    const name = document.createElement('span');
    name.className = 'stop-name'; name.textContent = country.name;
    const region = document.createElement('small');
    region.textContent = country.region; name.append(region);
    const controls = document.createElement('div'); controls.className = 'stop-controls';
    for (const [label, symbol, direction] of [['Move earlier', '↑', -1], ['Move later', '↓', 1], ['Remove', '×', 0]]) {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = symbol;
      button.setAttribute('aria-label', `${label}: ${country.name}`);
      button.title = `${label}: ${country.name}`;
      button.disabled = direction === -1 && index === 0 || direction === 1 && index === journey.length - 1;
      button.addEventListener('click', () => {
        if (!direction) {
          const previous = [...journey];
          journey.splice(index, 1);
          showUndo(`${country.name} removed.`, previous);
        } else {
          [journey[index], journey[index + direction]] = [journey[index + direction], journey[index]];
        }
        save(); render();
        if (direction) {
          $('journey-list').querySelector(`[data-id="${id}"] button[aria-label^="${label}"]`)?.focus();
          feedback(`${country.name} moved to stop ${index + direction + 1}.`);
        } else {
          const next = $('journey-list').children[Math.min(index, journey.length - 1)];
          (next?.querySelector('button[aria-label^="Remove"]') || $('country-input')).focus();
          feedback(`${country.name} removed from your journey.`);
        }
      });
      controls.append(button);
    }
    item.append(number, name, controls);
    $('journey-list').append(item);
  });
  drawRoutes();
  fitJourney();
  $('export-png').disabled = $('export-json').disabled = !journey.length;
  $('export-video').disabled = journey.length < 2;
  filterCountries();
  updateStorageMessage();
}

$('sample').addEventListener('click', () => {
  journey = ['GBR', 'ITA', 'IND', 'JPN', 'AUS'];
  save(); render();
  feedback('A sample adventure. Make it yours!');
});
$('clear').addEventListener('click', () => {
  const previous = [...journey];
  journey = [];
  save(); render();
  showUndo('Journey cleared.', previous);
  feedback('A fresh page for your next adventure.');
  $('country-input').focus();
});

function updateFlight() {
  const segment = segments[leg];
  if (!segment) return;
  const point = segment.path.getPointAtLength(fraction * segment.length);
  const before = segment.path.getPointAtLength(Math.max(0, fraction * segment.length - .5));
  const after = segment.path.getPointAtLength(Math.min(segment.length, fraction * segment.length + .5));
  const angle = Math.atan2(after.y - before.y, after.x - before.x) * 180 / Math.PI;
  const wrappedX = (point.x % 1000 + 1000) % 1000;
  $('aircraft').style.display = reducedMotion.matches ? 'none' : '';
  document.querySelectorAll('.flying-plane').forEach(plane => plane.setAttribute('transform', `translate(${wrappedX} ${point.y}) rotate(${angle}) scale(${viewScale})`));
  setProgress((leg + fraction) / segments.length * 100);
}

function tick(time) {
  if (mode !== 'playing') return;
  if (lastTime !== null) fraction += Math.min(time - lastTime, 150) * Number($('speed').value) / 4500;
  lastTime = time;
  if (fraction >= 1) {
    fraction -= 1; leg++;
    if (leg >= segments.length) {
      mode = 'complete';
      $('aircraft').style.display = 'none';
      $('play').querySelector('span').textContent = 'Replay journey';
      $('play').querySelector('use').setAttribute('href', '#play-icon');
      $('playback-label').textContent = `Journey complete · ${journey.length} places, countless memories.`;
      fitJourney();
      markCurrent(journey.at(-1));
      setProgress(100);
      return;
    }
    announceLeg();
  }
  updateFlight();
  frame = requestAnimationFrame(tick);
}
function announceLeg() {
  if (viewMode === 'journey') fitJourney(leg);
  $('playback-label').textContent = `${countryById.get(journey[leg]).name} → ${countryById.get(journey[leg + 1]).name}`;
  markCurrent(journey[leg]);
}
function pause() {
  if (mode !== 'playing') return;
  mode = 'paused'; cancelAnimationFrame(frame); lastTime = null;
  $('play').querySelector('span').textContent = 'Resume journey';
  $('play').querySelector('use').setAttribute('href', '#play-icon');
}
$('play').addEventListener('click', () => {
  if (mode === 'playing') { pause(); return; }
  if (journey.length < 2) return;
  if (mode !== 'paused') { leg = 0; fraction = 0; }
  mode = 'playing'; lastTime = null;
  $('play').querySelector('span').textContent = 'Pause journey';
  $('play').querySelector('use').setAttribute('href', '#pause-icon');
  announceLeg(); updateFlight();
  frame = requestAnimationFrame(tick);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) $('aircraft').style.display = 'none';
});

function fitJourney(activeLeg = null) {
  let box = [0, 0, 1000, 570];
  if (viewMode === 'journey' && journey.length) {
    const ids = activeLeg === null ? journey : journey.slice(activeLeg, activeLeg + 2);
    const points = ids.map(id => countryById.get(id).point);
    const paths = activeLeg === null ? segments : [segments[activeLeg]];
    for (const segment of paths.filter(Boolean)) {
      const b = segment.path.getBBox();
      points.push([b.x, b.y], [b.x + b.width, b.y + b.height]);
    }
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    // Keep date-line routes visible on both sides of the world map.
    if (left >= 0 && right <= 1000) {
      const width = Math.min(1000, Math.max(activeLeg === null ? 110 : 70, (right-left)*1.5, (bottom-top)*1.5/0.57));
      const height = width * .57;
      box = [Math.max(0, Math.min(1000-width, (left+right-width)/2)), Math.max(0, Math.min(570-height, (top+bottom-height)/2)), width, height];
    }
  }
  $('world-map').setAttribute('viewBox', box.join(' '));
  viewScale = box[2] / 1000;
  document.querySelector('.ocean-labels').setAttribute('visibility', box[2] < 600 ? 'hidden' : 'visible');
  drawPins();
  document.querySelectorAll('.small-country').forEach(dot => dot.setAttribute('r', 2.3 * viewScale));
  document.querySelectorAll('.route-path').forEach(path => {
    path.style.strokeWidth = 1.7 * viewScale;
    path.style.strokeDasharray = `${4*viewScale} ${4*viewScale}`;
  });
  $('journey-view').setAttribute('aria-pressed', viewMode === 'journey');
  $('world-view').setAttribute('aria-pressed', viewMode === 'world');
}
function drawPins() {
  $('pins').replaceChildren();
  const pins = journey.map(id => ({anchor: countryById.get(id).point, point: [...countryById.get(id).point]}));
  const gap = 25 * viewScale;
  // Separate nearby numbered markers and retain their real location with leader lines.
  for (let pass = 0; pass < 80; pass++) {
    for (let i = 0; i < pins.length; i++) for (let j = i+1; j < pins.length; j++) {
      let dx = pins[j].point[0]-pins[i].point[0], dy = pins[j].point[1]-pins[i].point[1];
      const distance = Math.hypot(dx,dy);
      if (distance >= gap) continue;
      if (distance < .001) { dx = 1; dy = 0; }
      const length = Math.hypot(dx,dy), push = (gap-distance)/2;
      pins[i].point[0] -= dx/length*push; pins[i].point[1] -= dy/length*push;
      pins[j].point[0] += dx/length*push; pins[j].point[1] += dy/length*push;
    }
  }
  pins.forEach(({anchor:[ax,ay],point:[x,y]}, index) => {
    if (Math.hypot(x-ax,y-ay) > viewScale) {
      $('pins').append(svgElement('path', {d:`M${ax},${ay}L${x},${y}`,fill:'none',stroke:'#31644c','stroke-width':viewScale}));
      $('pins').append(svgElement('circle',{cx:ax,cy:ay,r:2*viewScale,fill:'#31644c'}));
    }
    const pin = svgElement('g',{transform:`translate(${x} ${y}) scale(${viewScale})`});
    pin.append(svgElement('circle',{r:9,class:'pin-circle'}));
    const label = svgElement('text',{class:'pin-number'}); label.textContent = index+1;
    pin.append(label); $('pins').append(pin);
  });
  drawCountryNames(pins);
}
for (const name of ['journey','world']) $(`${name}-view`).addEventListener('click', () => {
  viewMode = name;
  fitJourney(mode === 'playing' || mode === 'paused' ? leg : null);
  if (mode === 'playing' || mode === 'paused') updateFlight();
});
function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
$('export-json').addEventListener('click', () => {
  download(new Blob([JSON.stringify({app:'Wayfarer',version:1,title:displayTitle(),stops:journey.map((id,index)=>({order:index+1,id,name:countryById.get(id).name}))},null,2)], {type:'application/json'}), 'wayfarer-journey.json');
  $('export-status').textContent = 'Route exported in visit order.';
});
$('export-png').addEventListener('click', async () => {
  const button = $('export-png'); button.disabled = true;
  $('export-status').textContent = 'Preparing your map…';
  try {
    const image = await mapSnapshot();
    const canvas = document.createElement('canvas');
    canvas.width = 1600; canvas.height = 1012;
    const ctx = canvas.getContext('2d');
    paintMap(ctx, image, canvas.width);
    const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if (!blob) throw new Error('Image export unavailable');
    download(blob,'wayfarer-map.png');
    $('export-status').textContent = 'Map exported as a PNG image.';
  } catch {
    $('export-status').textContent = 'Could not export the image. Try again or save the route as JSON.';
  } finally {
    button.disabled = !journey.length;
  }
});
// Exports deliberately contain only the custom title and the map.
function paintMap(ctx, image, width) {
  const scale = width / 1280;
  ctx.fillStyle = '#f6f7f2'; ctx.fillRect(0, 0, width, 810 * scale);
  ctx.fillStyle = '#234f49';
  let size = 36 * scale;
  ctx.font = `${size}px Georgia`;
  while (ctx.measureText(displayTitle()).width > width - 70 * scale && size > 12 * scale) {
    size -= scale; ctx.font = `${size}px Georgia`;
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(displayTitle(), width / 2, 40 * scale, width - 70 * scale);
  ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  ctx.drawImage(image, 0, 80 * scale, width, width * .57);
}

async function mapSnapshot() {
    const original = $('world-map'), clone = original.cloneNode(true);
    const sources = [original, ...original.querySelectorAll('*')];
    const targets = [clone, ...clone.querySelectorAll('*')];
    const properties = ['vector-effect','fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin','opacity','font-family','font-size','font-weight','letter-spacing','text-anchor','dominant-baseline'];
    targets.forEach((target,i) => {
      const computed = getComputedStyle(sources[i]);
      for (const property of properties) target.style.setProperty(property, computed.getPropertyValue(property));
      target.style.transition = 'none';
      if (target.matches('.country')) target.style.fill = target.classList.contains('visited') ? '#e9a365' : '#c9ded6';
    });
    clone.querySelector('#aircraft').remove();
    clone.setAttribute('xmlns', NS); clone.setAttribute('width','1600'); clone.setAttribute('height','912');
    clone.style.width = '1600px'; clone.style.height = '912px';
    const imageUrl = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)],{type:'image/svg+xml;charset=utf-8'}));
    const image = new Image();
    try { image.src = imageUrl; await image.decode(); return image; }
    finally { URL.revokeObjectURL(imageUrl); }

}
function drawCountryNames(pins) {
  const [vx,vy,vw,vh] = $('world-map').getAttribute('viewBox').split(' ').map(Number);
  const scale = viewScale * Math.max(1, 900 / ($('world-map').clientWidth || 900));
  const occupied = pins.map(({point:[x,y]}) => [x-11*viewScale,y-11*viewScale,22*viewScale,22*viewScale]);
  const overlaps = (a,b) => a[0]<b[0]+b[2]+2*scale && a[0]+a[2]+2*scale>b[0] && a[1]<b[1]+b[3]+2*scale && a[1]+a[3]+2*scale>b[1];
  pins.forEach(({point:[x,y]}, i) => {
    const name = countryById.get(journey[i]).name;
    const width = (name.length*7+18)*scale, height = 24*scale;
    let chosen;
    for (let ring=0;ring<30 && !chosen;ring++) {
      const offset = (17+ring*25)*scale;
      for (const [dx,dy] of [[offset,-height/2],[-width-offset,-height/2],[-width/2,-offset-height],[-width/2,offset]]) {
        const box = [Math.max(vx+3*scale,Math.min(vx+vw-width-3*scale,x+dx)),Math.max(vy+3*scale,Math.min(vy+vh-height-30*scale,y+dy)),width,height];
        if (!occupied.some(other=>overlaps(box,other))) { chosen=box; break; }
      }
    }
    if (!chosen) chosen=[x+16*scale,y+16*scale,width,height];
    occupied.push(chosen);
    const [bx,by,w,h]=chosen;
    $('pins').append(svgElement('path',{d:`M${x},${y}L${Math.max(bx,Math.min(bx+w,x))},${Math.max(by,Math.min(by+h,y))}`,stroke:'#58796f','stroke-width':viewScale,fill:'none'}));
    const group=svgElement('g',{class:'country-name-label'});
    group.append(svgElement('rect',{x:bx,y:by,width:w,height:h,rx:5*scale,fill:'#fffdf7',stroke:'#9bbcb1','stroke-width':.6*scale}));
    const text=svgElement('text',{x:bx+9*scale,y:by+h/2,'dominant-baseline':'central',fill:'#234f49','font-family':'Arial, sans-serif','font-size':12*scale,'font-weight':600});
    text.textContent=name;group.append(text);$('pins').append(group);
  });
}
window.addEventListener('resize',()=>{drawPins();});

const videoTypes = {
  mp4: ['video/mp4;codecs=avc1.42E01E', 'video/mp4'],
  webm: ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
};
function supportedVideoType(format) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return null;
  return videoTypes[format].find(type => MediaRecorder.isTypeSupported(type));
}
function updateVideoFormat() {
  const format = $('video-format').value;
  $('export-video').textContent = `Export journey · ${format.toUpperCase()}`;
  $('video-support').textContent = supportedVideoType(format)
    ? 'Exports only your title and animated map. Keep this tab visible.'
    : `${format.toUpperCase()} recording is unavailable in this browser. ${format === 'mp4' ? 'Try an updated Chrome, Edge or Safari, or choose WebM.' : 'Try another format or an updated browser.'}`;
}
$('video-format').addEventListener('change', updateVideoFormat);
updateVideoFormat();

let cancelVideo = false;
let finishVideoFrame = () => {};
function cancelVideoExport() { cancelVideo = true; finishVideoFrame(); }
$('cancel-video').addEventListener('click', cancelVideoExport);
$('export-video').addEventListener('click',async()=>{
  if (journey.length<2) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    $('export-status').textContent='Video export needs a recent Chrome, Edge, Firefox or Safari browser.';return;
  }
  const format = $('video-format').value;
  const mime = supportedVideoType(format);
  if (!mime) { $('export-status').textContent = $('video-support').textContent; return; }
  isExporting = true;
  pause(); resetPlayback();
  const savedView = viewMode;
  const speed = Number($('speed').value);
  const controls = [...document.querySelectorAll('button,input,select')].filter(el=>el.id!=='cancel-video');
  const disabled = controls.map(el=>el.disabled);
  controls.forEach(el=>{el.disabled=true;});
  $('cancel-video').hidden=false;cancelVideo=false;
  const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=810;
  const ctx=canvas.getContext('2d');
  let recorder,stream;
  const hidden=()=>{if(document.hidden)cancelVideoExport();};
  document.addEventListener('visibilitychange',hidden);
  try {
    stream=canvas.captureStream(30);
    recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:5000000});
    const chunks=[];
    recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
    const stopped=new Promise((resolve,reject)=>{recorder.onstop=resolve;recorder.onerror=()=>{cancelVideoExport();reject(new Error('Recording failed'));};});
    stopped.catch(() => {});
    // Capture static, styled map once per hop; animate the plane directly on canvas.
    viewMode='journey';
    for(let i=0;i<segments.length && !cancelVideo;i++) {
      fitJourney(i);
      const image=await mapSnapshot();
      if (cancelVideo) break;
      const [vx,vy,vw,vh]=$('world-map').getAttribute('viewBox').split(' ').map(Number);
      const segment=segments[i],duration=4500/speed;
      const from=countryById.get(journey[i]).name,to=countryById.get(journey[i+1]).name;
      const paint=t=>{
        paintMap(ctx,image,1280);
        const point=segment.path.getPointAtLength(t*segment.length);
        const ahead=segment.path.getPointAtLength(Math.min(segment.length,t*segment.length+1));
        const behind=segment.path.getPointAtLength(Math.max(0,t*segment.length-1));
        const angle=Math.atan2(ahead.y-behind.y,ahead.x-behind.x);
        const px=(((point.x%1000+1000)%1000)-vx)/vw*1280,py=80+(point.y-vy)/vh*729.6;
        ctx.save();ctx.beginPath();ctx.rect(0,80,1280,729.6);ctx.clip();ctx.translate(px,py);ctx.rotate(angle);
        ctx.fillStyle='#fffdf7';ctx.strokeStyle='#e7784b';ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,21,0,Math.PI*2);ctx.fill();ctx.stroke();
        ctx.fillStyle='#235b70';ctx.beginPath();ctx.moveTo(14,0);ctx.lineTo(-11,-9);ctx.lineTo(-6,0);ctx.lineTo(-11,9);ctx.closePath();ctx.fill();ctx.restore();

      };
      paint(0);
      if(recorder.state==='inactive')recorder.start(250);
      $('export-status').textContent=`Recording ${i+1}/${segments.length}: ${from} → ${to}. Keep this tab open.`;
      await new Promise(resolve=>{
        const start=performance.now();
        let animation;
        finishVideoFrame=()=>{cancelAnimationFrame(animation);resolve();};
        function animate(now){const t=Math.min(1,(now-start)/duration);paint(t);if(cancelVideo||t>=1)finishVideoFrame();else animation=requestAnimationFrame(animate);}
        animation=requestAnimationFrame(animate);
      });
    }
    if (recorder.state !== 'inactive') { recorder.stop(); await stopped; }
    if(!cancelVideo){download(new Blob(chunks,{type:mime}),`wayfarer-journey.${format}`);$('export-status').textContent=`Your ${format.toUpperCase()} journey video is ready.`;}
    else $('export-status').textContent='Video export cancelled. Keep the tab visible while recording.';
  } catch(error) {
    if(recorder && recorder.state!=='inactive')recorder.stop();
    $('export-status').textContent='Video export could not finish. Try again in a recent Chrome or Edge browser.';
  } finally {
    isExporting = false;
    finishVideoFrame = () => {};
    stream?.getTracks().forEach(track=>track.stop());
    document.removeEventListener('visibilitychange',hidden);
    controls.forEach((el,i)=>{el.disabled=disabled[i];});$('cancel-video').hidden=true;
    viewMode=savedView;fitJourney();
  }
});
render();
