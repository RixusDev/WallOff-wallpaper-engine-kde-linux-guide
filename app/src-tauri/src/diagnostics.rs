use crate::common::{has_vk_device_lost, home_dir, run_cmd};
use crate::status::{is_game_mode_active, read_process_rss_mb};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone)]
pub struct DiagnosticIssue {
    pub severity: String, // "danger" | "warn" | "info"
    pub code: String,
    pub title_pt: String,
    pub title_en: String,
    pub title_es: String,
    pub desc_pt: String,
    pub desc_en: String,
    pub desc_es: String,
    pub action_id: Option<String>, // "safe_mode" | "restart_plasma" | "apply_lc_numeric"
}

#[derive(Serialize)]
pub struct WallpaperDiagnosticsResult {
    pub ok: bool,
    pub active_wallpapers: Vec<String>,
    pub issues: Vec<DiagnosticIssue>,
}

/// Pure-Rust reader for Wallpaper Engine `scene.pkg` binary container.
/// Extracts `scene.json` (UTF-8) without allocating or touching disk.
pub fn extract_scene_json_from_pkg(data: &[u8]) -> Option<String> {
    let mut off = 0usize;
    let read_u32 = |buf: &[u8], pos: &mut usize| -> Option<usize> {
        if *pos + 4 > buf.len() {
            return None;
        }
        let val = u32::from_le_bytes([buf[*pos], buf[*pos + 1], buf[*pos + 2], buf[*pos + 3]]) as usize;
        *pos += 4;
        Some(val)
    };

    let vlen = read_u32(data, &mut off)?;
    if off + vlen > data.len() {
        return None;
    }
    off += vlen;

    let count = read_u32(data, &mut off)?;
    if count > 50_000 {
        return None;
    }

    let mut entries: Vec<(String, usize, usize)> = Vec::with_capacity(count.min(256));
    for _ in 0..count {
        let nlen = read_u32(data, &mut off)?;
        if off + nlen > data.len() {
            return None;
        }
        let name = String::from_utf8_lossy(&data[off..off + nlen]).to_string();
        off += nlen;
        let eoff = read_u32(data, &mut off)?;
        let esize = read_u32(data, &mut off)?;
        entries.push((name, eoff, esize));
    }

    let base = off;
    for (name, eoff, esize) in entries {
        if name == "scene.json" {
            let start = base.checked_add(eoff)?;
            let end = start.checked_add(esize)?;
            if end <= data.len() {
                return Some(String::from_utf8_lossy(&data[start..end]).to_string());
            }
        }
    }
    None
}

/// Detect `effects/pulse` with `AUDIOPROCESSING` and `amount >= 1.0` (causes periodic blinking in Vulkan/Linux),
/// resolving human-readable property names from `project.json` when available.
pub fn detect_pulse_blink_props(scene_json_str: &str, project_json_str: Option<&str>) -> Vec<String> {
    let Ok(scene) = serde_json::from_str::<serde_json::Value>(scene_json_str) else {
        return Vec::new();
    };

    let mut prop_labels: HashMap<String, String> = HashMap::new();
    if let Some(proj_raw) = project_json_str {
        if let Ok(proj) = serde_json::from_str::<serde_json::Value>(proj_raw) {
            if let Some(props) = proj.pointer("/general/properties").and_then(|v| v.as_object()) {
                for (k, v) in props {
                    if let Some(text) = v.get("text").and_then(|t| t.as_str()) {
                        let clean = text.trim();
                        if !clean.is_empty() && !clean.contains('<') {
                            prop_labels.insert(k.clone(), clean.to_string());
                        }
                    }
                }
            }
        }
    }

    let mut found: Vec<String> = Vec::new();
    let Some(objects) = scene.get("objects").and_then(|v| v.as_array()) else {
        return found;
    };

    for obj in objects {
        let Some(effects) = obj.get("effects").and_then(|v| v.as_array()) else {
            continue;
        };
        for ef in effects {
            let file = ef.get("file").and_then(|f| f.as_str()).unwrap_or("");
            if !file.contains("effects/pulse/") {
                continue;
            }
            let mut has_audio_pulse = false;
            if let Some(passes) = ef.get("passes").and_then(|p| p.as_array()) {
                for pass in passes {
                    let audio_proc = pass
                        .pointer("/combos/AUDIOPROCESSING")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    let amount = pass
                        .pointer("/constantshadervalues/amount")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    if audio_proc > 0 && amount >= 0.95 {
                        has_audio_pulse = true;
                        break;
                    }
                }
            }
            if !has_audio_pulse {
                continue;
            }
            let user_key = ef
                .pointer("/visible/user")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let label = user_key
                .as_deref()
                .and_then(|k| prop_labels.get(k).cloned())
                .or_else(|| {
                    obj.get("name")
                        .and_then(|n| n.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| s.to_string())
                })
                .unwrap_or_else(|| "Pulse / Audio pulsation".to_string());
            if !found.contains(&label) {
                found.push(label);
            }
        }
    }
    found
}

