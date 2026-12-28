import * as THREE from "./vendor/three/three.module.mjs";

export function boardPosition(square) {
  if (!/^[a-h][1-8]$/.test(square)) throw new Error("Invalid chess square.");
  return {x: square.charCodeAt(0) - 97 - 3.5, z: 4.5 - Number(square[1])};
}

export function nearestAngle(current, side) {
  if (!["w", "b"].includes(side)) throw new Error("Invalid chess view.");
  const target = side === "b" ? Math.PI : 0;
  return current + Math.atan2(Math.sin(target - current), Math.cos(target - current));
}

export function coordinateEdges(side) {
  if (!["w", "b"].includes(side)) throw new Error("Invalid chess view.");
  return side === "w" ? {filesZ: 4.15, ranksX: -4.15} : {filesZ: -4.15, ranksX: 4.15};
}

export function createChessScene(container, onSquare, onError) {
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.setAttribute("aria-hidden", "true");
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  const raycaster = new THREE.Raycaster();
  const pieces = new THREE.Group(), scenery = new THREE.Group();
  const tiles = [], geometries = new Set(), materials = new Set(), labelTextures = new Set();
  const badgeMaterials = new Map(), fileLabels = [], rankLabels = [];
  const white = material(0xfff1d2, 0.15), black = material(0x202237, 0.25);
  const gold = material(0xe9b963, 0.6), pale = material(0xdde5d8), dark = material(0x36584e);
  const accents = {w: material(0x74bb98, 0.3), b: material(0x678bc3, 0.3)};
  let frame = 0, disposed = false, visible = true, angle = 0, targetAngle = 0, firstView = true;
  let positionKey = "", themeKey = "", artworkKey = "", artworkGeneration = 0, lastTime = 0;
  let baseTexture = null, backdropTexture = null, pieceTextures = [];
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function material(color, metalness = 0) {
    const value = new THREE.MeshStandardMaterial({color, metalness, roughness: 0.45});
    materials.add(value);
    return value;
  }
  function mesh(geometry, surface, parent, x = 0, y = 0, z = 0) {
    geometries.add(geometry);
    const value = new THREE.Mesh(geometry, surface);
    value.position.set(x, y, z); value.castShadow = true; value.receiveShadow = true;
    parent.add(value);
    return value;
  }
  function body(profile, surface, parent, y = 0) {
    return mesh(new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), 28), surface, parent, 0, y);
  }
  function box(w, h, d, surface, parent, x, y, z) {
    return mesh(new THREE.BoxGeometry(w, h, d), surface, parent, x, y, z);
  }
  function badgeMaterial(type, color) {
    const key = color + type;
    if (badgeMaterials.has(key)) return badgeMaterials.get(key);
    const canvas = document.createElement("canvas"); canvas.width=64; canvas.height=64;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Chess piece labels could not be drawn.");
    context.fillStyle = color === "w" ? "#fff1d2" : "#202237";
    context.strokeStyle = color === "w" ? "#202237" : "#fff1d2";
    context.lineWidth = 4;
    context.beginPath(); context.arc(32,32,28,0,Math.PI*2); context.fill(); context.stroke();
    context.fillStyle = context.strokeStyle; context.font = "bold 39px sans-serif";
    context.textAlign = "center"; context.textBaseline = "middle"; context.fillText(type.toUpperCase(),32,34);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    labelTextures.add(texture);
    const surface = new THREE.SpriteMaterial({map:texture,depthTest:false});
    materials.add(surface); badgeMaterials.set(key,surface);
    return surface;
  }
  function piece(type, color, square) {
    const group = new THREE.Group(), surface = color === "w" ? white : black;
    const location = boardPosition(square);
    group.position.set(location.x, 0.24, location.z);
    group.scale.setScalar(0.8);
    group.userData.square = square;
    group.rotation.y = color === "w" ? 0 : Math.PI;
    const height = {p: 0.7, n: 1, b: 1.1, r: 0.95, q: 1.25, k: 1.4}[type];
    body([[0,0],[0.32,0],[0.35,0.07],[0.3,0.15],[0.2,0.18],[0.18,0.24]], surface, group);
    const mantle = body([[0.19,0],[0.23,0.08],[0.13,0.18],[0.1,height - 0.32],[0.2,height - 0.25]], accents[color], group, 0.24);
    mantle.userData.type = type; mantle.userData.color = color;
    if (type === "p") mesh(new THREE.SphereGeometry(0.26, 20, 14), surface, group, 0, height + 0.1);
    if (type === "k") {
      body([[0.21,0],[0.24,0.09],[0.15,0.2]], surface, group, height);
      box(0.13,0.46,0.13,surface,group,0,height+0.38,0);
      box(0.42,0.13,0.13,surface,group,0,height+0.43,0);
    }
    if (type === "q") {
      body([[0.16,0],[0.33,0.18],[0.28,0.24]], surface, group, height);
      for (let i=0;i<7;i++) {
        const a = i * Math.PI * 2 / 7;
        mesh(new THREE.SphereGeometry(0.075,12,8), gold, group, Math.sin(a)*0.3,height+0.26,Math.cos(a)*0.3);
      }
      mesh(new THREE.SphereGeometry(0.08,12,8), surface, group, 0,height+0.34);
    }
    if (type === "r") {
      body([[0.23,0],[0.26,0.13],[0.26,0.23]], surface, group, height);
      for (let i=0;i<4;i++) {
        const a=i*Math.PI/2;
        box(0.18,0.22,0.18,surface,group,Math.sin(a)*0.2,height+0.31,Math.cos(a)*0.2);
      }
    }
    if (type === "b") {
      const head = mesh(new THREE.SphereGeometry(0.23,20,16), surface, group, 0,height+0.16);
      head.scale.y = 1.6;
      const slit = box(0.055,0.25,0.47,accents[color],group,0,height+0.27,0);
      slit.rotation.z = -0.45;
      mesh(new THREE.SphereGeometry(0.07,12,8), gold, group, 0,height+0.5);
    }
    if (type === "n") {
      const shape = new THREE.Shape();
      shape.moveTo(-0.25,0); shape.lineTo(0.2,0); shape.lineTo(0.12,0.3);
      shape.lineTo(0.28,0.44); shape.lineTo(0.28,0.63); shape.lineTo(0.03,0.72);
      shape.lineTo(-0.03,0.88); shape.lineTo(-0.14,0.65); shape.lineTo(-0.27,0.45); shape.closePath();
      const head = mesh(new THREE.ExtrudeGeometry(shape,{depth:0.2,bevelEnabled:true,bevelSize:0.035,bevelThickness:0.035,bevelSegments:2,steps:1}),surface,group,0,height-0.05,-0.1);
      head.rotation.y = -Math.PI/2;
      mesh(new THREE.SphereGeometry(0.035,10,8),gold,group,-0.13,height+0.53,-0.16);
      mesh(new THREE.SphereGeometry(0.035,10,8),gold,group,0.13,height+0.53,-0.16);
    }
    const badge = new THREE.Sprite(badgeMaterial(type,color));
    badge.scale.set(0.43,0.43,1); badge.position.y = 0.7;
    group.userData.badge = badge; group.add(badge);
    pieces.add(group);
  }
  function clearPieces() {
    pieces.traverse(object => {
      if (object.isMesh) { object.geometry.dispose(); geometries.delete(object.geometry); }
      if (object.userData.themed) { object.material.dispose(); materials.delete(object.material); }
    });
    pieces.clear();
    pieceTextures.forEach(texture => texture.dispose()); pieceTextures = [];
  }
  function applyPieceTextures() {
    pieces.traverse(object => {
      if (!object.userData.type) return;
      if (object.userData.themed) { object.material.dispose(); materials.delete(object.material); }
      const color = object.userData.color;
      if (!baseTexture) { object.material = accents[color]; object.userData.themed = false; return; }
      const map = baseTexture.clone();
      map.repeat.set(1/6, 1/2);
      map.offset.set("kqrbnp".indexOf(object.userData.type)/6, color === "w" ? 1/2 : 0);
      map.needsUpdate = true;
      pieceTextures.push(map);
      const surface = material(0xffffff,0.2); surface.map = map;
      object.material = surface; object.userData.themed = true;
    });
  }
  mesh(new THREE.CylinderGeometry(7,7.2,0.22,64),dark,scenery,0,-0.48,0);
  box(8.5,0.32,8.5,gold,scene,0,-0.02,0);
  for (let r=1;r<=8;r++) for (const f of "abcdefgh") {
    const square=f+r, location=boardPosition(square);
    const tile=box(0.99,0.16,0.99,(f.charCodeAt(0)+r)%2===0 ? dark : pale,scene,location.x,0.15,location.z);
    tile.userData.square=square; tiles.push(tile);
  }
  function coordinate(text, x, z) {
    const canvas = document.createElement("canvas"); canvas.width=64; canvas.height=64;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Chess coordinates could not be drawn.");
    context.fillStyle="#202237"; context.fillRect(0,0,64,64);
    context.fillStyle="#fff1d2"; context.font="bold 42px sans-serif"; context.textAlign="center";
    context.textBaseline="middle"; context.fillText(text,32,34);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace=THREE.SRGBColorSpace;
    labelTextures.add(texture);
    const surface = new THREE.SpriteMaterial({map:texture,depthTest:false});
    materials.add(surface);
    const label = new THREE.Sprite(surface);
    label.position.set(x,0.3,z); label.scale.set(0.32,0.32,1); scene.add(label);
    return label;
  }
  for (let i=0;i<8;i++) {
    fileLabels.push(coordinate("abcdefgh"[i],i-3.5,4.15));
    rankLabels.push(coordinate(String(i+1),-4.15,3.5-i));
  }
  scene.add(pieces,scenery);
  scene.add(new THREE.HemisphereLight(0xdfeaff,0x45415c,2.4));
  const sun = new THREE.DirectionalLight(0xffe7c1,3.5);
  sun.position.set(-5,12,6); sun.castShadow=true;
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-8,right:8,top:8,bottom:-8,near:0.1,far:30});
  sun.shadow.bias=-0.001;
  scene.add(sun);
  const marker = mesh(new THREE.RingGeometry(0.29,0.37,32),new THREE.MeshBasicMaterial({color:0xffd55e,side:THREE.DoubleSide}),scene);
  materials.add(marker.material); marker.rotation.x=-Math.PI/2; marker.visible=false;
  const hints = new THREE.Group(); scene.add(hints);
  const hintGeometry = new THREE.RingGeometry(0.29,0.36,32);
  geometries.add(hintGeometry);
  const hintMaterial = new THREE.MeshBasicMaterial({color:0x8dffb4,side:THREE.DoubleSide});
  materials.add(hintMaterial);
  const lastMoveMarkers = new THREE.Group(); scene.add(lastMoveMarkers);
  const lastMoveMaterial = new THREE.MeshBasicMaterial({color:0x4c96e8,side:THREE.DoubleSide});
  materials.add(lastMoveMaterial);

  function draw(time = performance.now()) {
    frame = 0;
    if (disposed || !visible || document.hidden) return;
    const delta = Math.min((time-lastTime)/1000,0.05); lastTime=time;
    angle = motion.matches ? targetAngle : angle + (targetAngle-angle)*Math.min(1,delta*7);
    if (Math.abs(targetAngle-angle)<0.002) angle=targetAngle;
    camera.position.set(Math.sin(angle)*10,15,Math.cos(angle)*10);
    camera.lookAt(0,0.3,0);
    const edges = coordinateEdges(Math.cos(angle)>=0 ? "w" : "b");
    fileLabels.forEach(label => { label.position.z = edges.filesZ; });
    rankLabels.forEach(label => { label.position.x = edges.ranksX; });
    pieces.children.forEach(group => {
      const direction = angle - group.rotation.y;
      group.userData.badge.position.x = Math.sin(direction)*0.43;
      group.userData.badge.position.z = Math.cos(direction)*0.43;
    });
    container.dataset.side = Math.cos(targetAngle)>=0 ? "w" : "b";
    container.dataset.animating = String(angle!==targetAngle);
    renderer.render(scene,camera);
    if (angle!==targetAngle) frame=requestAnimationFrame(draw);
  }
  function schedule() {
    if (!disposed && visible && !document.hidden && !frame) { lastTime=performance.now(); frame=requestAnimationFrame(draw); }
  }
  function resize() {
    const w=container.clientWidth, h=container.clientHeight;
    if (!w || !h || disposed) return;
    renderer.setSize(w,h,false); camera.aspect=w/h; camera.updateProjectionMatrix(); schedule();
  }
  const observer = new ResizeObserver(resize); observer.observe(container);
  const pointer = event => {
    if (disposed || !visible || angle!==targetAngle || event.button!==0) return;
    const rect=renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1),camera);
    const hits=raycaster.intersectObjects([...tiles,...pieces.children],true);
    if (!hits.length) return;
    let object=hits[0].object;
    while (object && !object.userData.square) object=object.parent;
    if (object) onSquare(object.userData.square);
  };
  const contextLost = event => {
    event.preventDefault();
    onError(new Error("3D graphics stopped responding. The 2D board is available."));
  };
  const visibility = () => { if (document.hidden && frame) { cancelAnimationFrame(frame); frame=0; } else schedule(); };
  renderer.domElement.addEventListener("pointerup",pointer);
  renderer.domElement.addEventListener("webglcontextlost",contextLost);
  document.addEventListener("visibilitychange",visibility);
  motion.addEventListener("change",schedule);
  resize();

  return {
    update({position, selected, legal, lastMove = [], side, theme, artwork, background}) {
      if (disposed) return;
      targetAngle=nearestAngle(targetAngle,side);
      if (firstView) { angle=targetAngle; firstView=false; }
      const nextTheme=theme.toLowerCase();
      if (themeKey!==nextTheme) {
        themeKey=nextTheme;
        const palette=/space|cosmic|star/.test(nextTheme) ? [0x4b4276,0xaca6df,0x9b8fdc,0x6198e0] :
          /ocean|water|sea/.test(nextTheme) ? [0x235469,0xb4e3e2,0x50baa6,0x758fdd] :
          /castle|medieval|royal/.test(nextTheme) ? [0x634361,0xe9d4bc,0xb37fa8,0x688cb8] :
          [0x36584e,0xdde5d8,0x74bb98,0x678bc3];
        dark.color.setHex(palette[0]); pale.color.setHex(palette[1]);
        accents.w.color.setHex(palette[2]); accents.b.color.setHex(palette[3]);
      }
      const nextPosition=position.map(p=>p.square+p.color+p.type).join(",");
      if (positionKey!==nextPosition) {
        positionKey=nextPosition; clearPieces();
        position.forEach(p=>piece(p.type,p.color,p.square)); applyPieceTextures();
      }
      marker.visible=Boolean(selected);
      if (selected) { const p=boardPosition(selected); marker.position.set(p.x,0.25,p.z); }
      hints.clear();
      legal.forEach(square => {
        const p=boardPosition(square), hint=new THREE.Mesh(hintGeometry,hintMaterial);
        hint.position.set(p.x,0.25,p.z); hint.rotation.x=-Math.PI/2; hints.add(hint);
      });
      lastMoveMarkers.clear();
      lastMove.forEach(square => {
        const p=boardPosition(square), highlight=new THREE.Mesh(hintGeometry,lastMoveMaterial);
        highlight.position.set(p.x,0.26,p.z); highlight.rotation.x=-Math.PI/2; lastMoveMarkers.add(highlight);
      });
      const key=(artwork||"")+"|"+(background||"");
      if (artworkKey!==key) {
        artworkKey=key;
        const generation=++artworkGeneration;
        Promise.allSettled([artwork ? new THREE.TextureLoader().loadAsync(artwork) : null,
          background ? new THREE.TextureLoader().loadAsync(background) : null]).then(results => {
          const failed = results.find(result=>result.status==="rejected");
          if (failed) {
            results.forEach(result=>{ if (result.status==="fulfilled") result.value?.dispose(); });
            throw failed.reason;
          }
          const [sheet,backdrop]=results.map(result=>result.value);
          if (disposed || generation!==artworkGeneration) { sheet?.dispose(); backdrop?.dispose(); return; }
          baseTexture?.dispose(); backdropTexture?.dispose();
          pieceTextures.forEach(texture=>texture.dispose()); pieceTextures=[];
          baseTexture=sheet; backdropTexture=backdrop;
          if (sheet) sheet.colorSpace=THREE.SRGBColorSpace;
          if (backdrop) backdrop.colorSpace=THREE.SRGBColorSpace;
          scene.background=backdrop;
          applyPieceTextures(); schedule();
        }).catch(error => { if (!disposed && generation===artworkGeneration) onError(error); });
      }
      schedule();
    },
    setVisible(value) { visible=value; if (!visible && frame) { cancelAnimationFrame(frame); frame=0; } else resize(); },
    dispose() {
      if (disposed) return;
      disposed=true; artworkGeneration++;
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect(); document.removeEventListener("visibilitychange",visibility); motion.removeEventListener("change",schedule);
      renderer.domElement.removeEventListener("pointerup",pointer); renderer.domElement.removeEventListener("webglcontextlost",contextLost);
      clearPieces(); geometries.forEach(value=>value.dispose()); materials.forEach(value=>value.dispose());
      labelTextures.forEach(value=>value.dispose());
      baseTexture?.dispose(); backdropTexture?.dispose(); sun.shadow.dispose(); renderer.dispose(); renderer.domElement.remove();
    }
  };
}
