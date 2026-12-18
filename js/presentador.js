// Pantalla del facilitador (se proyecta en Meet o en la sala).
(function () {
  'use strict';
  const cfg = window.CIBER_CONFIG || {};
  const P = new URLSearchParams(location.search);
  const demo = window.CiberBackend.esDemo;
  const $app = document.getElementById('app');
  const $info = document.getElementById('info');
  const FIGURAS = ['▲', '◆', '●', '■', '★', '⬟'];
  const KEY_BANCO = 'cbe-banco', KEY_SES = 'cbe-sesion';
  const GRACIA_MS = 1500;               // espera tras el cierre para recibir las últimas respuestas
  const FILA = 54;                      // alto de cada fila del ranking (px)

  let api, banco = null, code = null, ses = null;
  let offSes = null, offJug = null, offResp = null, reloj = null;
  const jugadores = new Map();          // uid -> alias
  const puntos = new Map();             // uid -> {total, aciertos, respondidas, t}
  let respuestas = new Map();           // uid -> {o, en}
  let idx = -1, vista = 'inicio', cerrando = false, abreLocal = 0;
  let ocultos = new Set();
  let posPrevia = new Map();            // uid -> puesto antes de la última pregunta (animación)
  const bots = [];

  // ---------- utilidades ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) {
      if (k == null || k === false) continue;
      el.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
    return el;
  }
  const limpio = kids => kids.filter(k => k != null && k !== false);
  const pantalla = (...kids) => { if (typeof recorrido !== 'undefined' && recorrido) { clearInterval(recorrido); recorrido = null; } $app.replaceChildren(...limpio(kids)); };
  const fmt = n => Number(n || 0).toLocaleString('es-CO');
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* sin almacenamiento */ } }
  const nombre = uid => ocultos.has(uid) ? 'Participante' : (jugadores.get(uid) || '—');
  const urlJugador = () => {
    // En la web (GitHub Pages) basta la carpeta; en el computador (file://) hace falta index.html.
    const u = new URL(/^https?:$/.test(location.protocol) ? './' : 'index.html', location.href); u.search = '';
    u.searchParams.set('s', code); if (demo) u.searchParams.set('demo', '1');
    return u.toString();
  };
  // En la web basta la dirección corta: sin código, el participante entra a la sesión activa.
  const urlCorta = () => demo ? urlJugador().replace(/^https?:\/\//, '') : urlJugador().replace(/^https?:\/\//, '').replace(/\/?\?s=\d+$/, '');
  // Partes del juego: un solo ranking; entre partes los celulares esperan con sus puntos guardados.
  const parteDe = i => (banco.preguntas[i] && banco.preguntas[i].parte) || 1;
  const hayPartes = () => banco.preguntas.some(q => (q.parte || 1) !== 1);
  const deLaParte = i => banco.preguntas.filter(q => (q.parte || 1) === parteDe(i));
  const numTxt = i => hayPartes()
    ? `Parte ${parteDe(i)} · Pregunta ${deLaParte(i).indexOf(banco.preguntas[i]) + 1} de ${deLaParte(i).length}`
    : numTxt(i);
  function avanzar() {
    const sig = banco.preguntas[idx + 1];
    if (!sig) return final();
    if ((sig.parte || 1) !== parteDe(idx)) return pausa();
    previa(idx + 1);
  }
  function avisar(t) {
    const el = h('div', { class: 'toast', role: 'status' }, t);
    document.body.append(el); setTimeout(() => el.remove(), 4000);
  }

  function barraInfo() {
    $info.replaceChildren(...limpio([
      demo ? h('span', { class: 'demo' }, 'MODO DEMO') : null,
      code ? h('span', null, 'Código ', h('strong', null, code)) : null,
      code ? h('span', null, h('strong', null, fmt(jugadores.size)), jugadores.size === 1 ? ' jugador' : ' jugadores') : null]));
  }

  // ---------- 1. banco de preguntas ----------
  function validarBanco(b) {
    if (!b || !Array.isArray(b.preguntas) || !b.preguntas.length) throw new Error('El archivo no tiene preguntas.');
    const ids = new Set();
    b.preguntas.forEach((q, i) => {
      if (!q.id || ids.has(q.id) || !/^[A-Za-z0-9-]{1,20}$/.test(q.id)) throw new Error(`Pregunta ${i + 1}: id inválido o repetido.`);
      ids.add(q.id);
      if (!q.texto || !Array.isArray(q.opciones) || q.opciones.length < 2 || q.opciones.length > 6) throw new Error(`Pregunta ${i + 1}: necesita texto y de 2 a 6 opciones.`);
      if (!Number.isInteger(q.correcta) || q.correcta < 0 || q.correcta >= q.opciones.length) throw new Error(`Pregunta ${i + 1}: respuesta correcta inválida.`);
      if (!Number.isInteger(q.segundos) || q.segundos < 5 || q.segundos > 120) throw new Error(`Pregunta ${i + 1}: tiempo entre 5 y 120 segundos.`);
    });
    return b;
  }

  function pantallaBanco(msg) {
    vista = 'banco';
    const inp = h('input', { type: 'file', accept: '.json,application/json', id: 'archivo' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        banco = validarBanco(JSON.parse(await f.text()));
        lsSet(KEY_BANCO, JSON.stringify(banco));
        if (api && api.modo === 'firebase') {
          try { await api.guardarBanco(banco); bancoOrigen = 'Firebase'; avisar('Preguntas guardadas en Firebase: en otros computadores se cargarán solas.'); }
          catch (e) { console.error(e); bancoOrigen = 'este navegador'; avisar('Se usarán en este navegador, pero no se pudieron guardar en Firebase.'); }
        }
        arrancar();
      } catch (e) { pantallaBanco('No se pudo leer el archivo: ' + e.message); }
    });
    pantalla(h('section', { class: 'panel centro' },
      h('h1', null, 'Carga las preguntas'),
      h('p', null, 'Selecciona el archivo ', h('code', null, 'preguntas_CLAVE.json'), ' del kit de capacitación.'),
      h('p', { class: 'sutil' }, demo
        ? 'Modo demo: las preguntas se quedan en este navegador.'
        : 'Se guardará en Firebase, visible solo para los facilitadores: desde ese momento cualquier computador las carga solo al ingresar. Nunca se publican en la página.'),
      msg ? h('p', { class: 'aviso' }, msg) : null,
      h('label', { class: 'btn grande', for: 'archivo' }, 'Elegir archivo…'), inp));
  }

  // ---------- 2. ingreso del facilitador ----------
  let offIngreso = null;
  async function pantallaIngreso(msg) {
    vista = 'ingreso';
    // Continúa solo en cuanto Google confirme el ingreso (aunque la ventana emergente no avise).
    if (!offIngreso) offIngreso = api.alIngresar(() => { if (offIngreso) { offIngreso(); offIngreso = null; } if (vista === 'ingreso') arrancar(); });
    pantalla(h('section', { class: 'panel centro' },
      h('h1', null, 'Ingreso del facilitador'),
      h('p', null, 'Ingresa con tu cuenta corporativa de Google. Solo las cuentas autorizadas en las reglas de Firestore pueden manejar el juego.'),
      msg ? h('p', { class: 'aviso' }, msg) : null,
      h('button', {
        class: 'btn grande', onclick: async () => {
          try { const yo = await api.ingresarFacilitador(); if (yo && vista === 'ingreso') arrancar(); }
          catch (e) { console.error(e); pantallaIngreso('No se pudo ingresar: ' + (e.code || e.message)); }
        }
      }, 'Ingresar con Google')));
  }

  // ---------- 3. sesión ----------
  function nuevoCodigo() {
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000;
    return String(n);
  }

  async function pantallaSesion() {
    vista = 'sesion';
    let previo = lsGet(KEY_SES);
    if (!previo && !demo) {
      // Otro computador o navegador: se ofrece continuar la sesión activa guardada en Firebase.
      try { const act = await api.leerSesionActual(); if (act && act.code && (!act.creada || Date.now() - act.creada < 12 * 3600 * 1000)) previo = act.code; } catch (e) { /* sin sesión activa */ }
    }
    let previa = null;
    if (previo) { try { previa = await api.leerSesion(previo); } catch (e) { previa = null; } }
    const crear = async () => {
      code = nuevoCodigo();
      try {
        await api.crearSesion(code, {
          fase: 'lobby', creada: api.ahora(), total: banco.preguntas.length,
          q: null, dur: 0, abre: null, correcta: null, conteo: [], top: [], pts: {}, jugadores: 0, ocultos: [], nota: ''
        });
      } catch (e) {
        console.error(e);
        return avisar('No se pudo crear la sesión. ¿Tu cuenta está autorizada en las reglas de Firestore?');
      }
      lsSet(KEY_SES, code);
      try { await api.marcarSesionActual(code); } catch (e) { console.warn('No se pudo marcar la sesión activa', e); }
      conectar(); lobby();
    };
    const continuar = () => { code = previo; lsSet(KEY_SES, code); restaurar(previa); };
    pantalla(h('section', { class: 'panel centro' },
      h('h1', null, cfg.titulo || 'Quiz #CiberEscudo'),
      h('p', null, `${banco.preguntas.length} preguntas cargadas`, bancoOrigen ? ` desde ${bancoOrigen}.` : '.'),
      h('div', { class: 'fila-botones' },
        h('button', { class: 'btn grande', onclick: crear }, 'Crear sesión nueva'),
        previa && previa.fase !== 'final' ? h('button', { class: 'btn sec grande', onclick: continuar }, previa.fase === 'pausa' ? `Continuar sesión ${previo} · parte ${previa.sigParte || 2}` : `Continuar sesión ${previo}`) : null),
      h('p', { class: 'sutil' }, h('a', { href: '#', onclick: ev => { ev.preventDefault(); lsDel(KEY_BANCO); banco = null; pantallaBanco(); } }, 'Cargar otro archivo de preguntas'))));
  }

  function restaurar(d) {
    ses = d;
    ocultos = new Set(d.ocultos || []);
    Object.entries(d.pts || {}).forEach(([uid, v]) => puntos.set(uid, { total: v[0], aciertos: v[4] || 0, respondidas: v[5] || 0, t: v[6] || 0 }));
    idx = d.q ? banco.preguntas.findIndex(q => q.id === d.q.id) : -1;
    if (d.fase === 'pausa' && d.sigQ) { const k = banco.preguntas.findIndex(q => q.id === d.sigQ); if (k > 0) idx = k - 1; }
    conectar();
    if (d.fase === 'lobby' || idx < 0) return lobby();
    if (d.fase === 'final') return final();
    if (d.fase === 'pausa') return pausaPantalla();
    if (d.fase === 'pregunta') {
      // La pregunta quedó abierta cuando se recargó la página: se recogen sus respuestas y se cierra.
      vista = 'pregunta'; cerrando = false; respuestas = new Map(); abreLocal = Date.now();
      pantalla(h('section', { class: 'panel centro' }, h('h1', null, 'Recuperando la pregunta…')));
      offResp = api.escucharRespuestas(code, d.q.id, lista => lista.forEach(r => respuestas.set(r.uid, r)));
      return setTimeout(() => cerrar(true), 2500);
    }
    posPrevia = new Map(); resultadoPantalla();
  }

  function conectar() {
    barraInfo();
    offSes && offSes(); offJug && offJug();
    offSes = api.escucharSesion(code, d => { ses = d; });
    offJug = api.escucharJugadores(code, lista => {
      lista.forEach(j => jugadores.set(j.uid, j.alias));
      barraInfo();
      if (vista === 'lobby') pintarLobby();
      if (vista === 'pregunta') pintarConteo();
      if (vista === 'pausa' || vista === 'resultado') refrescarRanking();
    });
  }

  // ---------- 4. sala de espera ----------
  let lobbyRefs = null;
  function lobby() {
    vista = 'lobby';
    const qr = h('div', { class: 'qr', 'aria-label': 'Código QR para unirse' });
    const chips = h('div', { class: 'chips' });
    const cuenta = h('div', { class: 'cuenta' });
    lobbyRefs = { chips, cuenta };
    pantalla(h('section', { class: 'lobby' },
      h('div', { class: 'lobby-izq' },
        h('h1', null, '¡Únete al ', h('span', { class: 'acento' }, '#CiberEscudo'), '!'),
        h('ol', { class: 'pasos' },
          h('li', null, 'Escanea el código QR o entra a ', h('strong', { class: 'url' }, urlCorta())),
          h('li', null, 'Escribe tu nombre + área (ej.: «Ana-Compras»)'),
          h('li', null, 'Acierta rápido para sumar más puntos'),
          hayPartes() ? h('li', null, 'Son 2 partes, con un solo ranking: escaneas una sola vez') : null),
        h('div', { class: 'codigo-grande' }, h('span', null, 'Código'), h('strong', null, code)),
        cuenta),
      h('div', { class: 'lobby-der' }, qr)),
      chips,
      h('footer', { class: 'acciones' },
        demo ? h('button', { class: 'btn sec', onclick: () => agregarBots(300) }, '+ 300 participantes simulados') : null,
        h('button', { class: 'btn', onclick: () => previa(0) }, 'Comenzar ▶')));
    dibujarQR(qr, urlJugador());
    pintarLobby();
  }

  function pintarLobby() {
    if (!lobbyRefs) return;
    lobbyRefs.cuenta.replaceChildren(h('strong', null, fmt(jugadores.size)), jugadores.size === 1 ? ' jugador conectado' : ' jugadores conectados');
    const ultimos = [...jugadores.keys()].slice(-60).reverse();
    lobbyRefs.chips.replaceChildren(...ultimos.map(uid => h('button', {
      class: 'chip' + (ocultos.has(uid) ? ' oculto' : ''), title: 'Clic para ocultar o mostrar este alias',
      onclick: () => alternarOculto(uid)
    }, nombre(uid))));
  }

  async function alternarOculto(uid) {
    ocultos.has(uid) ? ocultos.delete(uid) : ocultos.add(uid);
    if (vista === 'lobby') pintarLobby();
    try { await api.actualizarSesion(code, { ocultos: [...ocultos] }); } catch (e) { console.error(e); }
  }

  let qrLib = null;
  function dibujarQR(el, texto, lado = 260) {
    const pintar = () => { try { el.replaceChildren(); new window.QRCode(el, { text: texto, width: lado, height: lado, correctLevel: window.QRCode.CorrectLevel.M }); } catch (e) { el.textContent = ''; } };
    if (window.QRCode) return pintar();
    if (!qrLib) qrLib = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
      s.onload = res; s.onerror = rej; document.head.append(s);
    });
    qrLib.then(pintar).catch(() => { el.append(h('p', { class: 'sutil' }, 'Sin QR: comparte el enlace corto.')); });
  }

  // ---------- 5. pregunta: vista previa (solo en esta pantalla) ----------
  function previa(i) {
    idx = i; vista = 'previa';
    const q = banco.preguntas[i];
    pantalla(h('section', { class: 'preg' + (q.img ? ' con-img' : '') },
      h('div', { class: 'preg-cab' }, h('span', { class: 'chip-num' }, numTxt(i)), h('span', { class: 'bloque' }, q.bloque || '')),
      h('div', { class: 'preg-cuerpo' },
        h('h1', { class: 'preg-texto' }, q.texto),
        q.img ? h('img', { class: 'preg-img', src: 'img/' + q.img, alt: '' }) : null),
      h('footer', { class: 'acciones' },
        h('span', { class: 'sutil' }, q.img ? 'Deja que lean la imagen y señala 2 o 3 detalles antes de abrir.' : 'Lee la pregunta en voz alta.'),
        h('div', { class: 'fila-botones', style: 'margin:0' },
          h('button', { class: 'btn sec', title: 'Pasa a la siguiente pregunta sin votar esta', onclick: avanzar }, 'Saltar'),
          h('button', { class: 'btn', onclick: abrir }, `Abrir votación · ${q.segundos} s ▶`)))));
  }

  // ---------- 6. pregunta abierta ----------
  let refsPreg = null;
  async function abrir() {
    if (vista !== 'previa') return;
    const q = banco.preguntas[idx];
    vista = 'pregunta'; cerrando = false; respuestas = new Map();
    const enP = deLaParte(idx);
    const publica = { id: q.id, n: enP.indexOf(q) + 1, total: enP.length, parte: hayPartes() ? parteDe(idx) : null, bloque: q.bloque || '', texto: q.texto, img: q.img || null, opciones: q.opciones };
    try {
      await api.actualizarSesion(code, { fase: 'pregunta', q: publica, dur: q.segundos, abre: api.ahora(), correcta: null, conteo: [], nota: '' });
    } catch (e) { console.error(e); vista = 'previa'; return avisar('No se pudo abrir la votación. Revisa la conexión.'); }
    abreLocal = Date.now();
    offResp && offResp();
    offResp = api.escucharRespuestas(code, q.id, lista => {
      lista.forEach(r => { if (jugadores.has(r.uid) || bots.includes(r.uid)) respuestas.set(r.uid, r); });
      pintarConteo();
      if (vista === 'pregunta' && jugadores.size > 0 && respuestas.size >= jugadores.size) setTimeout(() => cerrar(), 800);
    });
    if (demo) programarBots(q);

    const anillo = h('div', { class: 'reloj' }, h('span', { class: 'reloj-num' }, q.segundos));
    const conteo = h('div', { class: 'conteo' });
    refsPreg = { anillo, conteo };
    pantalla(h('section', { class: 'preg' + (q.img ? ' con-img' : '') },
      h('div', { class: 'preg-cab' }, h('span', { class: 'chip-num' }, numTxt(idx)), h('span', { class: 'bloque' }, q.bloque || '')),
      h('div', { class: 'preg-cuerpo' },
        h('div', { class: 'preg-izq' },
          h('h1', { class: 'preg-texto' }, q.texto),
          h('div', { class: 'opciones-host n' + q.opciones.length }, q.opciones.map((t, k) =>
            h('div', { class: `opcion c${k}` }, h('span', { class: 'fig' }, FIGURAS[k]), h('span', null, t))))),
        h('div', { class: 'preg-der' }, anillo, q.img ? h('img', { class: 'preg-img peq', src: 'img/' + q.img, alt: '' }) : null)),
      h('footer', { class: 'acciones' }, conteo, h('button', { class: 'btn sec', onclick: () => cerrar() }, 'Cerrar ya'))));
    pintarConteo();
    clearInterval(reloj);
    reloj = setInterval(() => {
      const r = q.segundos * 1000 - (Date.now() - abreLocal);
      const n = anillo.firstChild;
      n.textContent = Math.max(0, Math.ceil(r / 1000));
      anillo.style.setProperty('--p', Math.max(0, r / (q.segundos * 1000)));
      anillo.classList.toggle('urgente', r < 5000);
      if (r <= 0) { clearInterval(reloj); n.textContent = '0'; setTimeout(() => cerrar(), GRACIA_MS); }
    }, 100);
  }

  function pintarConteo() {
    if (!refsPreg) return;
    const n = respuestas.size, t = Math.max(jugadores.size, 1);
    refsPreg.conteo.replaceChildren(
      h('div', { class: 'conteo-barra' }, h('div', { style: `width:${Math.min(100, n / t * 100)}%` })),
      h('span', null, h('strong', null, fmt(n)), ` de ${fmt(jugadores.size)} respondieron`));
  }

  // ---------- 7. cierre y puntaje ----------
  function puntaje(q, r, abreMs) {
    if (r.o !== q.correcta) return 0;
    const t = Math.max(0, Math.min(1, ((r.en || abreMs) - abreMs) / (q.segundos * 1000)));
    return Math.round(1000 * (1 - t / 2));          // 1000 al instante, 500 al final del tiempo
  }

  function ranking() {
    const arr = [...jugadores.keys()].map(uid => ({ uid, ...(puntos.get(uid) || { total: 0, aciertos: 0, respondidas: 0, t: 0 }) }));
    arr.sort((a, b) => b.total - a.total || b.aciertos - a.aciertos || a.t - b.t || nombre(a.uid).localeCompare(nombre(b.uid)));
    let prev = null;
    arr.forEach((x, i) => { x.puesto = (prev && prev.total === x.total && prev.aciertos === x.aciertos) ? prev.puesto : i + 1; prev = x; });
    return arr;
  }

  async function cerrar(silencioso) {
    if (cerrando || (vista !== 'pregunta' && !silencioso)) return;
    cerrando = true; clearInterval(reloj); vista = 'cerrando';
    offResp && offResp(); offResp = null;
    const q = banco.preguntas[idx];
    const abreMs = (ses && api.ms(ses.abre)) || abreLocal;
    posPrevia = new Map(ranking().map(x => [x.uid, x.puesto]));
    const conteo = q.opciones.map(() => 0);
    const deltas = new Map();
    respuestas.forEach((r, uid) => {
      if (r.o >= 0 && r.o < conteo.length) conteo[r.o]++;
      const p = puntaje(q, r, abreMs);
      const cur = puntos.get(uid) || { total: 0, aciertos: 0, respondidas: 0, t: 0 };
      cur.total += p; cur.respondidas++;
      if (p > 0) { cur.aciertos++; cur.t += (r.en || abreMs) - abreMs; }
      puntos.set(uid, cur); deltas.set(uid, p);
    });
    const rk = ranking();
    const pts = {};
    rk.forEach(x => {
      const r = respuestas.get(x.uid);
      const est = r ? (r.o === q.correcta ? 1 : 0) : -1;
      pts[x.uid] = [x.total, x.puesto, deltas.get(x.uid) || 0, est, x.aciertos, x.respondidas, x.t];
    });
    const top = rk.map(x => ({ u: x.uid, a: nombre(x.uid), p: x.total, r: x.puesto }));
    try {
      await api.actualizarSesion(code, { fase: 'resultado', correcta: q.correcta, conteo, top, pts, jugadores: jugadores.size, respondieron: respuestas.size, nota: q.nota || '' });
    } catch (e) { console.error(e); avisar('No se pudo publicar el resultado. Revisa la conexión y pulsa «Reintentar».'); }
    resultadoPantalla(conteo);
  }

  // ---------- 8. resultado + ranking en vivo ----------
  function resultadoPantalla(conteoIn) {
    vista = 'resultado';
    const q = banco.preguntas[idx];
    const conteo = conteoIn || (ses && ses.conteo) || q.opciones.map(() => 0);
    const max = Math.max(1, ...conteo);
    const total = conteo.reduce((a, b) => a + b, 0);
    const siguiente = banco.preguntas[idx + 1];
    const cambiaBloque = siguiente && siguiente.bloque !== q.bloque;
    const finParte = siguiente && (siguiente.parte || 1) !== (q.parte || 1);
    const lista = h('div', { class: 'ranking' });
    pantalla(h('section', { class: 'resultado' },
      h('div', { class: 'res-izq' },
        h('div', { class: 'preg-cab' }, h('span', { class: 'chip-num' }, numTxt(idx)), h('span', { class: 'bloque' }, q.bloque || '')),
        h('h2', { class: 'res-texto' }, q.texto),
        h('div', { class: 'barras' }, q.opciones.map((t, k) => h('div', { class: 'barra-op ' + (k === q.correcta ? 'correcta' : 'otra') },
          h('div', { class: 'barra-et' }, h('span', { class: 'fig' }, FIGURAS[k]), h('span', null, t), k === q.correcta ? h('span', { class: 'check' }, '✔') : null),
          h('div', { class: 'barra-fondo' }, h('div', { class: `barra-fill c${k}`, style: `width:${conteo[k] / max * 100}%` })),
          h('span', { class: 'barra-n' }, `${fmt(conteo[k])}${total ? ' · ' + Math.round(conteo[k] / total * 100) + ' %' : ''}`)))),
        q.nota ? h('p', { class: 'nota' }, q.nota) : null),
      h('div', { class: 'res-der' }, h('h2', null, 'Ranking', jugadores.size > 10 ? h('small', null, ` · ${fmt(jugadores.size)} jugadores`) : null), h('div', { class: 'ranking-caja' }, lista))),
      h('footer', { class: 'acciones' },
        finParte ? h('span', { class: 'sutil' }, `Fin de la parte ${q.parte || 1}: los celulares guardan los puntos y esperan la parte ${siguiente.parte}.`)
          : cambiaBloque ? h('span', { class: 'sutil' }, `Siguiente: ${siguiente.bloque}.`) : h('span'),
        h('div', { class: 'fila-botones', style: 'margin:0' }, btnRecorrer(),
          !siguiente ? h('button', { class: 'btn', onclick: final }, 'Ver podio final 🏆')
            : finParte ? h('button', { class: 'btn', onclick: pausa }, `Terminar parte ${q.parte || 1} ⏸`)
              : h('button', { class: 'btn', onclick: () => previa(idx + 1) }, 'Siguiente pregunta ▶'))));
    animarRanking(lista);
  }

  // Recorre el ranking completo despacio (para que todos se vean en la pantalla compartida); otro clic lo detiene.
  let recorrido = null;
  function recorrerRanking() {
    if (recorrido) { clearInterval(recorrido); recorrido = null; return; }
    const caja = document.querySelector('.ranking-caja'); if (!caja) return;
    const total = caja.scrollHeight - caja.clientHeight; if (total <= 0) return avisar('Todos caben en pantalla.');
    const ini = caja.scrollTop, dur = Math.min(60000, Math.max(8000, total * 8)), t0 = Date.now();
    recorrido = setInterval(() => {                 // con temporizador (no depende de que la pestaña esté al frente)
      const k = Math.min(1, (Date.now() - t0) / dur); caja.scrollTop = ini + (total - ini) * k;
      if (k >= 1) { clearInterval(recorrido); recorrido = null; }
    }, 30);
  }
  const btnRecorrer = () => jugadores.size > 10 ? h('button', { class: 'btn sec', title: 'Desplaza el ranking completo; otro clic lo detiene', onclick: recorrerRanking }, 'Recorrer ranking ↓') : null;

  // Redibuja el ranking cuando llegan jugadores después de pintarlo (sesión recuperada o alguien que entra en la pausa).
  let rankingEl = null, rankingTimer = null;
  function refrescarRanking() {
    clearTimeout(rankingTimer);
    rankingTimer = setTimeout(() => {
      if (!rankingEl || !rankingEl.isConnected) return;
      if (vista === 'pausa' || (vista === 'resultado' && rankingEl.dataset.vacio === '1')) {
        posPrevia = new Map(ranking().map(x => [x.uid, x.puesto]));
        animarRanking(rankingEl);
      }
    }, 400);
  }

  function animarRanking(cont) {
    const rk = ranking();                         // TODOS los jugadores; la caja se desplaza
    const ANIM = 14;                              // solo las primeras filas se animan; el resto aparece ya en su lugar
    rankingEl = cont; cont.dataset.vacio = rk.length ? '0' : '1';
    const pts = (ses && ses.pts) || {};
    cont.style.height = (rk.length * FILA) + 'px';
    const filas = rk.map((x, i) => {
      if (i >= ANIM) {
        return [h('div', { class: 'fila', style: `transform:translateY(${i * FILA}px);transition:none` },
          h('span', { class: 'pos' }, x.puesto),
          h('button', { class: 'nom', title: 'Clic para ocultar este alias', onclick: () => { alternarOculto(x.uid).then(() => animarRanking(cont)); } }, nombre(x.uid)),
          h('span', { class: 'delta vacio' }), h('span', { class: 'sube' }), h('span', { class: 'pun' }, fmt(x.total))), -1];
      }
      const antes = posPrevia.has(x.uid) ? Math.min(posPrevia.get(x.uid) - 1, 11) : 11;
      const delta = (pts[x.uid] && pts[x.uid][2]) || 0;
      const subio = posPrevia.has(x.uid) && posPrevia.get(x.uid) > x.puesto;
      const el = h('div', { class: 'fila' + (i < 3 ? ' podio p' + (i + 1) : ''), style: `transform:translateY(${antes * FILA}px);opacity:${antes > 10 ? 0 : 1}` },
        h('span', { class: 'pos' }, x.puesto),
        h('button', { class: 'nom', title: 'Clic para ocultar este alias', onclick: () => { alternarOculto(x.uid).then(() => animarRanking(cont)); } }, nombre(x.uid)),
        delta ? h('span', { class: 'delta' }, `+${fmt(delta)}`) : h('span', { class: 'delta vacio' }),
        subio ? h('span', { class: 'sube', title: 'Subió' }, '▲') : h('span', { class: 'sube' }),
        h('span', { class: 'pun' }, fmt(x.total)));
      return [el, i];
    });
    cont.replaceChildren(...filas.map(f => f[0]));
    if (!rk.length) cont.append(h('p', { class: 'sutil' }, 'Aún no hay jugadores.'));
    void cont.offsetHeight;                       // fija la posición inicial antes de animar
    setTimeout(() => {
      filas.forEach(([el, i]) => { if (i >= 0) { el.style.transform = `translateY(${i * FILA}px)`; el.style.opacity = 1; } });
    }, 60);
  }

  // ---------- 8b. pausa entre partes ----------
  async function pausa() {
    vista = 'pausa';
    const sig = banco.preguntas[idx + 1];
    const rk = ranking();
    const top = rk.map(x => ({ u: x.uid, a: nombre(x.uid), p: x.total, r: x.puesto }));
    const pts = {};
    rk.forEach(x => { pts[x.uid] = [x.total, x.puesto, 0, -1, x.aciertos, x.respondidas, x.t]; });
    try {
      await api.actualizarSesion(code, { fase: 'pausa', parte: parteDe(idx), sigQ: sig ? sig.id : null, sigParte: sig ? (sig.parte || 1) : null, top, pts, jugadores: jugadores.size, nota: '' });
    } catch (e) { console.error(e); avisar('No se pudo avisar la pausa a los celulares. Revisa la conexión.'); }
    pausaPantalla();
  }

  function pausaPantalla() {
    vista = 'pausa';
    const parte = parteDe(idx), sig = banco.preguntas[idx + 1];
    const qr = h('div', { class: 'qr peq', 'aria-label': 'Código QR para unirse' });
    const lista = h('div', { class: 'ranking' });
    posPrevia = new Map(ranking().map(x => [x.uid, x.puesto]));
    pantalla(h('section', { class: 'resultado' },
      h('div', { class: 'res-izq pausa' },
        h('div', { class: 'preg-cab' }, h('span', { class: 'chip-num' }, `Fin de la parte ${parte}`)),
        h('h1', null, '¡Tus puntos quedan ', h('span', { class: 'acento' }, 'guardados'), '!'),
        h('p', { class: 'nota' }, sig ? `La parte ${sig.parte || parte + 1} empieza más adelante, a mitad de la capacitación, y el ranking sigue sumando. Deja abierta la página del quiz en el celular.` : ''),
        h('div', { class: 'pausa-qr' }, qr,
          h('p', null, '¿Llegaste tarde? Escanea y únete ahora en ', h('strong', { class: 'url' }, urlCorta())))),
      h('div', { class: 'res-der' }, h('h2', null, 'Ranking', jugadores.size > 10 ? h('small', null, ` · ${fmt(jugadores.size)} jugadores`) : null), h('div', { class: 'ranking-caja' }, lista))),
      h('footer', { class: 'acciones' },
        h('span', { class: 'sutil' }, 'Vuelve a PowerPoint. Deja esta pestaña abierta; si se cierra, al volver usa «Continuar sesión».'),
        h('div', { class: 'fila-botones', style: 'margin:0' }, btnRecorrer(), sig ? h('button', { class: 'btn', onclick: () => previa(idx + 1) }, `Comenzar parte ${sig.parte || parte + 1} ▶`) : null)));
    dibujarQR(qr, urlJugador(), 170);
    animarRanking(lista);
  }

  // ---------- 9. final ----------
  async function final() {
    vista = 'final';
    const rk = ranking();
    const top = rk.slice(0, 3).map(x => ({ u: x.uid, a: nombre(x.uid), p: x.total, r: x.puesto }));
    try { await api.actualizarSesion(code, { fase: 'final', top }); } catch (e) { console.error(e); }
    const podio = [1, 0, 2].map(i => rk[i] ? h('div', { class: `escalon e${i + 1}` },
      h('div', { class: 'medalla' }, ['🥇', '🥈', '🥉'][i]),
      h('div', { class: 'p-nom' }, nombre(rk[i].uid)),
      h('div', { class: 'p-pun' }, fmt(rk[i].total) + ' pts'),
      h('div', { class: 'bloque-podio' }, rk[i].puesto)) : h('div'));
    pantalla(h('section', { class: 'final' },
      h('h1', null, '¡Felicitaciones, ', h('span', { class: 'acento' }, '#CiberEscudo'), '!'),
      h('div', { class: 'podio-grid' }, podio)),
      h('footer', { class: 'acciones' },
        h('button', { class: 'btn sec', onclick: descargarCSV }, 'Descargar resultados (CSV)'),
        h('button', { class: 'btn sec', onclick: borrar }, 'Borrar datos de la sesión'),
        h('button', { class: 'btn', onclick: () => { lsDel(KEY_SES); location.reload(); } }, 'Nueva sesión')));
  }

  function descargarCSV() {
    const filas = [['Puesto', 'Alias', 'Puntos', 'Aciertos', 'Respondidas']]
      .concat(ranking().map(x => [x.puesto, nombre(x.uid), x.total, x.aciertos, x.respondidas]));
    const csv = '﻿' + filas.map(f => f.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `quiz_ciberescudo_${code}.csv` });
    document.body.append(a); a.click(); a.remove();
  }

  async function borrar() {
    if (!confirm('Se borrarán de Firebase los alias y las respuestas de esta sesión. Descarga antes el CSV si lo necesitas. ¿Continuar?')) return;
    try { await api.borrarSesion(code); try { await api.limpiarSesionActual(code); } catch (e) { /* no crítico */ } lsDel(KEY_SES); avisar('Datos de la sesión borrados.'); }
    catch (e) { console.error(e); avisar('No se pudieron borrar los datos.'); }
  }

  // ---------- modo demo: participantes simulados ----------
  const NOMBRES = ['Ana', 'Luis', 'Sofía', 'Carlos', 'Valentina', 'Andrés', 'Camila', 'Jorge', 'Daniela', 'Felipe', 'Laura', 'Diego', 'Paula', 'Juan', 'Mariana', 'Óscar', 'Natalia', 'Sebastián', 'Lina', 'Mateo'];
  const AREAS = ['TI', 'Compras', 'Comercial', 'RRHH', 'Finanzas', 'Wave', 'Campo', 'Jurídica', 'Calidad', 'Proyectos'];
  function agregarBots(n) {
    if (!demo) return;
    for (let i = 0; i < n; i++) {
      setTimeout(() => {
        const uid = 'bot' + bots.length;
        bots.push(uid);
        api.simularJugador(code, uid, `${NOMBRES[(Math.random() * NOMBRES.length) | 0]}-${AREAS[(Math.random() * AREAS.length) | 0]}`);
      }, i * 8);
    }
  }
  function programarBots(q) {
    bots.forEach(uid => {
      if (Math.random() < 0.06) return;                                 // algunos no responden
      const dt = 800 + Math.pow(Math.random(), 1.6) * (q.segundos * 1000 - 1500);
      const ok = Math.random() < 0.72;
      const malas = q.opciones.map((_, k) => k).filter(k => k !== q.correcta);
      const o = ok ? q.correcta : malas[(Math.random() * malas.length) | 0];
      setTimeout(() => { if (vista === 'pregunta') api.simularRespuesta(code, q.id, uid, o); }, dt);
    });
  }

  // ---------- teclado ----------
  document.addEventListener('keydown', ev => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName)) return;
    if (![' ', 'ArrowRight', 'Enter', 'PageDown'].includes(ev.key)) return;
    ev.preventDefault();
    if (vista === 'lobby') previa(0);
    else if (vista === 'previa') abrir();
    else if (vista === 'resultado') avanzar();
    else if (vista === 'pausa' && banco.preguntas[idx + 1]) previa(idx + 1);
  });

  // ---------- arranque ----------
  let bancoOrigen = '';
  async function arrancar() {
    if (!api) {
      try { api = await window.CiberBackend.crear('host'); }
      catch (e) { console.error(e); return pantalla(h('section', { class: 'panel centro' }, h('h1', null, 'Sin conexión'), h('p', null, 'No se pudo cargar Firebase. Revisa la conexión y recarga.'))); }
    }
    const yo = await api.iniciarFacilitador();
    if (!yo) return pantallaIngreso();
    if (!banco) {
      // 1) Firebase: así cualquier computador del facilitador tiene las preguntas sin cargar nada.
      pantalla(h('section', { class: 'panel centro' }, h('h1', null, 'Cargando preguntas…')));
      try {
        const b = await api.leerBanco();
        if (b) { banco = validarBanco(b); bancoOrigen = 'Firebase'; lsSet(KEY_BANCO, JSON.stringify(banco)); }
      } catch (e) { console.warn('No se pudo leer el banco de Firebase', e); }
    }
    if (!banco) {
      // 2) Copia guardada en este navegador (por si no hay conexión con Firebase).
      try { const b = lsGet(KEY_BANCO); if (b) { banco = validarBanco(JSON.parse(b)); bancoOrigen = 'este navegador'; } } catch (e) { banco = null; }
    }
    if (!banco) return pantallaBanco();     // 3) Último recurso: el archivo del kit.
    barraInfo();
    pantallaSesion();
  }
  arrancar();
})();
