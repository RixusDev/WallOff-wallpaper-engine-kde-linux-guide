#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-toggle}"
WE_PLUGIN="com.github.captsilver.wallpaperEngineKde"
IMG_PLUGIN="org.kde.image"
STATE_DIR="${XDG_STATE_HOME:-${HOME}/.local/state}/we-kde-helper"
CFG_DIR="${XDG_CONFIG_HOME:-${HOME}/.config}/we-kde-helper"
STATE_FILE="${STATE_DIR}/game-mode-state.txt"
VRAM_FILE="${STATE_DIR}/last-vram-saved.txt"
RAM_FILE="${STATE_DIR}/last-ram-saved.txt"
SCOPE_FILE="${CFG_DIR}/gamemode-scope.txt"
BACKEND_FILE="${CFG_DIR}/backend-mode.txt"

read_shell_ram_mb() {
    local total_kb=0 pid comm kb
    for pid in /proc/[0-9]*; do
        [ -r "${pid}/comm" ] || continue
        comm=$(cat "${pid}/comm" 2>/dev/null || true)
        if [ "$comm" = "plasmashell" ] || [ "$comm" = "waywallen" ]; then
            kb=$(awk '/^VmRSS:/ {print $2; exit}' "${pid}/status" 2>/dev/null || true)
            if [[ "$kb" =~ ^[0-9]+$ ]]; then
                total_kb=$((total_kb + kb))
            fi
        fi
    done
    if [ "$total_kb" -gt 0 ]; then
        echo $((total_kb / 1024))
        return 0
    fi
    return 1
}

BACKEND="kde"
if [ -r "$BACKEND_FILE" ]; then
    RAW_BACKEND=$(tr -d '[:space:]' < "$BACKEND_FILE" 2>/dev/null || true)
    if [ "$RAW_BACKEND" = "hybrid" ] || [ "$RAW_BACKEND" = "waywallen" ]; then
        BACKEND="$RAW_BACKEND"
    fi
fi

run_waywallen_switch() {
    if command -v waywallen-switch >/dev/null 2>&1; then
        waywallen-switch "$@"
    elif command -v flatpak >/dev/null 2>&1; then
        flatpak run --command=waywallen-switch org.waywallen.waywallen "$@"
    else
        return 127
    fi
}

