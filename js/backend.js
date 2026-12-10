// Capa de datos del Quiz #CiberEscudo.
// - Modo Firebase (Firestore + Auth): cuando config.js tiene apiKey. Es el modo para la sesión real.
// - Modo demo: sin internet. La pestaña del presentador hace de "servidor" y los participantes
//   (otras pestañas del mismo navegador) se comunican por BroadcastChannel.
(function () {
  'use strict';
  const cfg = window.CIBER_CONFIG || {};
  const params = new URLSearchParams(location.search);
  const usarFirebase = params.get('demo') !== '1' && !!(cfg.firebase && cfg.firebase.apiKey);

  const azar = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
  function sGet(kind, k) { try { return window[kind].getItem(k); } catch (e) { return null; } }
  function sSet(kind, k, v) { try { window[kind].setItem(k, v); } catch (e) { /* almacenamiento no disponible */ } }

  // ------------------------------------------------------------------ Firebase
  async function crearFirebase() {
    const V = '10.12.2';
    const base = `https://www.gstatic.com/firebasejs/${V}/`;
    const [appM, authM, fs] = await Promise.all([
      import(base + 'firebase-app.js'),
      import(base + 'firebase-auth.js'),
      import(base + 'firebase-firestore.js'),
    ]);
    const app = appM.initializeApp(cfg.firebase);
    const auth = authM.getAuth(app);
    const db = fs.getFirestore(app);
    const sesRef = code => fs.doc(db, 'sesiones', code);
    const usuarioActual = () => new Promise(res => {
      const off = authM.onAuthStateChanged(auth, u => { off(); res(u); });
    });
    const datos = snap => snap.data({ serverTimestamps: 'estimate' });

    return {
      modo: 'firebase',
      ahora: () => fs.serverTimestamp(),
      ms: v => (v && typeof v.toMillis === 'function') ? v.toMillis() : (typeof v === 'number' ? v : null),

      async iniciarJugador() {
        let u = await usuarioActual();
        if (!u) u = (await authM.signInAnonymously(auth)).user;
        return u.uid;
      },
      async iniciarFacilitador() {
        const u = await usuarioActual();
        return (u && !u.isAnonymous) ? { uid: u.uid, email: u.email } : null;
      },
      async ingresarFacilitador() {
        const prov = new authM.GoogleAuthProvider();
        try {
          const r = await authM.signInWithPopup(auth, prov);
          return { uid: r.user.uid, email: r.user.email };
        } catch (e) {
          // Si el navegador bloquea la ventana emergente, se ingresa en la misma pestaña.
          if (/popup-blocked|operation-not-supported/.test(e.code || '')) { await authM.signInWithRedirect(auth, prov); return null; }
          throw e;
        }
      },
      alIngresar(cb) {
        return authM.onAuthStateChanged(auth, u => { if (u && !u.isAnonymous) cb({ uid: u.uid, email: u.email }); });
      },
      async salirFacilitador() { await authM.signOut(auth); },

      async leerSesion(code) {
        const s = await fs.getDoc(sesRef(code));
        return s.exists() ? datos(s) : null;
      },
      async crearSesion(code, data) { await fs.setDoc(sesRef(code), data); },
      async actualizarSesion(code, patch) { await fs.updateDoc(sesRef(code), patch); },
      escucharSesion(code, cb, onErr) {
        return fs.onSnapshot(sesRef(code), s => cb(s.exists() ? datos(s) : null), e => onErr && onErr(e));
      },

      async miJugador(code, uid) {
        const s = await fs.getDoc(fs.doc(db, 'sesiones', code, 'jugadores', uid));
        return s.exists() ? s.data() : null;
      },
      async unirse(code, uid, alias) {
        await fs.setDoc(fs.doc(db, 'sesiones', code, 'jugadores', uid), { alias, en: fs.serverTimestamp() });
      },
      escucharJugadores(code, cb) {
        return fs.onSnapshot(fs.collection(db, 'sesiones', code, 'jugadores'),
          qs => cb(qs.docs.map(d => ({ uid: d.id, alias: d.data().alias }))));
      },

      async responder(code, qid, uid, o) {
        await fs.setDoc(fs.doc(db, 'sesiones', code, 'respuestas', `${qid}_${uid}`),
          { uid, q: qid, o, en: fs.serverTimestamp() });
      },
      escucharRespuestas(code, qid, cb) {
        const q = fs.query(fs.collection(db, 'sesiones', code, 'respuestas'), fs.where('q', '==', qid));
        return fs.onSnapshot(q, qs => cb(qs.docs.map(d => {
          const x = d.data({ serverTimestamps: 'estimate' });
          return { uid: x.uid, o: x.o, en: x.en ? x.en.toMillis() : null };
        })));
      },

      // Sesión activa: permite un QR fijo (por ejemplo, en la presentación) que lleva directo a la sesión del día.
      async marcarSesionActual(code) { await fs.setDoc(fs.doc(db, 'publico', 'sesionActual'), { code, creada: fs.serverTimestamp() }); },
      async limpiarSesionActual(code) {
        const s = await fs.getDoc(fs.doc(db, 'publico', 'sesionActual'));
        if (s.exists() && s.data().code === code) await fs.deleteDoc(fs.doc(db, 'publico', 'sesionActual'));
      },
      async leerSesionActual() {
        const s = await fs.getDoc(fs.doc(db, 'publico', 'sesionActual'));
        if (!s.exists()) return null;
        const x = s.data({ serverTimestamps: 'estimate' });
        return { code: x.code, creada: x.creada ? x.creada.toMillis() : null };
      },

      // Banco de preguntas (con respuestas) guardado en Firestore; las reglas solo dejan leerlo al facilitador.
      async leerBanco() {
        const s = await fs.getDoc(fs.doc(db, 'privado', 'banco'));
        return s.exists() ? s.data() : null;
      },
      async guardarBanco(b) {
        await fs.setDoc(fs.doc(db, 'privado', 'banco'), { ...b, actualizado: new Date().toISOString().slice(0, 16).replace('T', ' ') });
      },

      async borrarSesion(code) {
        for (const sub of ['respuestas', 'jugadores']) {
          const qs = await fs.getDocs(fs.collection(db, 'sesiones', code, sub));
          let b = fs.writeBatch(db), n = 0;
          for (const d of qs.docs) {
            b.delete(d.ref);
            if (++n === 450) { await b.commit(); b = fs.writeBatch(db); n = 0; }
          }
          if (n) await b.commit();
        }
        await fs.deleteDoc(sesRef(code));
      },
    };
  }

  // ------------------------------------------------------------------ Demo
  function crearDemo(rol) {
    const ch = ('BroadcastChannel' in window) ? new BroadcastChannel('ciberescudo-demo') : null;
    const emitir = m => { try { if (ch) ch.postMessage(m); } catch (e) { /* sin canal */ } };
    const S = {};                       // solo en el presentador: code -> {data, jug, resp}
    const esc = { ses: [], jug: [], resp: [] };
    const pend = new Map();
    const quitar = (arr, x) => { const i = arr.indexOf(x); if (i >= 0) arr.splice(i, 1); };
    const copia = o => JSON.parse(JSON.stringify(o));

    function difundir(code) {
      const st = S[code]; if (!st) return;
      esc.ses.filter(l => l.code === code).forEach(l => l.cb(copia(st.data)));
      emitir({ t: 'ses', code, data: copia(st.data) });
    }
    let tJug = null;
    function notificarJug(code) {
      if (tJug) return;
      tJug = setTimeout(() => {
        tJug = null; const st = S[code]; if (!st) return;
        const lista = [...st.jug].map(([uid, alias]) => ({ uid, alias }));
        esc.jug.filter(l => l.code === code).forEach(l => l.cb(lista));
      }, 120);
    }
    const tResp = {};
    function notificarResp(code, qid) {
      if (tResp[qid]) return;
      tResp[qid] = setTimeout(() => {
        tResp[qid] = null; const st = S[code]; if (!st) return;
        const lista = [...(st.resp.get(qid) || new Map()).values()];
        esc.resp.filter(l => l.code === code && l.qid === qid).forEach(l => l.cb(lista));
      }, 120);
    }
    function registrar(code, qid, uid, o, en) {
      const st = S[code]; if (!st) return false;
      const d = st.data;
      if (d.fase !== 'pregunta' || !d.q || d.q.id !== qid) return false;
      if (en > d.abre + (d.dur + 2) * 1000) return false;
      if (!Number.isInteger(o) || o < 0 || o >= d.q.opciones.length) return false;
      const m = st.resp.get(qid) || new Map();
      if (m.has(uid)) return false;
      m.set(uid, { uid, o, en }); st.resp.set(qid, m);
      notificarResp(code, qid);
      return true;
    }

    if (ch) {
      ch.onmessage = ev => {
        const m = ev.data || {};
        if (rol === 'host') {
          const st = S[m.code]; if (!st) return;
          if (m.t === 'hola') emitir({ t: 'ses', code: m.code, data: copia(st.data) });
          else if (m.t === 'miJugador') emitir({ t: 'ack', id: m.id, ok: true, data: st.jug.has(m.uid) ? { alias: st.jug.get(m.uid) } : null });
          else if (m.t === 'unirse') { st.jug.set(m.uid, m.alias); notificarJug(m.code); emitir({ t: 'ack', id: m.id, ok: true }); }
          else if (m.t === 'resp') emitir({ t: 'ack', id: m.id, ok: registrar(m.code, m.qid, m.uid, m.o, Date.now()) });
        } else {
          if (m.t === 'ses') esc.ses.filter(l => l.code === m.code).forEach(l => l.cb(m.data));
          else if (m.t === 'ack' && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
        }
      };
    }
    function pedir(m, ms = 3000) {
      return new Promise((res, rej) => {
        const id = azar(6);
        const t = setTimeout(() => { pend.delete(id); rej(new Error('sin-presentador')); }, ms);
        pend.set(id, r => { clearTimeout(t); r.ok ? res(r.data) : rej(new Error('rechazada')); });
        emitir({ ...m, id });
      });
    }

    return {
      modo: 'demo',
      ahora: () => Date.now(),
      ms: v => (typeof v === 'number' ? v : null),

      async iniciarJugador() {
        let u = sGet('sessionStorage', 'cbe-uid');
        if (!u) { u = 'j' + azar(6); sSet('sessionStorage', 'cbe-uid', u); }
        return u;
      },
      async iniciarFacilitador() { return { uid: 'demo', email: 'modo demo' }; },
      async ingresarFacilitador() { return { uid: 'demo', email: 'modo demo' }; },
      alIngresar() { return () => { }; },
      async salirFacilitador() { },

      async leerSesion(code) { return S[code] ? copia(S[code].data) : null; },
      async crearSesion(code, data) { S[code] = { data: copia(data), jug: new Map(), resp: new Map() }; difundir(code); },
      async actualizarSesion(code, patch) { if (S[code]) { Object.assign(S[code].data, copia(patch)); difundir(code); } },
      escucharSesion(code, cb) {
        const l = { code, cb }; esc.ses.push(l);
        if (rol === 'host') { if (S[code]) cb(copia(S[code].data)); }
        else emitir({ t: 'hola', code });
        return () => quitar(esc.ses, l);
      },

      async miJugador(code, uid) {
        if (rol === 'host') return null;
        try { return await pedir({ t: 'miJugador', code, uid }); } catch (e) { return null; }
      },
      async unirse(code, uid, alias) { await pedir({ t: 'unirse', code, uid, alias }); },
      escucharJugadores(code, cb) {
        const l = { code, cb }; esc.jug.push(l); notificarJug(code);
        return () => quitar(esc.jug, l);
      },

      async responder(code, qid, uid, o) { await pedir({ t: 'resp', code, qid, uid, o }); },
      escucharRespuestas(code, qid, cb) {
        const l = { code, qid, cb }; esc.resp.push(l); notificarResp(code, qid);
        return () => quitar(esc.resp, l);
      },
      async borrarSesion(code) { delete S[code]; },
      async leerBanco() { return null; },
      async guardarBanco() { },
      async marcarSesionActual() { },
      async limpiarSesionActual() { },
      async leerSesionActual() { return null; },

      // Solo modo demo: participantes simulados manejados por el presentador.
      simularJugador(code, uid, alias) { if (S[code]) { S[code].jug.set(uid, alias); notificarJug(code); } },
      simularRespuesta(code, qid, uid, o) { return registrar(code, qid, uid, o, Date.now()); },
    };
  }

  window.CiberBackend = {
    esDemo: !usarFirebase,
    async crear(rol) { return usarFirebase ? crearFirebase() : crearDemo(rol); },
  };
})();
