// A local, non-interactive layer below the online tiles. Missing tiles stay transparent.
function campusUnderlay(L, map, onChange) {
  const coverage = L.latLngBounds([18.382,109.986], [18.413,110.028]);
  const pane = 'campusDetail';
  const element = map.createPane(pane);
  element.style.zIndex = 190;
  element.style.pointerEvents = 'none';
  const shapes = L.layerGroup(), labels = L.layerGroup(), details = L.layerGroup();
  let pending = false, ready = false;
  const colors = {land:'#f6f4ef', wood:'#d3e8c9', campus:'#fffce9', water:'#b6dce8', green:'#ccf1d9', area:'#f3efdf', building:'#ddd7d2'};
  function draw(rows) {
    const options = { pane, interactive:false };
    for (const [kind,name,points] of rows) {
      if (kind === 'road') {
        L.polyline(points,{...options,color:'#c5ced7',weight:6}).addTo(shapes);
        L.polyline(points,{...options,color:'white',weight:4}).addTo(shapes);
      } else {
        const area = L.polygon(points,{...options,fillOpacity:1,color:colors[kind],weight:1}).addTo(shapes);
        if (!name) continue;
        const content = document.createElement('span');
        content.textContent = name;
        L.tooltip({...options,className:'campus-label',direction:'center',opacity:1})
          .setLatLng(area.getBounds().getCenter()).setContent(content).addTo(kind === 'building' ? details : labels);
      }
    }
  }
  function update() {
    const visible = map.getZoom() >= 13 && coverage.intersects(map.getBounds());
    if (visible && !ready && !pending) {
      pending = true;
      fetch('./campus-data/lingshui.json?v=17').then(response => {
        if (!response.ok) throw new Error();
        return response.json();
      }).then(rows => {
        draw(rows);
        ready = true;
        update();
        onChange();
      }).catch(() => { pending = false; });
    }
    if (ready && visible) shapes.addTo(map); else shapes.remove();
    if (ready && visible && map.getZoom() >= 16) labels.addTo(map); else labels.remove();
    if (ready && visible && map.getZoom() >= 17) details.addTo(map); else details.remove();
  }
  return {
    update,
    shown() { return map.hasLayer(shapes) && coverage.contains(map.getCenter()); }
  };
}