fn read_active_wallpaper_dirs() -> Vec<PathBuf> {
    let rc_path = home_dir().join(".config/plasma-org.kde.plasma.desktop-appletsrc");
    let Ok(raw) = fs::read_to_string(rc_path) else {
        return Vec::new();
    };
    let mut dirs: Vec<PathBuf> = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let val = if let Some(v) = trimmed.strip_prefix("WallpaperSource[$e]=") {
            v
        } else if let Some(v) = trimmed.strip_prefix("WallpaperSource=") {
            v
        } else {
            continue;
        };
        let path_part = val
            .strip_prefix("file://")
            .unwrap_or(val)
            .split('+')
            .next()
            .unwrap_or("")
            .trim();
        if path_part.is_empty() {
            continue;
        }
        let p = Path::new(path_part);
        let dir = if p.is_dir() {
            p.to_path_buf()
        } else if let Some(parent) = p.parent() {
            parent.to_path_buf()
        } else {
            continue;
        };
        if dir.exists() && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs
}

pub fn analyze_logs_for_issues(logs: &str) -> Vec<DiagnosticIssue> {
    let mut issues = Vec::new();

    if has_vk_device_lost(logs) {
        issues.push(DiagnosticIssue {
            severity: "danger".to_string(),
            code: "vk_device_lost".to_string(),
            title_pt: "Falha Vulkan (VK_ERROR_DEVICE_LOST) detectada no boot atual".to_string(),
            title_en: "Vulkan crash (VK_ERROR_DEVICE_LOST) detected on current boot".to_string(),
            title_es: "Fallo Vulkan (VK_ERROR_DEVICE_LOST) detectado en este arranque".to_string(),
            desc_pt: "Uma cena animada derrubou o dispositivo Vulkan dentro do plasmashell. Ative o Modo Seguro e teste outra cena ou um wallpaper de Vídeo.".to_string(),
            desc_en: "An animated Scene wallpaper crashed the Vulkan device inside plasmashell. Enable Safe Mode and try another scene or a Video wallpaper.".to_string(),
            desc_es: "Una escena animada bloqueó el dispositivo Vulkan en plasmashell. Activa el Modo Seguro y prueba otra escena o un fondo de Vídeo.".to_string(),
            action_id: Some("safe_mode".to_string()),
        });
    }

    if logs.contains("scalar integer expression required") {
        issues.push(DiagnosticIssue {
            severity: "warn".to_string(),
            code: "glslang_float_index".to_string(),
            title_pt: "Shader incompatível com Vulkan/Linux (retângulo branco)".to_string(),
            title_en: "Shader incompatible with Vulkan/Linux (white rectangle)".to_string(),
            title_es: "Shader incompatible con Vulkan/Linux (rectángulo blanco)".to_string(),
            desc_pt: "O glslang rejeitou um shader que indexa array com float (comum em visualizadores de áudio antigos). Desative o visualizador nas propriedades desse wallpaper.".to_string(),
            desc_en: "glslang rejected a shader indexing an array with a float (common in older audio visualizers). Disable the visualizer in this wallpaper's properties.".to_string(),
            desc_es: "glslang rechazó un shader que indexa un array con float (común en visualizadores de audio antiguos). Desactiva el visualizador en las propiedades del fondo.".to_string(),
            action_id: None,
        });
    }

    if logs.contains("PipeWire remote error:  -2 target not found")
        || logs.contains("PipeWire remote error: -2 target not found")
    {
        issues.push(DiagnosticIssue {
            severity: "warn".to_string(),
            code: "pipewire_target_lost".to_string(),
            title_pt: "Captura de áudio (PipeWire) perdeu o dispositivo".to_string(),
            title_en: "Audio capture (PipeWire) lost its target device".to_string(),
            title_es: "La captura de audio (PipeWire) perdió el dispositivo".to_string(),
            desc_pt: "Acontece após trocar ou reconectar fone/caixa USB. Reiniciar o Plasma reconecta o visualizador de áudio automaticamente.".to_string(),
            desc_en: "Happens after switching or reconnecting USB/Bluetooth audio. Restarting Plasma reconnects the audio visualizer automatically.".to_string(),
            desc_es: "Ocurre tras cambiar o reconectar audio USB/Bluetooth. Reiniciar Plasma reconecta el visualizador de audio automáticamente.".to_string(),
            action_id: Some("restart_plasma".to_string()),
        });
    }

    issues
}

