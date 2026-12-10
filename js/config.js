// Configuración del Quiz #CiberEscudo.
//
// 1) Crea un proyecto en https://console.firebase.google.com (plan gratuito Spark).
// 2) Agrega una app web y copia aquí los valores de "firebaseConfig".
//    Estos valores NO son secretos: lo que protege los datos son las reglas de Firestore.
// 3) Mientras apiKey esté vacío, la app funciona en MODO DEMO: sin internet,
//    solo entre pestañas de este mismo navegador y con participantes simulados.
window.CIBER_CONFIG = {
  firebase: {
    apiKey: "AIzaSyAKXU3vGOXrZ6wSBY44u3OJNDSvk04D62Y",
    authDomain: "ciberescudo-quiz-cotel.firebaseapp.com",
    projectId: "ciberescudo-quiz-cotel",
    appId: "1:1036612166599:web:92c0a23610fe49e70aafe2"
  },
  titulo: "Quiz #CiberEscudo",
  // Texto que ve el participante al final, para enlazar con la evaluación oficial.
  mensajeFinal: "Ahora responde el quiz oficial en Google Forms que compartirá el facilitador."
};
