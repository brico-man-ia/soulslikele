# SoulsLikeLe (`soulslikele`)

Reto diario 3D en navegador inspirado en **Dark Souls** y **Wordle**: cada día te enfrentas al mismo jefe con **5 intentos** para derrotarlo y compartir tu resultado.

## Características

- **Motor 3D ligero** en Three.js + TypeScript + Vite (~229 KB gzipped, 100% estático).
- **12 jefes jugables** en rotación diaria determinista (Demonio del Refugio, Demonio de Tauro, Gárgolas de la Campana, Sif, Quelaag, Gólem de Hierro, Ornstein y Smough, Priscilla, Nito, Los Cuatro Reyes, Gwyn y Caballero Artorias).
- **Combate estilo Souls**: barra de estamina, rodar con *i-frames*, bloqueo con escudo, 5 Frascos de Estus, *lock-on*, *hitstop* y pilares destructibles.
- **Audio procedural** generado en tiempo real con Web Audio API (sin archivos externos).
- **Resumen diario compartible** tipo Wordle y cuenta atrás al siguiente jefe.

## Controles

| Acción | Tecla |
| :--- | :--- |
| Movimiento | `W A S D` |
| Esprintar | `Shift` |
| Ataque ligero | `J` (o `Click Izq`) |
| Ataque pesado | `U` |
| Rodar (*i-frames*) | `K` (o `Espacio`) |
| Beber Estus | `I` |
| Bloquear con escudo | `L` (o `Click Der`) |
| Fijar objetivo (*Lock-on*) | `O` (o `Tab`) |
| Pausa | `Esc` |

## Desarrollo y build

```bash
npm install
npm run dev
npm run build
```