export function streetBasemap(L, map, status) {
  const tiles = L.gridLayer({maxZoom:19, keepBuffer:1});
  map.attributionControl.addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors');
  const jobs = new Map();
  const local = campusUnderlay(L,map,report);
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重试底图';
  retry.onclick = () => retryVisible(false);
  let recoveryTimer;

  function visibleJobs() {
    const bounds = map.getContainer().getBoundingClientRect();
    return [...jobs.values()].filter(({tile,zoom}) => {
      if (map.getZoom() !== zoom) return false;
      const r = tile.getBoundingClientRect();
      return r.right > bounds.left && r.left < bounds.right && r.bottom > bounds.top && r.top < bounds.bottom;
    });
  }
  function report() {
    clearTimeout(recoveryTimer);
    if (!map.hasLayer(tiles)) {
      status.textContent = local.shown() ? '正在使用陵水简图' : '在线底图已关闭';
      return;
    }
    const visible = visibleJobs();
    // A proxy can recover without Windows firing an "online" event.
    // Limit background recovery to two single requests per failed tile.
    const next = Math.min(...visible.map(job => job.nextTry));
    if (Number.isFinite(next) && !document.hidden && navigator.onLine) {
      recoveryTimer = setTimeout(() => retryVisible(true), Math.max(0, next - Date.now()));
    }
    const missing = visible.some(job => job.state === 'missing');
    const coarse = visible.some(job => job.state === 'coarse');
    if (missing || coarse) {
      const message = missing ? (local.shown() ? '在线底图不完整，已启用陵水简图' : '底图不完整，可输入经纬度')
        : '部分区域使用低清底图';
      status.replaceChildren(message+' ', retry);
    } else {
      status.textContent = visible.some(job => job.state === 'loading') ? '正在加载底图…' : '';
    }
  }
  function retryVisible(automatic) {
    if (!map.hasLayer(tiles) || document.hidden || !map.getContainer().clientWidth) return;
    local.update();
    for (const job of visibleJobs()) {
      if (automatic && job.nextTry > Date.now()) continue;
      if (job.state === 'missing' || job.state === 'coarse') job.start(automatic);
    }
    report();
  }
  function resume() {
    if (document.hidden || !navigator.onLine || !map.getContainer().clientWidth) return;
    local.update();
    // Handle a suspended tab returning to the foreground after a long outage.
    if (map.hasLayer(tiles)) {
      for (const job of visibleJobs()) {
        if (job.failedAt && Date.now() - job.failedAt >= 5000) job.start(true);
      }
    }
    report();
  }
  map.whenReady(() => {
    local.update();
    map.on('moveend', local.update);
    map.on('moveend', report);
    window.addEventListener('focus',resume);
    document.addEventListener('visibilitychange',resume);
  });
  map.on('unload', () => {
    window.removeEventListener('focus',resume);
    document.removeEventListener('visibilitychange',resume);
    clearTimeout(recoveryTimer);
  });

  tiles.createTile = function({x,y,z}, done) {
    const tile = document.createElement('div');
    tile.style.overflow = 'hidden';
    let timer, image, finished = false;
    function cancel() {
      clearTimeout(timer);
      if (image) {
        image.onload = image.onerror = null;
        image.removeAttribute('src');
        image = null;
      }
    }
    function settle(state) {
      job.state = state;
      if (state !== 'ready') {
        job.failedAt = Date.now();
        job.nextTry = job.failedAt + ([6000, 30000][job.recoveries] ?? Infinity);
      }
      // Leaflet tracks one completion per tile, even after a manual retry.
      if (!finished) {
        finished = true;
        // Ready even when transparent: a later retry fills the same visible container.
        done(null, tile);
      } else report();
    }
    function request(attempt) {
      const parent = attempt === 2;
      const img = image = new Image();
      img.alt = '';
      img.className = 'street-image';
      img.onload = () => {
        clearTimeout(timer);
        image = null;
        if (parent) {
          // Scale the correct quadrant of the parent, preserving map alignment.
          img.style.transformOrigin = (x%2*100)+'% '+(y%2*100)+'%';
          img.style.transform = 'scale(2)';
        }
        tile.replaceChildren(img);
        settle(parent ? 'coarse' : 'ready');
      };
      img.onerror = () => {
        cancel();
        if (!job.recoveries && !attempt) timer = setTimeout(() => request(1), 800);
        else if (!job.recoveries && !parent && z > 0) request(2);
        else settle(tile.childElementCount ? 'coarse' : 'missing');
      };
      timer = setTimeout(img.onerror, 4500);
      const path = parent ? [z-1,Math.floor(x/2),Math.floor(y/2)] : [z,x,y];
      img.src = 'https://tile.openstreetmap.org/'+path.join('/')+'.png';
    }
    const job = {tile, zoom:z, cancel, recoveries:0, start(automatic = false) {
      job.recoveries = automatic ? job.recoveries + 1 : 0;
      job.failedAt = null;
      job.nextTry = Infinity;
      job.state = 'loading';
      request(0);
    }};
    jobs.set(tile,job);
    job.start();
    return tile;
  };
  tiles.on('tileunload', ({tile}) => { jobs.get(tile)?.cancel(); jobs.delete(tile); });
  tiles.on('loading', () => { status.textContent = '正在加载底图…'; });
  tiles.on('load', report);
  const online = () => retryVisible(false);
  tiles.on('add', () => window.addEventListener('online',online));
  tiles.on('remove', () => {
    window.removeEventListener('online',online);
    report();
  });
  return tiles;
}