pub fn check_waywallen_kde_conflict(waywallen_running: bool, kde_we_active: bool) -> Option<DiagnosticIssue> {
    if waywallen_running && kde_we_active {
        return Some(DiagnosticIssue {
            severity: "warn".to_string(),
            code: "waywallen_kde_conflict".to_string(),
            title_pt: "Conflito detectado: Waywallen e Plugin KDE rodando ao mesmo tempo".to_string(),
            title_en: "Conflict detected: Waywallen and KDE Plugin running simultaneously".to_string(),
            title_es: "Conflicto detectado: Waywallen y Plugin KDE ejecutándose a la vez".to_string(),
            desc_pt: "Os dois motores estão renderizando ao mesmo tempo e gastando o dobro de VRAM. Troque o KDE para imagem estática para deixar só o Waywallen ativo.".to_string(),
            desc_en: "Both engines are rendering simultaneously and using double VRAM. Switch KDE to a static image so only Waywallen runs.".to_string(),
            desc_es: "Ambos motores están renderizando a la vez y consumiendo el doble de VRAM. Cambia KDE a imagen estática para dejar solo Waywallen.".to_string(),
            action_id: Some("safe_mode".to_string()),
        });
    }
    None
}

pub fn check_high_ram_usage(plasma_mb: Option<u64>) -> Option<DiagnosticIssue> {
    let mb = plasma_mb?;
    if mb >= 1200 {
        return Some(DiagnosticIssue {
            severity: "warn".to_string(),
            code: "high_plasma_ram".to_string(),
            title_pt: format!("Uso elevado de RAM no plasmashell ({} MB)", mb),
            title_en: format!("High plasmashell RAM usage ({} MB)", mb),
            title_es: format!("Alto consumo de RAM en plasmashell ({} MB)", mb),
            desc_pt: "Wallpapers animados rodando por muitas horas podem acumular memória RAM no Plasma. Reinicie o Plasma para liberar a memória agora.".to_string(),
            desc_en: "Animated wallpapers running for long sessions can accumulate RAM inside Plasma. Restart Plasma to reclaim memory now.".to_string(),
            desc_es: "Los fondos animados tras sesiones largas pueden acumular RAM en Plasma. Reinicia Plasma para liberar memoria ahora.".to_string(),
            action_id: Some("restart_plasma".to_string()),
        });
    }
    None
}

