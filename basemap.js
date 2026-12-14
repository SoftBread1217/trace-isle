// A local, non-interactive layer below the online tiles. Missing tiles stay transparent.
function campusUnderlay(L, map, onChange) {
  const coverage = L.latLngBounds([18.3971,110.0069], [18.4055,110.0199]);
  const pane = 'campusDetail';
  const element = map.createPane(pane);
  element.style.zIndex = 190;
  element.style.pointerEvents = 'none';
  const shapes = L.layerGroup(), labels = L.layerGroup(), details = L.layerGroup();
  let pending = false, ready = false, active = false;
  const colors = {campus:'#fffce9', water:'#b6dce8', green:'#ccf1d9', area:'#f3efdf', building:'#ddd7d2'};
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
    const visible = active && map.getZoom() >= 15 && coverage.intersects(map.getBounds());
    if (visible && !ready && !pending) {
      pending = true;
      fetch('./campus-data/lingshui.json').then(response => {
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
    enable() { active = true; map.on('moveend',update); update(); },
    disable() { active = false; map.off('moveend',update); update(); },
    shown() { return map.hasLayer(shapes) && coverage.contains(map.getCenter()); }
  };
}

export function streetBasemap(L, map, status) {
  const tiles = L.gridLayer({
    maxZoom:19, keepBuffer:1,
    attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  });
  const jobs = new Map();
  const local = campusUnderlay(L,map,report);
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重试底图';
  retry.onclick = retryVisible;

  function visibleJobs() {
    const bounds = map.getContainer().getBoundingClientRect();
    return [...jobs.values()].filter(({tile,zoom}) => {
      if (map.getZoom() !== zoom) return false;
      const r = tile.getBoundingClientRect();
      return r.right > bounds.left && r.left < bounds.right && r.bottom > bounds.top && r.top < bounds.bottom;
    });
  }
  function report() {
    if (!map.hasLayer(tiles)) return;
    const visible = visibleJobs();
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
  function retryVisible() {
    for (const job of visibleJobs()) {
      if (job.state === 'missing' || job.state === 'coarse') job.start();
    }
    report();
  }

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
        if (!attempt) timer = setTimeout(() => request(1), 800);
        else if (!parent && z > 0) request(2);
        else settle(tile.childElementCount ? 'coarse' : 'missing');
      };
      timer = setTimeout(img.onerror, 4500);
      const path = parent ? [z-1,Math.floor(x/2),Math.floor(y/2)] : [z,x,y];
      img.src = 'https://tile.openstreetmap.org/'+path.join('/')+'.png';
    }
    const job = {tile,zoom:z,cancel,start() { job.state = 'loading'; request(0); }};
    jobs.set(tile,job);
    job.start();
    return tile;
  };
  tiles.on('tileunload', ({tile}) => { jobs.get(tile)?.cancel(); jobs.delete(tile); });
  tiles.on('loading', () => { status.textContent = '正在加载底图…'; });
  tiles.on('load', report);
  tiles.on('add', () => {
    local.enable();
    map.on('moveend', report);
    window.addEventListener('online',retryVisible);
  });
  tiles.on('remove', () => {
    local.disable();
    map.off('moveend', report);
    window.removeEventListener('online',retryVisible);
    status.textContent = '';
  });
  return tiles;
}
