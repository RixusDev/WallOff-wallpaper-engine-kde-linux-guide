# WallOff — Optimizador de Wallpaper Engine y Modo Juego para KDE Plasma 6

🇺🇸 **[English version (README.md)](README.md)** · 🇧🇷 **[Versión en Portugués (README.pt-BR.md)](README.pt-BR.md)**

> **Transparencia / Aviso de uso de IA:**  
> Esta guía, los scripts en Bash, la **aplicación de escritorio Tauri v2 (Rust + HTML/CSS/JS)** (`app/`) y esta traducción inicial al español neutro fueron creados con **asistencia de IA** durante pruebas reales en un PC con **CachyOS / Arch Linux + KDE Plasma 6 (Wayland) + AMD RX 7600 (8 GB)**. Todo el código es abierto, las Releases incluyen checksum SHA-256 obligatorio y las correcciones de traducción por hablantes nativos son muy bienvenidas.  
> Proyecto comunitario independiente, sin afiliación con Wallpaper Engine ni con los mantenedores de `wallpaper-engine-kde-plugin`. Distribuido bajo licencia MIT.

---

## Qué incluye este repositorio

1. **Plugin mantenido para KDE Plasma 6** ([CaptSilver/wallpaper-engine-kde-plugin](https://github.com/CaptSilver/wallpaper-engine-kde-plugin) `v1.5.4+`) con soporte nativo para Wallpaper Engine 2.9, Audio Responsive, partículas y Vulkan.
2. **Corrección de efectos acelerados en idiomas con coma decimal** (`LC_NUMERIC=C` en `plasma-plasmashell.service`, ideal para `es_*` y `pt_BR`).
3. **Modo Juego Automático y Manual (`Ctrl+Shift+'` personalizable)**: alterna cada monitor entre Wallpaper Engine e imagen estática vía `qdbus6` sin reiniciar Plasma, devolviendo **~450–700 MB de VRAM** antes de jugar.
4. **Prueba visual de ahorro de VRAM (~3s)**: mide la mediana de 3 lecturas antes y después del Modo Juego en tu propia GPU y restaura los fondos automáticamente.
5. **Optimización de GPU y VRAM** (`15/30/60 FPS`, `MSAA Desactivado`, `Pausa Global en Pantalla Completa`, `Modo Batería` para portátiles).

---

## WallOff — Aplicación de Escritorio (Recomendado)

**WallOff** (anteriormente *Wallpaper Engine KDE Helper*, `app/`) es una app nativa ligera para Linux en **Tauri v2**, organizada en **4 pestañas claras** (**Inicio**, **Gamer**, **Actualizaciones**, **Mantenimiento**) y traducida a **Español, Portugués e Inglés**:

- **Inicio**: estado en una frase, monitor de **GPU/VRAM y RAM (Sistema & Shell)** en vivo (AMD sysfs + NVIDIA `nvidia-smi` + `/proc` para `plasmashell`/`waywallen`), botón grande de **Modo Juego**, botón rápido de emergencia **Limpiar y Reiniciar**, detector automático de **`VK_ERROR_DEVICE_LOST` + Modo Seguro (1 clic)**, alerta automática de **uso alto de RAM en Plasma (`≥ 1,5 GB`)**, último ahorro medido (**VRAM + RAM**) y acceso directo al **Diagnóstico del Fondo**.
- **Gamer**: **Modo Juego Automático** (`we-kde-autogame.service`, con retraso configurable, excepciones y **procesos extra** para juegos nativos/emuladores), **Modo Juego Manual**, **Monitores en Modo Juego dinámico** (`Todos` vs `Mantener 2.º monitor` / `Solo apagar el principal`), **Modo Batería**, **Pausa Global**, **Tarjetas visuales de Preset (`⚡ Ultra Económico 15 FPS` y `🎮 Gamer Equilibrado 30 FPS`) + Slider `5–60 FPS` y MSAA** con **alertas de riesgo según hardware** (*Aplicar Recomendado* + tabla comparativa), **Prueba visual de ahorro de VRAM y RAM** con barras antes/después, *Copiar resultado* y **Limpiar Caché/Temp Gamer**.
- **Actualizaciones**: badge de novedades, vista previa de **Novedades**, barra de progreso, respaldo `.bak` automático, aviso con botón **Reiniciar Ahora** tras actualizar, aviso de compatibilidad de `kconfig`/KDE Frameworks, instalación en 1 clic y detección de actualizaciones de **Waywallen (Flatpak)**, detección de distros no-Arch (guía para Fedora/Ubuntu/openSUSE) y **Actualizar Todo (Orden Seguro)**.
- **Mantenimiento**: secciones desplegables y barra de pestañas fija, **Motor de Fondos en 3 modos** (**KDE Nativo**, **Modo Mixto** con Waywallen aislado vía `waywallen-switch stop/start` mostrando tu imagen estática de KDE, y **Solo Waywallen**, con avisos de bloqueo claros e instalación Flatpak en 1 clic), **🔍 Diagnóstico del Fondo Actual** (analizador Rust de `scene.pkg` + registros para detectar `effects/pulse` parpadeando, shaders `glslang` blancos, PipeWire, `VK_ERROR_DEVICE_LOST`, `LC_NUMERIC`, RAM alta de `plasmashell` `≥ 1,2 GB` y conflictos), Fix `LC_NUMERIC=C`, grabador de atajo global, **Minimizar a la bandeja al cerrar** (opcional, 0 MB RAM), interruptor para **desactivar la comprobación automática** (modo 100% sin conexión), **3 botones de limpieza segura** (Caché, Temporales, Ambos), registro del servicio automático, botón **Copiar Diagnóstico** y **Desinstalación segura completa** (elimina todo, incluyendo Waywallen Flatpak y Plugin KDE; tus fondos de Steam nunca se borran).

#### Capturas de pantalla (datos de ejemplo — v1.6.0)

| Pestaña Inicio | Pestaña Gamer y Prueba de VRAM |
| :---: | :---: |
| ![Pestaña Inicio](docs/screenshots/app-es-home.webp) | ![Pestaña Gamer y Prueba de VRAM](docs/screenshots/app-es.webp) |

### Instalación rápida (1 comando)
Instala el binario (con **verificación SHA-256 obligatoria** vía `SHA256SUMS.txt`), icono y acceso directo en el menú de KDE:
```bash
curl -fsSL https://raw.githubusercontent.com/RixusDev/WallOff-wallpaper-engine-kde-linux-guide/main/scripts/install-app.sh | bash
```
O descarga el **`.AppImage`** / binario `we-kde-helper` directamente en **[GitHub Releases](https://github.com/RixusDev/WallOff-wallpaper-engine-kde-linux-guide/releases)**. Historial completo en [CHANGELOG.md](CHANGELOG.md).

> **Dependencias del binario nativo:** En Arch / CachyOS, el binario nativo requiere `webkit2gtk-4.1` y (opcionalmente, para el icono en la bandeja) `libayatana-appindicator`:
> ```bash
> sudo pacman -S --needed webkit2gtk-4.1 libayatana-appindicator
> ```
> ¿Prefieres no instalar dependencias extra? Usa el **`.AppImage`** de Releases.

---

## Opciones de lanzamiento de Steam (Alternativa al Modo Automático)

Si prefieres activar el Modo Juego solo en juegos concretos de Steam, añade esto en **Propiedades del juego → Opciones de lanzamiento**:
```bash
~/.local/bin/wallpaper-game-mode.sh on && %command%; ~/.local/bin/wallpaper-game-mode.sh off
```

---

## Matriz de Compatibilidad

Solo se listan pruebas verificadas. ¿Probaste en otra distro o GPU (especialmente **NVIDIA** o **Intel**)? Pulsa **Copiar Diagnóstico** en la app y abre una issue para añadir tu equipo.

| Distro | Escritorio / Sesión | GPU | Estado | Notas |
|---|---|---|---|---|
| **CachyOS / Arch Linux** | KDE Plasma 6 (Wayland) | AMD Radeon RX 7600 (8 GB) | ✅ Verificado | Soporte completo (~457–471 MB VRAM liberados en 2 monitores 1080p) |
| **CachyOS / Arch Linux** | KDE Plasma 6 (Wayland) | NVIDIA GTX 1660 SUPER (6 GB) | ⚠️ Parcial (según escena) | WallOff funciona bien; algunas escenas Vulkan (ej. Workshop `2030461737`) pueden causar `VK_ERROR_DEVICE_LOST` en `plasmashell` incluso en `v1.5.4-1` — prueba otra escena o usa fondos de Vídeo y revisa `NVRM: Xid` en `journalctl -k` |
| Otras distros / Intel | KDE Plasma 6 | NVIDIA / Intel | 🧪 Se agradecen reportes | Incluye fallback `nvidia-smi`; la instalación automática del plugin usa `pacman` (base Arch) |

---

## Alternativas

**WallOff** está pensado para quienes quieren mantener el **plugin nativo de KDE Plasma 6 (`CaptSilver`)** dentro de las preferencias del escritorio. Si prefieres un gestor independiente fuera de `plasmashell` (o usas GNOME, Hyprland, Niri, COSMIC o Sway), echa un vistazo a **[Waywallen](https://github.com/waywallen/waywallen)** + **[open-wallpaper-engine](https://github.com/waywallen/open-wallpaper-engine)**.

---

## Créditos y Licencia

- Créditos completos del plugin de KDE y renderizador a **[CaptSilver](https://github.com/CaptSilver/wallpaper-engine-kde-plugin)** y contribuidores.
- Créditos completos del motor aislado opcional (**Modo Mixto** y **Modo Waywallen**) a **[Waywallen](https://github.com/waywallen/waywallen)** y **[open-wallpaper-engine](https://github.com/waywallen/open-wallpaper-engine)** y todos sus contribuidores.
- Este repositorio no incluye archivos propietarios de Wallpaper Engine ni fondos de Steam Workshop.
- Licencia **MIT** — consulta [LICENSE](LICENSE).
