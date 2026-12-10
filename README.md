# Quiz #CiberEscudo · Grupo Cotel

Juego de preguntas en vivo para las capacitaciones de seguridad de la información del Grupo Cotel.

- `index.html`: página de los participantes (celular o computador). Entran con el código o el QR que muestra el facilitador y un alias «nombre + área».
- `presentador.html`: pantalla del facilitador. Abre cada pregunta, la cierra automáticamente al terminar el tiempo y muestra el ranking en vivo.

## Cómo funciona

- Las páginas son estáticas (GitHub Pages). La sincronización en tiempo real usa Firebase (Cloud Firestore y Authentication).
- Las respuestas correctas **no están en este repositorio**: viven en Firestore y las reglas solo dejan leerlas a los facilitadores autorizados, que las reciben al ingresar con Google.
- Las respuestas se registran con la hora del servidor y las reglas de Firestore solo aceptan una por pregunta mientras la votación está abierta.
- Los participantes no crean cuenta ni dan datos personales: solo un alias.

## Modo demo

Si `js/config.js` no tiene configuración de Firebase, la app funciona sin internet en un solo navegador y permite simular 300 participantes para ensayar.
