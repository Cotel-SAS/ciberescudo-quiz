// Pantalla del participante (celular o computador).
(function () {
  'use strict';
  const cfg = window.CIBER_CONFIG || {};
  const $app = document.getElementById('app');
  const P = new URLSearchParams(location.search);
  const demo = window.CiberBackend.esDemo;
  let code = (P.get('s') || '').replace(/\D/g, '').slice(0, 6);
  let api, uid, alias = null, ses = null, off = null, reloj = null, auto = false;
  const inicioLocal = {};               // qid -> Date.now() al ver la pregunta abierta
  const FIGURAS = ['▲', '◆', '●', '■', '★', '⬟'];

  // ---------- utilidades ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) {
      if (k == null || k === false) continue;
      el.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
    return el;
  }
  const pantalla = (...kids) => { clearInterval(reloj); $app.replaceChildren(...kids.filter(k => k != null && k !== false)); };
  const fmt = n => Number(n || 0).toLocaleString('es-CO');
  const memoria = () => (demo ? window.sessionStorage : window.localStorage);
  function leerResp() { try { return JSON.parse(memoria().getItem('cbe-resp-' + code) || '{}'); } catch (e) { return {}; } }
  function guardarResp(qid, o) { try { const r = leerResp(); r[qid] = o; memoria().setItem('cbe-resp-' + code, JSON.stringify(r)); } catch (e) { /* sin almacenamiento */ } }
  const tarjeta = (...kids) => h('section', { class: 'tarjeta' }, ...kids);
  const cargando = t => tarjeta(h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('p', { class: 'centro' }, t));

  function error(t) {
    pantalla(tarjeta(h('h2', null, 'Algo salió mal'), h('p', null, t),
      h('button', { class: 'btn', onclick: () => location.reload() }, 'Reintentar')));
  }

  // ---------- inicio ----------
  async function inicio() {
    pantalla(cargando('Conectando…'));
    try {
      api = await window.CiberBackend.crear('jugador');
      uid = await api.iniciarJugador();
    } catch (e) {
      console.error(e);
      return error('No pudimos conectarnos. Revisa tu conexión a internet y vuelve a intentarlo.');
    }
    if (!code) {
      // QR fijo o enlace sin código: se entra a la sesión activa que haya creado el facilitador.
      let act = null;
      try { act = await api.leerSesionActual(); } catch (e) { act = null; }
      const reciente = act && act.code && (!act.creada || Date.now() - act.creada < 12 * 3600 * 1000);
      if (!reciente) return pedirCodigo();
      code = act.code; auto = true;
    }
    suscribir();
  }

  function pedirCodigo(msg) {
    if (off) { off(); off = null; }
    const inp = h('input', { id: 'codigo', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', enterkeyhint: 'go', autocomplete: 'off', maxlength: '6', placeholder: '123456', 'aria-label': 'Código de la sesión' });
    const enviar = ev => {
      ev.preventDefault();
      const v = inp.value.replace(/\D/g, '');
      if (v.length !== 6) { inp.focus(); return; }
      code = v;
      const q = new URLSearchParams(location.search); q.set('s', code);
      history.replaceState(null, '', '?' + q.toString());
      suscribir();
    };
    pantalla(tarjeta(
      h('h1', null, cfg.titulo || 'Quiz #CiberEscudo'),
      h('p', null, 'Escribe el código de 6 números que aparece en la pantalla del facilitador.'),
      msg ? h('p', { class: 'aviso' }, msg) : null,
      h('form', { onsubmit: enviar }, inp, h('button', { class: 'btn', type: 'submit' }, 'Continuar'))
    ));
    inp.focus();
  }

  function suscribir() {
    if (off) off();
    pantalla(cargando('Buscando la sesión…'));
    let primera = true;
    const espera = setTimeout(() => {
      if (primera) pedirCodigo(demo
        ? 'No encontramos la sesión. En modo demo, el presentador debe estar abierto en este mismo navegador.'
        : 'No encontramos esa sesión. Revisa el código.');
    }, 20000);
    off = api.escucharSesion(code, async d => {
      if (primera) {
        primera = false; clearTimeout(espera);
        if (!d) return pedirCodigo(auto ? 'En este momento no hay una sesión abierta. Escribe el código que ves en la pantalla del facilitador.' : 'No encontramos esa sesión. Revisa el código.');
        if (auto && d.fase === 'final') { auto = false; return pedirCodigo('La última sesión ya terminó. Escribe el código que ves en la pantalla del facilitador.'); }
        ses = d;
        const yo = await api.miJugador(code, uid).catch(() => null);
        if (yo && yo.alias) { alias = yo.alias; render(); } else pedirAlias();
        return;
      }
      if (!d) return pedirCodigo('La sesión terminó o fue borrada.');
      ses = d;
      if (alias) render();
    }, e => { console.error(e); error('Perdimos la conexión con la sesión. Recarga la página.'); });
  }

  // ---------- alias ----------
  function validarAlias(v) {
    v = v.replace(/\s+/g, ' ').trim();
    if (v.length < 2) return [null, 'Escribe al menos 2 caracteres.'];
    if (v.length > 24) return [null, 'Máximo 24 caracteres.'];
    if (v.includes('@')) return [null, 'No uses tu correo: solo nombre + área.'];
    if (/\d{6,}/.test(v.replace(/[\s.\-]/g, ''))) return [null, 'No escribas números de documento ni de teléfono.'];
    return [v, null];
  }

  function pedirAlias() {
    const inp = h('input', { id: 'alias', type: 'text', maxlength: '24', autocomplete: 'off', autocapitalize: 'words', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'Ej.: Ana-Compras', 'aria-describedby': 'ayuda-alias' });
    const msg = h('p', { class: 'aviso', role: 'alert', hidden: true });
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Entrar al juego');
    const enviar = async ev => {
      ev.preventDefault();
      const [v, err] = validarAlias(inp.value);
      if (err) { msg.textContent = err; msg.hidden = false; inp.focus(); return; }
      btn.disabled = true; btn.textContent = 'Entrando…';
      try {
        await api.unirse(code, uid, v);
        alias = v; render();
      } catch (e) {
        console.error(e);
        msg.textContent = demo ? 'No hay un presentador en modo demo abierto en este navegador.' : 'No pudimos registrarte. Intenta de nuevo.';
        msg.hidden = false; btn.disabled = false; btn.textContent = 'Entrar al juego';
      }
    };
    pantalla(tarjeta(
      h('h1', null, '¡Bienvenido al ', h('span', { class: 'acento' }, '#CiberEscudo'), '!'),
      h('form', { onsubmit: enviar },
        h('label', { for: 'alias' }, 'Tu nombre en el juego'), inp,
        h('p', { id: 'ayuda-alias', class: 'ayuda' }, 'Nombre + área (ej.: «Ana-Compras»). Sin correos ni números de documento.'),
        msg, btn)
    ));
    inp.focus();
  }

  // ---------- pantallas del juego ----------
  function cabecera() {
    const mio = (ses.pts || {})[uid];
    return h('div', { class: 'yo' }, h('span', { class: 'yo-alias' }, alias),
      h('span', { class: 'yo-pts' }, mio ? `Puesto #${mio[1]} · ${fmt(mio[0])} pts` : '0 pts'));
  }

  function render() {
    if (!ses || !alias) return;
    const f = ses.fase;
    if (f === 'lobby') return pantalla(cabecera(), tarjeta(
      h('div', { class: 'emoji', 'aria-hidden': 'true' }, '🛡️'),
      h('h2', null, `¡Estás dentro, ${alias}!`),
      h('p', null, 'Mira la pantalla del facilitador: el juego empieza en un momento.'),
      h('p', { class: 'ayuda' }, 'Acertar suma puntos, y acertar rápido suma más.'),
      h('p', { class: 'ayuda' }, 'El juego tiene 2 partes: ahora y a mitad de la capacitación. Tus puntos se suman en un solo ranking.')));
    if (f === 'pregunta') return pregunta();
    if (f === 'resultado') return resultado();
    if (f === 'final') return final();
    if (f === 'pausa') return pausa();
    pantalla(cabecera(), tarjeta(h('p', null, 'Espera la siguiente pregunta…')));
  }

  function pregunta() {
    const q = ses.q; if (!q) return;
    const ya = leerResp()[q.id];
    if (ya != null) return enviado(q, ya);
    if (!inicioLocal[q.id]) inicioLocal[q.id] = Date.now();
    const durMs = Math.max(3, (ses.dur || 15) - 1) * 1000;   // 1 s de margen por la latencia
    const restante = () => durMs - (Date.now() - inicioLocal[q.id]);
    if (restante() <= 0) return pantalla(cabecera(), tarjeta(h('h2', null, '⏱ Se acabó el tiempo'), h('p', null, 'Espera el resultado en la pantalla.')));

    const barra = h('div', { class: 'tiempo' }, h('div', { class: 'tiempo-fill' }));
    const seg = h('span', { class: 'seg' });
    const botones = q.opciones.map((t, k) => h('button', {
      class: `opcion c${k}`, type: 'button', onclick: () => votar(k)
    }, h('span', { class: 'fig', 'aria-hidden': 'true' }, FIGURAS[k]), h('span', null, t)));
    const estado = h('p', { class: 'aviso', role: 'status', hidden: true });

    async function votar(k) {
      if (restante() <= 0) return;
      botones.forEach((b, i) => { b.disabled = true; b.classList.toggle('elegida', i === k); });
      try {
        await api.responder(code, q.id, uid, k);
        guardarResp(q.id, k);
        enviado(q, k);
      } catch (e) {
        console.error(e);
        if (restante() > 0 && !/rechazada|permission/i.test(String(e && (e.code || e.message)))) {
          estado.textContent = 'No se pudo enviar. Toca otra vez.'; estado.hidden = false;
          botones.forEach(b => { b.disabled = false; b.classList.remove('elegida'); });
        } else {
          pantalla(cabecera(), tarjeta(h('h2', null, '⏱ Tu respuesta llegó tarde'), h('p', null, 'Espera la siguiente pregunta.')));
        }
      }
    }

    const fig = q.img ? h('figure', { class: 'mini' },
      h('img', { src: 'img/' + q.img, alt: 'Imagen de la pregunta (mírala en grande en la pantalla del facilitador)', onclick: ev => {
        const f = ev.currentTarget.parentElement; const on = f.classList.toggle('zoom');
        f.querySelector('figcaption').textContent = on ? 'Toca la imagen para cerrar' : 'Toca la imagen para ampliarla';
      } }),
      h('figcaption', null, 'Toca la imagen para ampliarla')) : null;

    pantalla(cabecera(),
      // El tiempo queda fijo arriba aunque la persona desplace la pantalla en celulares pequeños.
      h('div', { class: 'sticky-tiempo' },
        h('div', { class: 'pregunta-top' }, h('span', { class: 'chip' }, q.parte ? `Parte ${q.parte} · ${q.n} de ${q.total}` : `Pregunta ${q.n} de ${q.total}`), seg),
        barra),
      h('h2', { class: 'texto-preg' }, q.texto),
      h('div', { class: 'opciones' }, botones),
      estado, fig);

    const fill = barra.firstChild;
    const pintar = () => {
      const r = restante();
      seg.textContent = Math.max(0, Math.ceil(r / 1000)) + ' s';
      fill.style.width = Math.max(0, Math.min(100, r / durMs * 100)) + '%';
      if (r <= 0) {
        clearInterval(reloj);
        botones.forEach(b => b.disabled = true);
        estado.textContent = '⏱ Se acabó el tiempo'; estado.hidden = false;
      }
    };
    pintar();
    reloj = setInterval(pintar, 200);
  }

  function enviado(q, k) {
    pantalla(cabecera(), tarjeta(
      h('div', { class: 'emoji', 'aria-hidden': 'true' }, '✅'),
      h('h2', null, 'Respuesta enviada'),
      h('p', null, 'Elegiste: ', h('strong', null, q.opciones[k])),
      h('p', { class: 'ayuda' }, 'Espera el cierre para ver si acertaste.')));
  }

  function topLista(n) {
    const ocultos = new Set(ses.ocultos || []);
    return h('ol', { class: 'top' }, (ses.top || []).slice(0, n).map(x =>
      h('li', { class: x.u === uid ? 'soy' : null },
        h('span', { class: 'pos' }, x.r), h('span', { class: 'nom' }, ocultos.has(x.u) ? 'Participante' : x.a),
        h('span', { class: 'pun' }, fmt(x.p)))));
  }

  // Ranking en vivo con todos los jugadores; tu fila va resaltada y la lista se desplaza hasta ella.
  function rankingCaja() {
    const caja = h('div', { class: 'rank-caja' }, topLista(Infinity));
    requestAnimationFrame(() => { const yo = caja.querySelector('li.soy'); if (yo && yo.offsetTop > caja.clientHeight - 70) caja.scrollTop = Math.max(0, yo.offsetTop - caja.clientHeight / 2); });
    return caja;
  }

  function resultado() {
    const mio = (ses.pts || {})[uid] || [0, '-', 0, -1];
    const [total, puesto, delta, est] = mio;
    const q = ses.q || {};
    const bloqueEstado = est === 1
      ? h('div', { class: 'veredicto ok' }, h('div', { class: 'grande' }, '✔ ¡Correcto!'), h('div', { class: 'delta' }, `+${fmt(delta)} puntos`))
      : est === 0
        ? h('div', { class: 'veredicto mal' }, h('div', { class: 'grande' }, '✘ Incorrecto'), h('div', { class: 'delta' }, 'La correcta era: ' + (q.opciones ? q.opciones[ses.correcta] : '')))
        : h('div', { class: 'veredicto nada' }, h('div', { class: 'grande' }, '⏱ No alcanzaste a responder'), h('div', { class: 'delta' }, 'La correcta era: ' + (q.opciones ? q.opciones[ses.correcta] : '')));
    pantalla(cabecera(), bloqueEstado,
      tarjeta(h('p', { class: 'puesto' }, 'Vas en el puesto ', h('strong', null, `#${puesto}`), ` de ${fmt(ses.jugadores)}`),
        h('p', { class: 'total' }, `${fmt(total)} puntos`)),
      ses.nota ? h('section', { class: 'nota' }, h('strong', null, '¿Por qué? '), ses.nota) : null,
      h('p', { class: 'ayuda centro' }, 'Espera la siguiente pregunta…'),
      h('h3', null, `Ranking en vivo · ${fmt(ses.jugadores)} jugadores`), rankingCaja());
  }

  function pausa() {
    const mio = (ses.pts || {})[uid];
    pantalla(cabecera(), tarjeta(
      h('div', { class: 'emoji', 'aria-hidden': 'true' }, '⏸️'),
      h('h2', null, `¡Terminó la parte ${ses.parte || 1}!`),
      mio ? h('p', { class: 'puesto' }, 'Vas en el puesto ', h('strong', null, `#${mio[1]}`), ` de ${fmt(ses.jugadores)}`) : null,
      mio ? h('p', { class: 'total' }, `${fmt(mio[0])} puntos`) : null,
      h('p', { class: 'centro' }, `Tus puntos quedan guardados. La parte ${ses.sigParte || 2} empieza a mitad de la capacitación.`),
      h('p', { class: 'ayuda centro' }, 'Deja esta página abierta (puedes bloquear el celular). Si se cierra, escanea otra vez el QR con el mismo celular y el mismo navegador: entrarás con tu nombre y tus puntos.')),
      h('h3', null, `Ranking · ${fmt(ses.jugadores)} jugadores`), rankingCaja());
  }

  function final() {
    const mio = (ses.pts || {})[uid] || [0, '-', 0, -1];
    pantalla(cabecera(), tarjeta(
      h('div', { class: 'emoji', 'aria-hidden': 'true' }, '🏆'),
      h('h2', null, '¡Terminamos!'),
      h('p', { class: 'puesto' }, 'Quedaste en el puesto ', h('strong', null, `#${mio[1]}`), ` de ${fmt(ses.jugadores)}`),
      h('p', { class: 'total' }, `${fmt(mio[0])} puntos`)),
      h('h3', null, 'Podio'), topLista(3),
      h('section', { class: 'nota' }, cfg.mensajeFinal || ''));
  }

  inicio();
})();