if [ "$BACKEND" = "hybrid" ]; then
    WW_ACTIVE=0
    if [ -f "$STATE_FILE" ] && grep -qx "waywallen=stopped" "$STATE_FILE" 2>/dev/null; then
        WW_ACTIVE=1
    fi

    case "$MODE" in
        on)
            [ "$WW_ACTIVE" -eq 1 ] && exit 0
            WW_ACTION="enable"
            ;;
        off)
            [ "$WW_ACTIVE" -eq 0 ] && exit 0
            WW_ACTION="disable"
            ;;
        toggle)
            if [ "$WW_ACTIVE" -eq 0 ]; then
                WW_ACTION="enable"
            else
                WW_ACTION="disable"
            fi
            ;;
        *)
            echo "Uso: $0 [toggle|on|off]" >&2
            exit 1
            ;;
    esac

    if [ "$WW_ACTION" = "enable" ]; then
        VRAM_BEFORE=""
        RAM_BEFORE=$(read_shell_ram_mb || true)
        for f in /sys/class/drm/card*/device/mem_info_vram_used; do
            if [ -r "$f" ]; then
                val=$(cat "$f" 2>/dev/null || true)
                [[ "$val" =~ ^[0-9]+$ ]] && VRAM_BEFORE=$((val / 1024 / 1024)) && break
            fi
        done
        if ! run_waywallen_switch stop >/dev/null 2>&1; then
            echo "Erro: Waywallen não está rodando ou não respondeu ao waywallen-switch stop." >&2
            exit 1
        fi
        mkdir -p "$STATE_DIR"
        printf 'waywallen=stopped\n' > "$STATE_FILE"
        if [[ "$VRAM_BEFORE" =~ ^[0-9]+$ ]] || [[ "$RAM_BEFORE" =~ ^[0-9]+$ ]]; then
            (
                sleep 1.5
                if [[ "$VRAM_BEFORE" =~ ^[0-9]+$ ]]; then
                    for f in /sys/class/drm/card*/device/mem_info_vram_used; do
                        if [ -r "$f" ]; then
                            val=$(cat "$f" 2>/dev/null || true)
                            if [[ "$val" =~ ^[0-9]+$ ]]; then
                                VRAM_AFTER=$((val / 1024 / 1024))
                                if [ "$VRAM_BEFORE" -gt "$VRAM_AFTER" ] && [ $((VRAM_BEFORE - VRAM_AFTER)) -ge 10 ]; then
                                    printf '%s|%s\n' "$((VRAM_BEFORE - VRAM_AFTER))" "$(date '+%Y-%m-%d %H:%M')" > "$VRAM_FILE"
                                fi
                                break
                            fi
                        fi
                    done
                fi
                if [[ "$RAM_BEFORE" =~ ^[0-9]+$ ]]; then
                    RAM_AFTER=$(read_shell_ram_mb || true)
                    if [[ "$RAM_AFTER" =~ ^[0-9]+$ ]] && [ "$RAM_BEFORE" -gt "$RAM_AFTER" ] && [ $((RAM_BEFORE - RAM_AFTER)) -ge 5 ]; then
                        printf '%s|%s\n' "$((RAM_BEFORE - RAM_AFTER))" "$(date '+%Y-%m-%d %H:%M')" > "$RAM_FILE"
                    fi
                fi
            ) >/dev/null 2>&1 &
        fi
        if command -v notify-send >/dev/null 2>&1; then
            notify-send -a "Modo Jogo" -i "input-gaming" -t 2500 "Modo Jogo: ATIVADO (Waywallen)" "Waywallen parado — exibindo imagem estática do KDE." || true
        fi
    else
        if ! run_waywallen_switch start >/dev/null 2>&1; then
            echo "Erro: Waywallen não respondeu ao waywallen-switch start." >&2
            exit 1
        fi
        rm -f "$STATE_FILE"
        if command -v notify-send >/dev/null 2>&1; then
            notify-send -a "Modo Jogo" -i "preferences-desktop-wallpaper" -t 2500 "Modo Jogo: DESATIVADO (Waywallen)" "Waywallen retomado." || true
        fi
    fi
    exit 0
fi

SCOPE="all"
if [ -r "$SCOPE_FILE" ]; then
    RAW_SCOPE=$(tr -d '[:space:]' < "$SCOPE_FILE" 2>/dev/null || true)
    if [ "$RAW_SCOPE" = "primary" ]; then
        SCOPE="primary"
    fi
fi

if ! command -v qdbus6 >/dev/null 2>&1; then
    echo "Erro: qdbus6 não encontrado." >&2
    exit 1
fi

read_vram_mb() {
    local f val
    for f in /sys/class/drm/card*/device/mem_info_vram_used; do
        if [ -r "$f" ]; then
            val=$(cat "$f" 2>/dev/null || true)
            if [[ "$val" =~ ^[0-9]+$ ]]; then
                echo $((val / 1024 / 1024))
                return 0
            fi
        fi
    done
    if command -v nvidia-smi >/dev/null 2>&1; then
        val=$(nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits 2>/dev/null | head -n 1 | tr -d '[:space:]' || true)
        if [[ "$val" =~ ^[0-9]+$ ]]; then
            echo "$val"
            return 0
        fi
    fi
    return 1
}