pub fn diagnose_current_wallpaper_sync() -> WallpaperDiagnosticsResult {
    let mut issues: Vec<DiagnosticIssue> = Vec::new();
    let mut active_wallpapers: Vec<String> = Vec::new();

    // 0. Check for double-renderer conflict & high Plasma RAM usage
    let waywallen_running = run_cmd("pgrep", &["-x", "waywallen"]).is_ok();
    let kde_we_active = is_game_mode_active() == Some(false);
    if let Some(conflict) = check_waywallen_kde_conflict(waywallen_running, kde_we_active) {
        issues.push(conflict);
    }
    if let Some(ram_issue) = check_high_ram_usage(read_process_rss_mb("plasmashell")) {
        issues.push(ram_issue);
    }

    // 1. Check plasmashell logs for current boot
    let logs = run_cmd(
        "journalctl",
        &["--user", "-u", "plasma-plasmashell", "-b", "-n", "300", "--no-pager"],
    )
    .unwrap_or_default();
    issues.extend(analyze_logs_for_issues(&logs));

    // 2. Check comma-decimal locale without LC_NUMERIC=C fix
    let locale = std::env::var("LANG").unwrap_or_default().to_ascii_lowercase();
    let comma_locale = ["pt_", "es_", "de_", "fr_", "it_", "nl_", "pl_", "ru_"]
        .iter()
        .any(|p| locale.starts_with(p));
    let lc_active = fs::read_to_string(
        home_dir().join(".config/systemd/user/plasma-plasmashell.service.d/lc_numeric.conf"),
    )
    .map(|s| s.contains("LC_NUMERIC=C"))
    .unwrap_or(false);
    if comma_locale && !lc_active {
        issues.push(DiagnosticIssue {
            severity: "warn".to_string(),
            code: "missing_lc_numeric".to_string(),
            title_pt: "Locale com vírgula decimal sem Fix LC_NUMERIC=C".to_string(),
            title_en: "Comma-decimal locale without LC_NUMERIC=C fix".to_string(),
            title_es: "Locale con coma decimal sin Fix LC_NUMERIC=C".to_string(),
            desc_pt: "Em sistemas pt_BR/es/etc., chuva, fumaça e partículas podem rodar aceleradas sem o Fix LC_NUMERIC=C.".to_string(),
            desc_en: "On comma-decimal locales (pt_BR, es, de_DE), rain, smoke, and particles may run sped-up without the LC_NUMERIC=C fix.".to_string(),
            desc_es: "En sistemas con coma decimal (es, pt_BR), la lluvia, humo y partículas pueden acelerarse sin el Fix LC_NUMERIC=C.".to_string(),
            action_id: Some("apply_lc_numeric".to_string()),
        });
    }

    // 3. Inspect active wallpaper directories (read-only)
    for dir in read_active_wallpaper_dirs() {
        let wp_id = dir
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| dir.to_string_lossy().to_string());
        active_wallpapers.push(wp_id.clone());

        let pkg_path = dir.join("scene.pkg");
        let scene_json_path = dir.join("scene.json");
        let proj_raw = fs::read_to_string(dir.join("project.json")).ok();

        let scene_json = if scene_json_path.is_file() {
            fs::read_to_string(&scene_json_path).ok()
        } else if pkg_path.is_file() {
            // Avoid reading huge > 150 MB packages into RAM
            let size_ok = fs::metadata(&pkg_path)
                .map(|m| m.len() <= 150 * 1024 * 1024)
                .unwrap_or(false);
            if size_ok {
                fs::read(&pkg_path)
                    .ok()
                    .and_then(|bytes| extract_scene_json_from_pkg(&bytes))
            } else {
                None
            }
        } else {
            None
        };

        if let Some(scene_str) = scene_json {
            let pulse_props = detect_pulse_blink_props(&scene_str, proj_raw.as_deref());
            if !pulse_props.is_empty() {
                let list_str = pulse_props.join(", ");
                issues.push(DiagnosticIssue {
                    severity: "info".to_string(),
                    code: format!("pulse_blink_{}", wp_id),
                    title_pt: format!("Efeito 'pulse' com áudio no wallpaper {} (pode fazer barras/texto piscar)", wp_id),
                    title_en: format!("Audio 'pulse' effect in wallpaper {} (may cause blinking bars/text)", wp_id),
                    title_es: format!("Efecto 'pulse' con audio en el fondo {} (puede hacer parpadear barras/texto)", wp_id),
                    desc_pt: format!("Se alguma barra de áudio ou texto estiver piscando sem parar, desmarque nas propriedades do wallpaper no KDE: {}", list_str),
                    desc_en: format!("If an audio bar or text is blinking repeatedly, uncheck in KDE Wallpaper Properties: {}", list_str),
                    desc_es: format!("Si alguna barra de audio o texto parpadea sin parar, desmarca en las propiedades del fondo en KDE: {}", list_str),
                    action_id: None,
                });
            }
        }
    }

    WallpaperDiagnosticsResult {
        ok: true,
        active_wallpapers,
        issues,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_scene_json_from_pkg() {
        let mut buf: Vec<u8> = Vec::new();
        let ver = b"PKGV0018";
        buf.extend_from_slice(&(ver.len() as u32).to_le_bytes());
        buf.extend_from_slice(ver);
        buf.extend_from_slice(&1u32.to_le_bytes());
        let name = b"scene.json";
        let payload = br#"{"objects":[]}"#;
        buf.extend_from_slice(&(name.len() as u32).to_le_bytes());
        buf.extend_from_slice(name);
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        buf.extend_from_slice(payload);

        assert_eq!(
            extract_scene_json_from_pkg(&buf),
            Some(r#"{"objects":[]}"#.to_string())
        );
        assert_eq!(extract_scene_json_from_pkg(&[1, 2, 3]), None);
    }

    #[test]
    fn test_detect_pulse_blink_props() {
        let scene = r#"{
            "objects": [{
                "name": "AudioStrip",
                "effects": [{
                    "file": "effects/pulse/effect.json",
                    "visible": {"user": "newproperty22", "value": true},
                    "passes": [{"combos": {"AUDIOPROCESSING": 3}, "constantshadervalues": {"amount": 1.43}}]
                }]
            }]
        }"#;
        let project = r#"{
            "general": {"properties": {"newproperty22": {"text": "音频脉动/Audio pulsation"}}}
        }"#;
        let props = detect_pulse_blink_props(scene, Some(project));
        assert_eq!(props, vec!["音频脉动/Audio pulsation".to_string()]);
    }

    #[test]
    fn test_analyze_logs_for_issues() {
        let logs = "VulkanRender.cpp:145 VK_ERROR_DEVICE_LOST\n'[]' : scalar integer expression required\nPipeWire remote error:  -2 target not found\n";
        let found = analyze_logs_for_issues(logs);
        let codes: Vec<&str> = found.iter().map(|i| i.code.as_str()).collect();
        assert!(codes.contains(&"vk_device_lost"));
        assert!(codes.contains(&"glslang_float_index"));
        assert!(codes.contains(&"pipewire_target_lost"));
    }

    #[test]
    fn test_check_waywallen_kde_conflict() {
        assert!(check_waywallen_kde_conflict(true, true).is_some());
        assert!(check_waywallen_kde_conflict(true, false).is_none());
        assert!(check_waywallen_kde_conflict(false, true).is_none());
    }

    #[test]
    fn test_check_high_ram_usage() {
        assert!(check_high_ram_usage(Some(1600)).is_some());
        assert!(check_high_ram_usage(Some(750)).is_none());
        assert!(check_high_ram_usage(None).is_none());
    }
}