# Lê os plugins atuais de cada desktop (id=plugin) com fallback para todas as atividades do Plasma
DESKTOP_PLUGINS=$(qdbus6 org.kde.plasmashell /PlasmaShell org.kde.PlasmaShell.evaluateScript "
function getAllDesktops() {
    var l = desktops();
    if (l && l.length > 0) return l;
    var out = [];
    if (typeof desktopsForActivity === 'function') {
        var d0 = desktopsForActivity('');
        if (d0 && d0.length > 0) return d0;
        if (typeof activities === 'function') {
            var acts = activities();
            for (var a = 0; a < acts.length; a++) {
                var dl = desktopsForActivity(acts[a]);
                if (dl) { for (var j = 0; j < dl.length; j++) out.push(dl[j]); }
            }
        }
    }
    return out;
}
var list = getAllDesktops();
if (!list || list.length === 0) {
    print('EMPTY');
} else {
    for (var i = 0; i < list.length; i++) {
        print(list[i].id + '=' + list[i].wallpaperPlugin);
    }
}
" 2>/dev/null | sed '/^[[:space:]]*$/d' || true)

if [ -z "$DESKTOP_PLUGINS" ] || [ "$DESKTOP_PLUGINS" = "EMPTY" ]; then
    echo "Erro: plasmashell não respondeu via qdbus6. Nenhuma alteração foi feita." >&2
    if command -v notify-send >/dev/null 2>&1; then
        notify-send -a "Modo Jogo" -i "dialog-error" -t 3000 "Modo Jogo: Erro" "plasmashell não respondeu via qdbus6." || true
    fi
    exit 1
fi

HAS_WE=0
if printf '%s\n' "$DESKTOP_PLUGINS" | grep -q "=${WE_PLUGIN}\$"; then
    HAS_WE=1
fi

IS_ACTIVE=0
if [ "$SCOPE" = "primary" ] && [ -f "$STATE_FILE" ]; then
    IS_ACTIVE=1
elif [ "$HAS_WE" -eq 0 ]; then
    IS_ACTIVE=1
fi

case "$MODE" in
    on)
        if [ "$IS_ACTIVE" -eq 1 ]; then
            exit 0
        fi
        ACTION="enable"
        ;;
    off)
        if [ "$IS_ACTIVE" -eq 0 ]; then
            exit 0
        fi
        ACTION="disable"
        ;;
    toggle)
        if [ "$IS_ACTIVE" -eq 0 ]; then
            ACTION="enable"
        else
            ACTION="disable"
        fi
        ;;
    *)
        echo "Uso: $0 [toggle|on|off]" >&2
        exit 1
        ;;
esac

if [ "$ACTION" = "enable" ]; then
    VRAM_BEFORE=$(read_vram_mb || true)
    RAM_BEFORE=$(read_shell_ram_mb || true)
    mkdir -p "$STATE_DIR"
    printf '%s\n' "$DESKTOP_PLUGINS" > "$STATE_FILE"

    if ! qdbus6 org.kde.plasmashell /PlasmaShell org.kde.PlasmaShell.evaluateScript "
function getAllDesktops() {
    var l = desktops();
    if (l && l.length > 0) return l;
    var out = [];
    if (typeof desktopsForActivity === 'function') {
        var d0 = desktopsForActivity('');
        if (d0 && d0.length > 0) return d0;
        if (typeof activities === 'function') {
            var acts = activities();
            for (var a = 0; a < acts.length; a++) {
                var dl = desktopsForActivity(acts[a]);
                if (dl) { for (var j = 0; j < dl.length; j++) out.push(dl[j]); }
            }
        }
    }
    return out;
}
var list = getAllDesktops();
var scope = '${SCOPE}';
for (var i = 0; i < list.length; i++) {
    if (list[i].wallpaperPlugin === '${WE_PLUGIN}') {
        list[i].wallpaperPlugin = '${IMG_PLUGIN}';
        if (scope === 'primary') {
            break;
        }
    }
}
print('OK');
" 2>/dev/null | grep -q 'OK'; then
        echo "Erro: falha ao ativar Modo Jogo via qdbus6." >&2
        exit 1
    fi

    # Mede VRAM e RAM liberadas em segundo plano (~1.5s depois) sem atrasar a resposta do atalho
    if [[ "$VRAM_BEFORE" =~ ^[0-9]+$ ]] || [[ "$RAM_BEFORE" =~ ^[0-9]+$ ]]; then
        (
            sleep 1.5
            if [[ "$VRAM_BEFORE" =~ ^[0-9]+$ ]]; then
                VRAM_AFTER=$(read_vram_mb || true)
                if [[ "$VRAM_AFTER" =~ ^[0-9]+$ ]] && [ "$VRAM_BEFORE" -gt "$VRAM_AFTER" ]; then
                    SAVED=$((VRAM_BEFORE - VRAM_AFTER))
                    if [ "$SAVED" -ge 10 ]; then
                        printf '%s|%s\n' "$SAVED" "$(date '+%Y-%m-%d %H:%M')" > "$VRAM_FILE"
                    fi
                fi
            fi
            if [[ "$RAM_BEFORE" =~ ^[0-9]+$ ]]; then
                RAM_AFTER=$(read_shell_ram_mb || true)
                if [[ "$RAM_AFTER" =~ ^[0-9]+$ ]] && [ "$RAM_BEFORE" -gt "$RAM_AFTER" ]; then
                    RAM_SAVED=$((RAM_BEFORE - RAM_AFTER))
                    if [ "$RAM_SAVED" -ge 5 ]; then
                        printf '%s|%s\n' "$RAM_SAVED" "$(date '+%Y-%m-%d %H:%M')" > "$RAM_FILE"
                    fi
                fi
            fi
        ) >/dev/null 2>&1 &
    fi

    TITLE="Modo Jogo: ATIVADO"
    BODY="Wallpapers alterados para imagem estática (VRAM liberada)."
    ICON="input-gaming"
else
    RESTORE_MAP=""
    if [ -f "$STATE_FILE" ]; then
        while IFS='=' read -r d_id d_plugin; do
            [ -z "$d_id" ] && continue
            [ -z "$d_plugin" ] && continue
            if [[ "$d_id" =~ ^[0-9]+$ ]] && [[ "$d_plugin" =~ ^[a-zA-Z0-9._-]+$ ]]; then
                RESTORE_MAP="${RESTORE_MAP}saved[${d_id}] = '${d_plugin}';"
            fi
        done < "$STATE_FILE"
    fi

    if ! qdbus6 org.kde.plasmashell /PlasmaShell org.kde.PlasmaShell.evaluateScript "
function getAllDesktops() {
    var l = desktops();
    if (l && l.length > 0) return l;
    var out = [];
    if (typeof desktopsForActivity === 'function') {
        var d0 = desktopsForActivity('');
        if (d0 && d0.length > 0) return d0;
        if (typeof activities === 'function') {
            var acts = activities();
            for (var a = 0; a < acts.length; a++) {
                var dl = desktopsForActivity(acts[a]);
                if (dl) { for (var j = 0; j < dl.length; j++) out.push(dl[j]); }
            }
        }
    }
    return out;
}
var saved = {};
${RESTORE_MAP}
var hasSaved = Object.keys(saved).length > 0;
var list = getAllDesktops();
for (var i = 0; i < list.length; i++) {
    var target = hasSaved ? saved[list[i].id] : '${WE_PLUGIN}';
    if (target) {
        list[i].wallpaperPlugin = target;
    }
}
print('OK');
" 2>/dev/null | grep -q 'OK'; then
        echo "Erro: falha ao restaurar Wallpaper Engine via qdbus6." >&2
        exit 1
    fi

    rm -f "$STATE_FILE"
    TITLE="Modo Jogo: DESATIVADO"
    BODY="Wallpapers originais restaurados por monitor."
    ICON="preferences-desktop-wallpaper"
fi

if command -v notify-send >/dev/null 2>&1; then
    notify-send -a "Modo Jogo" -i "$ICON" -t 2500 "$TITLE" "$BODY" || true
fi
