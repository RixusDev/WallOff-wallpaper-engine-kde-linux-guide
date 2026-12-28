const invoke = window.__TAURI__.core.invoke;

const REPO_URL = "https://github.com/RixusDev/wallpaper-engine-kde-linux-guide";
const AUTO_CHECK_MS = 15 * 60 * 1000;

let I18N = { pt: {}, en: {}, es: {} };

function detectInitialLang() {
  try {
    const saved = localStorage.getItem("we_kde_lang");
    if (saved === "pt" || saved === "en" || saved === "es") return saved;
  } catch (_) {}
  const nav = (navigator.language || "en").toLowerCase();
  if (nav.startsWith("pt")) return "pt";
  if (nav.startsWith("es")) return "es";
  return "en";
}

let lang = detectInitialLang();
let lastStatus = null;
let lastUpdates = null;
let lastCheckTime = null;
let lastBench = null;
let lastKnownGmActive = false;
let isBusy = false;
let isRecordingShortcut = false;
let selectedFps = 30;
let autogameInputsHydrated = false;
let appRestartPending = false;

function loadAutoCheckPref() {
  try {
    return localStorage.getItem("we_kde_auto_check") !== "0";
  } catch (_) {
    return true;
  }
}
let autoCheckEnabled = loadAutoCheckPref();

function t(key) {
  return (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
}

function actionMsg(res) {
  if (!res) return "";
  if (lang === "pt") return res.message;
  if (lang === "es") return res.message_es || res.message_en || res.message;
  return res.message_en || res.message;
}

/* Tab Switching */
function switchTab(tabId) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    const active = b.dataset.tab === tabId;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabId}`);
  });
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
document.querySelectorAll("[data-goto-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.gotoTab));
});
document.getElementById("btn-go-updates").addEventListener("click", () => switchTab("updates"));

/* Benchmark History (localStorage) */
function loadBenchHistory() {
  try {
    return JSON.parse(localStorage.getItem("we_kde_bench_history") || "[]");
  } catch (_) {
    return [];
  }
}

function saveBenchHistory(entry) {
  const list = loadBenchHistory();
  list.unshift(entry);
  try {
    localStorage.setItem("we_kde_bench_history", JSON.stringify(list.slice(0, 5)));
  } catch (_) {}
}

function fmtGb(mb, decimals = 2) {
  return `${(mb / 1024).toFixed(decimals)} GB`;
}

function fmtMbWithGb(mb) {
  return `${mb} MB (${fmtGb(mb, 2)})`;
}

function snapFpsValue(raw) {
  const snaps = [10, 15, 24, 25, 30, 60];
  for (const s of snaps) {
    if (Math.abs(raw - s) <= 1) return s;
  }
  return raw;
}

function renderBenchVisual(res) {
  if (!res || !res.ok) return;
  lastBench = res;
  document.getElementById("bench-empty").classList.add("hidden");
  document.getElementById("bench-result").classList.remove("hidden");
  document.getElementById("btn-copy-bench").classList.remove("hidden");

  const unitWord = lang === "pt" ? "liberados" : lang === "es" ? "liberados" : "freed";
  document.getElementById("bench-hero-value").textContent = `${res.saved_mb} MB ${unitWord} (${fmtGb(res.saved_mb, 2)})`;

  const subEl = document.getElementById("bench-hero-sub");
  if (res.pct_of_total_gpu !== null && res.pct_of_total_gpu !== undefined && res.total_mb) {
    const totalGb = (res.total_mb / 1024).toFixed(0);
    subEl.textContent =
      lang === "pt"
        ? `${res.pct_of_total_gpu}% da sua GPU de ${totalGb} GB`
        : lang === "es"
          ? `${res.pct_of_total_gpu}% de tu GPU de ${totalGb} GB`
          : `${res.pct_of_total_gpu}% of your ${totalGb} GB GPU`;
  } else {
    subEl.textContent = "";
  }

  document.getElementById("bench-val-before").textContent = fmtMbWithGb(res.before_mb);
  document.getElementById("bench-val-after").textContent = fmtMbWithGb(res.after_mb);

  const ramChip = document.getElementById("bench-ram-chip");
  if (ramChip) {
    if (res.ram_saved_mb && res.ram_saved_mb >= 5) {
      ramChip.textContent = `+ ${res.ram_saved_mb} MB RAM ${unitWord}`;
      ramChip.classList.remove("hidden");
    } else {
      ramChip.classList.add("hidden");
    }
  }

  const maxVal = Math.max(res.before_mb, res.after_mb, 1);
  const afterPct = Math.round((res.after_mb / maxVal) * 100);
  const freedPct = Math.max(0, 100 - afterPct);
  document.getElementById("bench-bar-before").style.width = "100%";
  document.getElementById("bench-bar-after").style.width = `${afterPct}%`;
  document.getElementById("bench-bar-freed").style.width = `${freedPct}%`;

  const hist = loadBenchHistory();
  const histBox = document.getElementById("bench-history-box");
  const histList = document.getElementById("bench-history-list");
  if (hist.length > 0) {
    histBox.classList.remove("hidden");
    histList.innerHTML = "";
    hist.forEach((h) => {
      const li = document.createElement("li");
      li.textContent = `${h.at}: ${h.before_mb} MB → ${h.after_mb} MB (-${h.saved_mb} MB)`;
      histList.appendChild(li);
    });
  } else {
    histBox.classList.add("hidden");
  }
}

function updateFooterAutoCheck() {
  const el = document.getElementById("footer-auto-check");
  if (!autoCheckEnabled) {
    el.textContent = lastCheckTime
      ? `${t("last_check_prefix")}: ${lastCheckTime} • manual`
      : t("auto_check_off_footer");
    return;
  }
  el.textContent = lastCheckTime
    ? `${t("last_check_prefix")}: ${lastCheckTime} • auto 15 min`
    : "Auto-check: 15 min";
}

function getPendingUpdatesList() {
  if (!lastUpdates) return [];
  const items = [];
  if (lastUpdates.repo_update_available) items.push("repo");
  if (lastUpdates.plugin_update_available) items.push("plugin");
  if (lastUpdates.waywallen_update_available) items.push("waywallen");
  if (lastUpdates.app_update_available) items.push("app");
  return items;
}

function getRecommendedProfile(st) {
  if (!st) return null;
  const totalMb = st.vram_total_mb;
  const monitors = st.monitor_count || 1;
  // >= 12 GB VRAM: plenty of headroom, no warning
  if (totalMb !== null && totalMb >= 11500) {
    return { maxFps: 60, recFps: 30, requireMsaaOff: false, totalMb, monitors, vendor: st.gpu_vendor || "GPU" };
  }
  // <= 6 GB VRAM or iGPU
  if (totalMb === null || totalMb <= 6500) {
    return { maxFps: 25, recFps: 25, requireMsaaOff: true, totalMb, monitors, vendor: st.gpu_vendor || "GPU" };
  }
  // 8 GB VRAM
  return { maxFps: 30, recFps: 30, requireMsaaOff: true, totalMb, monitors, vendor: st.gpu_vendor || "GPU" };
}

function renderAppliedRiskBanner() {
  const box = document.getElementById("preset-risk-bar");
  if (!lastStatus || !lastStatus.plugin_version) {
    box.classList.add("hidden");
    return;
  }
  const rec = getRecommendedProfile(lastStatus);
  if (!rec) {
    box.classList.add("hidden");
    return;
  }

  const curFps = lastStatus.wallpaper_fps;
  const curMsaaOff = lastStatus.wallpaper_msaa_off;
  const fpsTooHigh = curFps !== null && curFps !== undefined && curFps > rec.maxFps;
  const msaaRisky = rec.requireMsaaOff && curMsaaOff === false;

  if (!fpsTooHigh && !msaaRisky) {
    box.classList.add("hidden");
    return;
  }

  box.classList.remove("hidden");
  const vramLabel = rec.totalMb ? `${(rec.totalMb / 1024).toFixed(1)} GB VRAM` : "iGPU / VRAM ≤ 4 GB";
  const monWord = rec.monitors === 1 ? "monitor" : (lang === "en" ? "monitors" : "monitores");
  document.getElementById("risk-banner-sub").textContent = `${rec.vendor} • ${vramLabel} • ${rec.monitors} ${monWord}`;

  const tbody = document.getElementById("risk-details-body");
  tbody.innerHTML = "";

  const addRow = (name, curVal, recVal, isBad) => {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    td1.textContent = name;
    const td2 = document.createElement("td");
    td2.textContent = curVal;
    td2.className = isBad ? "risk-val-bad" : "risk-val-ok";
    const td3 = document.createElement("td");
    td3.textContent = recVal;
    td3.className = "risk-val-ok";
    tr.append(td1, td2, td3);
    tbody.appendChild(tr);
  };

  const msaaOnTxt = lang === "pt" ? "Ligado" : lang === "es" ? "Activado" : "On";
  const msaaOffTxt = lang === "pt" ? "Desligado" : lang === "es" ? "Desactivado" : "Off";

  if (curFps !== null && curFps !== undefined) {
    addRow("FPS", `${curFps} FPS`, `≤ ${rec.recFps} FPS`, fpsTooHigh);
  }
  if (curMsaaOff !== null && curMsaaOff !== undefined) {
    addRow("MSAA", curMsaaOff ? msaaOffTxt : msaaOnTxt, rec.requireMsaaOff ? msaaOffTxt : msaaOnTxt, msaaRisky);
  }
}

function applySmartUI() {
  if (isBusy) return;

  const repoCloned = lastStatus ? lastStatus.repo_cloned : false;
  const repoNeedsUpdate = lastUpdates ? lastUpdates.repo_update_available : false;
  const pluginInstalled = lastStatus ? Boolean(lastStatus.plugin_version) : false;
  const pluginNeedsUpdate = lastUpdates ? lastUpdates.plugin_update_available : false;
  const appNeedsUpdate = lastUpdates ? lastUpdates.app_update_available : false;
  const gmInstalled = lastStatus ? lastStatus.game_mode_installed : false;
  const gmActive =
    lastStatus && lastStatus.game_mode_active !== null && lastStatus.game_mode_active !== undefined
      ? Boolean(lastStatus.game_mode_active)
      : lastKnownGmActive;
  const autoGmActive = lastStatus ? Boolean(lastStatus.auto_game_mode_active) : false;
  const gpActive = lastStatus ? lastStatus.global_pause_active : false;
  const batActive = lastStatus ? Boolean(lastStatus.battery_mode_active) : false;
  const trayActive = lastStatus ? Boolean(lastStatus.minimize_to_tray) : false;
  const lcActive = lastStatus ? lastStatus.lc_numeric_active : false;

  // Home Hero Status
  const heroDot = document.getElementById("hero-status-dot");
  const heroTitle = document.getElementById("hero-status-title");
  const heroSub = document.getElementById("hero-status-sub");
  if (!pluginInstalled || !gmInstalled) {
    heroDot.className = "status-dot warn";
    heroTitle.textContent = t("hero_setup_title");
    heroSub.textContent = t("hero_setup_sub");
  } else if (gmActive) {
    heroDot.className = "status-dot ok";
    heroTitle.textContent = t("hero_gm_on_title");
    heroSub.textContent = t("hero_gm_on_sub");
  } else {
    heroDot.className = "status-dot ok";
    heroTitle.textContent = t("hero_ok_title");
    heroSub.textContent = t("hero_ok_sub");
  }

  // Guided Onboarding
  const onboarding = document.getElementById("home-onboarding");
  const needOnboarding = lastStatus && (!pluginInstalled || !gmInstalled);
  onboarding.classList.toggle("hidden", !needOnboarding);
  document.getElementById("step-plugin").classList.toggle("hidden", pluginInstalled);
  document.getElementById("step-gm").classList.toggle("hidden", gmInstalled);

  // Home Quick Game Mode Button (single source of truth with Gamer tab)
  const btnHomeGm = document.getElementById("btn-home-gm");
  btnHomeGm.disabled = !gmInstalled || autoGmActive;
  btnHomeGm.classList.toggle("active-on", gmActive);
  btnHomeGm.textContent = gmActive ? t("btn_home_gm_off") : t("btn_home_gm_on");
  document.getElementById("home-gm-locked-msg").classList.toggle("hidden", !autoGmActive);

  // Updates tab badge + Home update alert
  const pending = getPendingUpdatesList();
  const badgeUpd = document.getElementById("badge-updates");
  const homeUpdAlert = document.getElementById("home-updates-alert");
  if (pending.length > 0) {
    badgeUpd.classList.remove("hidden");
    badgeUpd.textContent = String(pending.length);
    homeUpdAlert.classList.remove("hidden");
    const names = pending.map((k) =>
      k === "repo"
        ? t("act_repo_title")
        : k === "plugin"
          ? t("card_plugin")
          : k === "waywallen"
            ? t("act_waywallen_upd_title")
            : t("card_app")
    );
    document.getElementById("home-updates-detail").textContent = names.join(" • ");
  } else {
    badgeUpd.classList.add("hidden");
    homeUpdAlert.classList.add("hidden");
  }

  const btnUpdateAll = document.getElementById("btn-update-all");
  btnUpdateAll.classList.toggle("hidden", pending.length < 2);
  btnUpdateAll.disabled = pending.length < 2;

  // Updates Tab Buttons + Status Badges (Status BEFORE Action)
  const stRepo = document.getElementById("st-badge-repo");
  const btnRepo = document.getElementById("btn-sync-repo");
  const btnUnRepo = document.getElementById("btn-uninstall-repo");
  if (!repoCloned) {
    stRepo.className = "status-pill";
    stRepo.textContent = t("not_cloned");
    btnRepo.disabled = false;
    btnRepo.className = "btn btn-primary";
    btnRepo.textContent = t("btn_download_repo");
    btnUnRepo.disabled = true;
  } else if (repoNeedsUpdate) {
    stRepo.className = "status-pill avail";
    stRepo.textContent = t("update_avail");
    btnRepo.disabled = false;
    btnRepo.className = "btn btn-primary";
    btnRepo.textContent = t("btn_update_repo");
    btnUnRepo.disabled = false;
  } else {
    stRepo.className = "status-pill ok";
    stRepo.textContent = t("up_to_date");
    btnRepo.disabled = true;
    btnRepo.className = "btn btn-uptodate";
    btnRepo.textContent = t("app_uptodate_btn");
    btnUnRepo.disabled = false;
  }

  const stPlugin = document.getElementById("st-badge-plugin");
  const btnPlugin = document.getElementById("btn-install-plugin");
  const btnUnPlugin = document.getElementById("btn-uninstall-plugin");
  const hasPacman = !lastStatus || lastStatus.has_pacman !== false;
  if (!hasPacman && (!pluginInstalled || pluginNeedsUpdate)) {
    stPlugin.className = pluginInstalled ? "status-pill avail" : "status-pill";
    stPlugin.textContent = pluginInstalled ? (lastUpdates.latest_plugin_tag || t("update_avail")) : t("not_installed");
    btnPlugin.disabled = false;
    btnPlugin.className = "btn btn-secondary";
    btnPlugin.textContent = t("btn_plugin_guide_non_arch");
    btnUnPlugin.disabled = true;
  } else if (!pluginInstalled) {
    stPlugin.className = "status-pill";
    stPlugin.textContent = t("not_installed");
    btnPlugin.disabled = false;
    btnPlugin.className = "btn btn-primary";
    btnPlugin.textContent = t("btn_install_plugin");
    btnUnPlugin.disabled = true;
  } else if (pluginNeedsUpdate) {
    stPlugin.className = "status-pill avail";
    stPlugin.textContent = lastUpdates.latest_plugin_tag || t("update_avail");
    btnPlugin.disabled = false;
    btnPlugin.className = "btn btn-primary";
    btnPlugin.textContent = t("btn_update_plugin");
    btnUnPlugin.disabled = false;
  } else {
    stPlugin.className = "status-pill ok";
    stPlugin.textContent = t("up_to_date");
    btnPlugin.disabled = true;
    btnPlugin.className = "btn btn-uptodate";
    btnPlugin.textContent = t("app_uptodate_btn");
    btnUnPlugin.disabled = !hasPacman;
  }

  const stApp = document.getElementById("st-badge-app");
  const btnApp = document.getElementById("btn-sync-app");
  const notesBox = document.getElementById("app-release-notes-box");
  const notesText = document.getElementById("app-release-notes-text");
  if (appRestartPending) {
    stApp.className = "status-pill ok";
    stApp.textContent = t("app_restart_pending_btn");
    btnApp.disabled = false;
    btnApp.className = "btn btn-accent";
    btnApp.textContent = t("btn_restart_now");
    notesBox.classList.add("hidden");
  } else if (appNeedsUpdate) {
    stApp.className = "status-pill avail";
    stApp.textContent = lastUpdates.latest_app_tag || t("update_avail");
    btnApp.disabled = false;
    btnApp.className = "btn btn-accent";
    btnApp.textContent = t("btn_update_app");
    if (lastUpdates && (lastUpdates.app_release_notes || lastUpdates.app_release_url)) {
      notesText.textContent =
        lastUpdates.app_release_notes ||
        `${lastUpdates.latest_app_tag || ""} — ${lastUpdates.app_release_url || REPO_URL}`;
      notesBox.classList.remove("hidden");
    } else {
      notesBox.classList.add("hidden");
    }
  } else {
    stApp.className = "status-pill ok";
    stApp.textContent = t("up_to_date");
    btnApp.disabled = true;
    btnApp.className = "btn btn-uptodate";
    btnApp.textContent = t("app_uptodate_btn");
    notesBox.classList.add("hidden");
  }

  // Optional Waywallen (Flatpak) Updates row — always visible (Install when missing, Update when installed)
  const rowUpdWw = document.getElementById("row-upd-waywallen");
  const stWw = document.getElementById("st-badge-waywallen");
  const btnUpdWw = document.getElementById("btn-sync-waywallen");
  const wwInstalledNow = Boolean(lastStatus && lastStatus.waywallen_installed);
  const wwNeedsUpdate = Boolean(lastUpdates && lastUpdates.waywallen_update_available);
  const hasFlatpakNow = !lastStatus || lastStatus.has_flatpak !== false;
  if (rowUpdWw) {
    rowUpdWw.classList.remove("hidden");
    if (!wwInstalledNow) {
      stWw.className = "status-pill";
      stWw.textContent = t("optional_not_installed");
      btnUpdWw.disabled = false;
      btnUpdWw.className = "btn btn-secondary";
      btnUpdWw.textContent = hasFlatpakNow ? t("btn_install_waywallen") : t("btn_download_waywallen");
    } else if (wwNeedsUpdate) {
      stWw.className = "status-pill avail";
      stWw.textContent = t("update_avail");
      btnUpdWw.disabled = false;
      btnUpdWw.className = "btn btn-primary";
      btnUpdWw.textContent = t("btn_update_waywallen");
    } else {
      stWw.className = "status-pill ok";
      stWw.textContent = t("up_to_date");
      btnUpdWw.disabled = true;
      btnUpdWw.className = "btn btn-uptodate";
      btnUpdWw.textContent = t("app_uptodate_btn");
    }
  }

  // Gamer Switches
  const setSwitch = (swId, lblId, val, disabled = false) => {
    const sw = document.getElementById(swId);
    const lbl = document.getElementById(lblId);
    sw.disabled = disabled;
    sw.setAttribute("aria-checked", val ? "true" : "false");
    lbl.textContent = val ? "ON" : "OFF";
    lbl.className = `switch-state ${val ? "on" : ""}`;
  };

  setSwitch("switch-auto-gm", "lbl-switch-auto-gm", autoGmActive, false);
  setSwitch("switch-gm", "lbl-switch-gm", gmActive, !gmInstalled || autoGmActive);
  document.getElementById("row-gm-manual").classList.toggle("toggle-locked", autoGmActive);
  document.getElementById("gm-lock-badge").classList.toggle("hidden", !autoGmActive);
  setSwitch("switch-battery", "lbl-switch-battery", batActive, false);
  setSwitch("switch-gp", "lbl-switch-gp", gpActive, false);
  setSwitch("switch-tray", "lbl-switch-tray", trayActive, false);
  setSwitch("switch-autocheck", "lbl-switch-autocheck", autoCheckEnabled, false);

  // Monitor Scope (dynamic: hidden on 1 monitor, adapts labels for 2 vs 3+ monitors)
  const monCount = (lastStatus && lastStatus.monitor_count) || 1;
  const rowScope = document.getElementById("row-gm-scope");
  const gmScope = (lastStatus && lastStatus.game_mode_scope) || "all";
  const btnScopeAll = document.getElementById("btn-scope-all");
  const btnScopePrim = document.getElementById("btn-scope-primary");
  if (rowScope) {
    rowScope.classList.toggle("hidden", monCount <= 1);
  }
  if (btnScopeAll && btnScopePrim) {
    btnScopeAll.textContent = monCount >= 2 ? `${t("scope_all")} (${monCount})` : t("scope_all");
    btnScopePrim.textContent = monCount >= 3 ? t("scope_primary_multi") : t("scope_primary");
    btnScopeAll.classList.toggle("active", gmScope !== "primary");
    btnScopePrim.classList.toggle("active", gmScope === "primary");
  }

  // Visual Quick Preset Cards active highlight
  const curFps = lastStatus && lastStatus.wallpaper_fps;
  const curMsaaOff = lastStatus && lastStatus.wallpaper_msaa_off === true;
  const isEcoActive = curFps !== null && curFps !== undefined && curFps <= 15 && curMsaaOff;
  const isGamerActive = curFps === 30 && curMsaaOff;
  const btnEco = document.getElementById("btn-ultra-eco");
  const btnGamerBal = document.getElementById("btn-gamer-balanced");
  const badgeEco = document.getElementById("badge-eco-active");
  const badgeGamer = document.getElementById("badge-gamer-active");
  if (btnEco && badgeEco) {
    btnEco.classList.toggle("active", isEcoActive);
    badgeEco.classList.toggle("hidden", !isEcoActive);
  }
  if (btnGamerBal && badgeGamer) {
    btnGamerBal.classList.toggle("active", isGamerActive);
    badgeGamer.classList.toggle("hidden", !isGamerActive);
  }

  // Backend Mode (3 visual cards: KDE Nativo | Modo Misto | Waywallen) & Waywallen install/uninstall visibility
  const backendMode = (lastStatus && lastStatus.backend_mode) || "kde";
  const waywallenFound = Boolean(lastStatus && lastStatus.waywallen_installed);
  const hasFlatpak = !lastStatus || lastStatus.has_flatpak !== false;
  const btnBkKde = document.getElementById("btn-backend-kde");
  const btnBkHyb = document.getElementById("btn-backend-hybrid");
  const btnBkWw = document.getElementById("btn-backend-waywallen");
  const badgeBkKde = document.getElementById("badge-bk-kde");
  const badgeBkHyb = document.getElementById("badge-bk-hybrid");
  const badgeBkWw = document.getElementById("badge-bk-waywallen");
  const badgeWw = document.getElementById("badge-waywallen");
  const wwNote = document.getElementById("waywallen-note");
  const btnInstWw = document.getElementById("btn-install-waywallen");
  const cardUnWw = document.getElementById("card-un-waywallen");
  const unOptGrid = document.getElementById("uninstall-optional-grid");
  const gamerBkBar = document.getElementById("gamer-backend-bar");
  const gamerBkTitle = document.getElementById("gamer-backend-title");
  const badgeGpKde = document.getElementById("badge-gp-kde-only");
  const badgePresetKde = document.getElementById("badge-preset-kde-only");
  if (btnBkKde && btnBkHyb && btnBkWw) {
    const isKdeActive = backendMode === "kde" && pluginInstalled;
    const isHybActive = backendMode === "hybrid" && waywallenFound;
    const isWwActive = backendMode === "waywallen" && waywallenFound;
    btnBkKde.classList.toggle("active", isKdeActive);
    btnBkHyb.classList.toggle("active", isHybActive);
    btnBkWw.classList.toggle("active", isWwActive);
    if (badgeBkKde) badgeBkKde.classList.toggle("hidden", !isKdeActive);
    if (badgeBkHyb) badgeBkHyb.classList.toggle("hidden", !isHybActive);
    if (badgeBkWw) badgeBkWw.classList.toggle("hidden", !isWwActive);
    btnBkKde.disabled = !pluginInstalled;
    btnBkHyb.disabled = !waywallenFound;
    btnBkWw.disabled = !waywallenFound;
    const lockKde = document.getElementById("lock-bk-kde");
    const lockHyb = document.getElementById("lock-bk-hybrid");
    const lockWw = document.getElementById("lock-bk-waywallen");
    if (lockKde) lockKde.classList.toggle("hidden", pluginInstalled);
    if (lockHyb) lockHyb.classList.toggle("hidden", waywallenFound);
    if (lockWw) lockWw.classList.toggle("hidden", waywallenFound);
    const activeLabel =
      backendMode === "hybrid"
        ? t("backend_hybrid")
        : backendMode === "waywallen"
          ? t("backend_waywallen")
          : t("backend_kde");
    if (badgeWw) {
      badgeWw.className = `status-pill ${backendMode !== "kde" && !waywallenFound ? "avail" : "ok"}`;
      badgeWw.textContent = activeLabel;
    }
    if (wwNote) {
      wwNote.classList.toggle("hidden", waywallenFound);
    }
    const kdeNote = document.getElementById("kde-plugin-note");
    const btnInstKdeBk = document.getElementById("btn-install-kde-backend");
    if (kdeNote) {
      kdeNote.classList.toggle("hidden", pluginInstalled);
    }
    if (btnInstKdeBk) {
      btnInstKdeBk.textContent =
        lastStatus && lastStatus.has_pacman === false ? t("btn_plugin_non_arch") : t("btn_install_kde_plugin");
    }
    if (btnInstWw) {
      btnInstWw.textContent = hasFlatpak ? t("btn_install_waywallen") : t("btn_download_waywallen");
    }
    if (cardUnWw) {
      cardUnWw.classList.toggle("hidden", !waywallenFound);
    }
    if (unOptGrid) {
      unOptGrid.classList.toggle("grid-2x2", waywallenFound);
    }
    if (gamerBkBar && gamerBkTitle) {
      gamerBkBar.classList.toggle("hidden", !pluginInstalled && !waywallenFound);
      gamerBkTitle.textContent = `🔌 ${t("act_backend_title")}: ${activeLabel}`;
    }
    if (badgeGpKde) badgeGpKde.classList.toggle("hidden", backendMode === "kde");
    if (badgePresetKde) badgePresetKde.classList.toggle("hidden", backendMode === "kde");

    // Home hardware-based Backend recommendation banner (simple amber notice)
    const bkRecBanner = document.getElementById("banner-backend-rec");
    const bkRecTitle = document.getElementById("backend-rec-title");
    const bkRecDesc = document.getElementById("backend-rec-desc");
    if (bkRecBanner && bkRecTitle && bkRecDesc) {
      const gpuVendorRaw = (lastStatus && lastStatus.gpu_vendor) || "";
      const isNvidia = gpuVendorRaw.toUpperCase().includes("NVIDIA");
      const vkCrash = Boolean(lastStatus && lastStatus.vulkan_device_lost_detected);
      const recMode = isNvidia || vkCrash ? "hybrid" : "kde";
      const showRec = Boolean(lastStatus) && backendMode !== recMode;
      bkRecBanner.classList.toggle("hidden", !showRec);
      if (showRec) {
        const gpuLabel = gpuVendorRaw || (isNvidia ? "NVIDIA" : "AMD/Intel");
        const recLabel = recMode === "hybrid" ? t("backend_hybrid") : t("backend_kde");
        bkRecTitle.textContent = t("home_bk_rec_title")
          .replace("{gpu}", gpuLabel)
          .replace("{rec}", recLabel);
        const descTpl = recMode === "hybrid" ? t("home_bk_rec_desc_hybrid") : t("home_bk_rec_desc_kde");
        bkRecDesc.textContent = descTpl
          .replace("{cur}", activeLabel)
          .replace("{gpu}", gpuLabel);
      }
    }
  }

  // VRAM Benchmark button lock + clear reason notice
  const btnBench = document.getElementById("btn-vram-bench");
  const lockNote = document.getElementById("bench-lock-note");
  const hasVramSensor = lastStatus && lastStatus.vram_used_mb !== null;
  let benchReason = "";
  if (!gmInstalled) {
    benchReason = t("bench_lock_not_installed");
  } else if (autoGmActive) {
    benchReason = t("bench_lock_auto");
  } else if (gmActive) {
    benchReason = t("bench_lock_manual");
  } else if (lastStatus && !hasVramSensor) {
    benchReason = t("bench_lock_sensor");
  }
  btnBench.disabled = Boolean(benchReason) || !lastStatus;
  if (benchReason) {
    lockNote.textContent = `ℹ️ ${benchReason}`;
    lockNote.classList.remove("hidden");
  } else {
    lockNote.classList.add("hidden");
  }

  // Maintenance Buttons
  const btnLc = document.getElementById("btn-lc-fix");
  const btnLcRem = document.getElementById("btn-lc-remove");
  btnLc.disabled = lcActive;
  btnLc.className = lcActive ? "btn btn-uptodate" : "btn btn-secondary";
  btnLc.textContent = lcActive ? t("lc_applied_btn") : t("btn_apply_fix");
  btnLcRem.disabled = !lcActive;

  const btnGm = document.getElementById("btn-install-gm");
  const btnUnGm = document.getElementById("btn-uninstall-gm");
  const btnChangeSc = document.getElementById("btn-change-shortcut");
  const btnResetSc = document.getElementById("btn-reset-shortcut");
  const kbdSc = document.getElementById("gm-shortcut-kbd");
  btnGm.disabled = gmInstalled;
  btnGm.className = gmInstalled ? "btn btn-uptodate" : "btn btn-secondary";
  btnGm.textContent = gmInstalled ? t("gm_installed_btn") : t("btn_install_gm");
  btnUnGm.disabled = !gmInstalled;
  btnChangeSc.disabled = !gmInstalled;
  btnResetSc.disabled = !gmInstalled;
  kbdSc.textContent = gmInstalled ? ((lastStatus && lastStatus.game_mode_shortcut) || "Ctrl+Shift+'") : "—";

  renderAppliedRiskBanner();
  updateFooterAutoCheck();
}

function applyLang() {
  document.documentElement.lang = lang === "pt" ? "pt-BR" : lang;
  document.querySelectorAll(".lang-seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.lang === lang);
  });
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = t(key);
  });
  const homeCacheBtn = document.getElementById("btn-home-clear-cache");
  if (homeCacheBtn) homeCacheBtn.title = t("act_cache_desc");
  const inpExc = document.getElementById("inp-exceptions");
  if (inpExc) inpExc.placeholder = t("ph_exceptions");
  const inpInc = document.getElementById("inp-include");
  if (inpInc) inpInc.placeholder = t("ph_include_procs");
  const logBox = document.getElementById("log-output");
  if (logBox && ["Pronto.", "Ready.", "Listo."].includes(logBox.textContent.trim())) {
    logBox.textContent = t("log_ready");
  }
  if (lastBench) renderBenchVisual(lastBench);
  applySmartUI();
}

function showToast(msg, isError = false) {
  const container = document.getElementById("toast-container");
  if (!container || !msg) return;
  const el = document.createElement("div");
  el.className = `toast${isError ? " error" : ""}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function appendLog(line, openOnError = false) {
  const box = document.getElementById("log-output");
  const stamp = new Date().toLocaleTimeString();
  if (["Pronto.", "Ready.", "Listo."].includes(box.textContent.trim())) {
    box.textContent = `[${stamp}] ${line}`;
  } else {
    box.textContent += `\n[${stamp}] ${line}`;
  }
  box.scrollTop = box.scrollHeight;
  if (openOnError) {
    document.getElementById("log-details").open = true;
  }
}

function setBusy(busy) {
  isBusy = busy;
  document.querySelectorAll("button").forEach((b) => {
    if (
      b.id !== "btn-clear-log" &&
      !b.classList.contains("lang-seg-btn") &&
      !b.classList.contains("tab-btn") &&
      !b.closest("dialog")
    ) {
      b.disabled = busy;
    }
  });
  if (!busy) applySmartUI();
}

async function refreshStatus() {
  try {
    const st = await invoke("get_system_status");
    lastStatus = st;

    document.getElementById("val-app").textContent = `v${st.app_version}`;
    document.getElementById("val-plugin").textContent = st.plugin_version ? `v${st.plugin_version}` : t("not_installed");
    document.getElementById("val-repo").textContent = st.repo_cloned ? t("up_to_date") : t("not_cloned");

    // VRAM Monitor (MB primary + GB in parentheses for easy reading & comparison)
    if (st.vram_used_mb !== null && st.vram_total_mb !== null && st.vram_total_mb > 0) {
      document.getElementById("val-vram").textContent =
        `${st.vram_used_mb} MB / ${st.vram_total_mb} MB (${fmtGb(st.vram_used_mb, 2)} / ${fmtGb(st.vram_total_mb, 1)})`;
      const pctVram = Math.min(100, Math.round((st.vram_used_mb / st.vram_total_mb) * 100));
      const vendor = st.gpu_vendor ? `${st.gpu_vendor} • ` : "";
      const pctGpu = st.gpu_busy_percent !== null ? ` • GPU ${st.gpu_busy_percent}%` : "";
      document.getElementById("sub-vram").textContent = `${vendor}${pctVram}% VRAM${pctGpu}`;
      document.getElementById("vram-bar-fill").style.width = `${pctVram}%`;
    } else {
      document.getElementById("val-vram").textContent = "N/A";
      document.getElementById("sub-vram").textContent = t("vram_unsupported");
      document.getElementById("vram-bar-fill").style.width = "0%";
    }

    // Live System & Shell RAM Monitor (/proc/meminfo + VmRSS of plasmashell / waywallen)
    const valRam = document.getElementById("val-ram");
    const subRam = document.getElementById("sub-ram");
    const fillRam = document.getElementById("ram-bar-fill");
    if (valRam && subRam && fillRam) {
      const parts = [];
      if (st.plasma_ram_mb !== null && st.plasma_ram_mb !== undefined) {
        parts.push(`Plasma: ${st.plasma_ram_mb} MB`);
      }
      if (st.waywallen_ram_mb !== null && st.waywallen_ram_mb !== undefined) {
        parts.push(`Waywallen: ${st.waywallen_ram_mb} MB`);
      }
      valRam.textContent = parts.length > 0 ? parts.join(" • ") : "N/A";
      if (st.sys_ram_used_mb !== null && st.sys_ram_total_mb !== null && st.sys_ram_total_mb > 0) {
        const pctRam = Math.min(100, Math.round((st.sys_ram_used_mb / st.sys_ram_total_mb) * 100));
        subRam.textContent = `${fmtGb(st.sys_ram_used_mb, 1)} / ${fmtGb(st.sys_ram_total_mb, 0)} (${pctRam}%)`;
        fillRam.style.width = `${pctRam}%`;
      } else {
        subRam.textContent = "";
        fillRam.style.width = "0%";
      }
    }

    // Unified ON=green / OFF=neutral pills (both Home and Gamer)
    const setPill = (id, on, text) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.className = `pill ${on ? "ok" : ""}`;
      el.textContent = text;
    };

    if (st.game_mode_active !== null && st.game_mode_active !== undefined) {
      lastKnownGmActive = Boolean(st.game_mode_active);
    }
    const gmOn = st.game_mode_installed && lastKnownGmActive;
    const gmText = gmOn
      ? (lang === "en" ? "Game Mode: ON" : lang === "es" ? "Modo Juego: ON" : "Modo Jogo: ON")
      : (lang === "en" ? "Game Mode: OFF" : lang === "es" ? "Modo Juego: OFF" : "Modo Jogo: OFF");
    const autoText = st.auto_game_mode_active ? "Auto: ON" : "Auto: OFF";
    const gpText = st.global_pause_active
      ? (lang === "en" ? "Global Pause: ON" : "Pausa Global: ON")
      : (lang === "en" ? "Global Pause: OFF" : "Pausa Global: OFF");

    setPill("pill-auto-gm", st.auto_game_mode_active, autoText);
    setPill("home-pill-auto", st.auto_game_mode_active, autoText);
    setPill("pill-gm", gmOn, gmText);
    setPill("home-pill-gm", gmOn, gmText);
    setPill("pill-gp", st.global_pause_active, gpText);
    setPill("home-pill-gp", st.global_pause_active, gpText);
    setPill("pill-lc", st.lc_numeric_active, st.lc_numeric_active ? "LC_NUMERIC=C ✓" : "LC_NUMERIC=C: OFF");

    // Alerts
    document.getElementById("banner-recovery").classList.toggle("hidden", !st.stale_game_mode_recovery);
    document.getElementById("banner-vk-crash").classList.toggle("hidden", !st.vulkan_device_lost_detected || gmOn);
    const highRamBanner = document.getElementById("banner-high-ram");
    if (highRamBanner) {
      highRamBanner.classList.toggle("hidden", !st.high_plasma_ram_detected);
      if (st.high_plasma_ram_detected && st.plasma_ram_mb) {
        document.getElementById("high-ram-title").textContent = `${t("high_ram_title")} (${st.plasma_ram_mb} MB)`;
      }
    }
    document.getElementById("banner-kconfig").classList.toggle("hidden", !st.kconfig_update_warning);
    if (st.kconfig_update_warning) {
      document.getElementById("kconfig-warn-detail").textContent =
        `${t("kconfig_warn_desc")} (${st.kconfig_update_warning})`;
    }

    // Home last saved VRAM + RAM chip (green only when Game Mode is active; neutral history label when OFF)
    const heroSaved = document.getElementById("hero-saved-chip");
    if (st.last_vram_saved_mb || st.last_ram_saved_mb) {
      heroSaved.classList.remove("hidden");
      heroSaved.classList.toggle("active", gmOn);
      const parts = [];
      if (st.last_vram_saved_mb) parts.push(`~${st.last_vram_saved_mb} MB VRAM`);
      if (st.last_ram_saved_mb && st.last_ram_saved_mb >= 5) parts.push(`~${st.last_ram_saved_mb} MB RAM`);
      const summary = parts.join(" + ");
      if (gmOn) {
        heroSaved.textContent =
          lang === "pt"
            ? `Economizando ${summary}`
            : lang === "es"
              ? `Ahorrando ${summary}`
              : `Saving ${summary}`;
      } else {
        heroSaved.textContent =
          lang === "pt"
            ? `Último teste: ${summary}`
            : lang === "es"
              ? `Última prueba: ${summary}`
              : `Last test: ${summary}`;
      }
      heroSaved.title = st.last_vram_saved_at ? `${summary} (${st.last_vram_saved_at})` : summary;
    } else {
      heroSaved.classList.add("hidden");
    }

    // Hydrate saved inputs once
    if (!autogameInputsHydrated) {
      autogameInputsHydrated = true;
      const selDelay = document.getElementById("sel-restore-delay");
      const delayVal = String(st.autogame_restore_delay_sec ?? 5);
      if ([...selDelay.options].some((o) => o.value === delayVal)) selDelay.value = delayVal;
      document.getElementById("inp-exceptions").value = (st.autogame_exceptions || []).join(", ");
      const inpInc = document.getElementById("inp-include");
      if (inpInc) inpInc.value = (st.autogame_include || []).join(", ");
      if (st.wallpaper_fps && st.wallpaper_fps >= 5 && st.wallpaper_fps <= 60) {
        selectedFps = st.wallpaper_fps;
        document.getElementById("slider-fps").value = String(selectedFps);
        document.getElementById("val-fps-slider").textContent = `${selectedFps} FPS`;
      }
      if (st.wallpaper_msaa_off !== null && st.wallpaper_msaa_off !== undefined) {
        document.getElementById("chk-msaa-off").checked = Boolean(st.wallpaper_msaa_off);
      }
    }

    applySmartUI();
  } catch (err) {
    appendLog(`Error: ${err}`, true);
  }
}

async function refreshUpdates(silent = false) {
  if (!silent) appendLog(t("log_checking_updates"));
  try {
    const u = await invoke("check_updates");
    lastUpdates = u;
    lastCheckTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    applySmartUI();
    if (u.error) appendLog(`Warning: ${u.error}`);
  } catch (err) {
    appendLog(`Update check error: ${err}`, true);
  }
}

function showRestartRequired(detailMsg) {
  appRestartPending = true;
  document.getElementById("banner-restart-app").classList.remove("hidden");
  const detail = document.getElementById("restart-modal-detail");
  if (detail) {
    detail.textContent = detailMsg || t("restart_modal_body");
  }
  const dlg = document.getElementById("restart-dialog");
  if (dlg && !dlg.open) dlg.showModal();
  applySmartUI();
}

async function triggerAppRestart() {
  try {
    await invoke("restart_app");
  } catch (err) {
    appendLog(`✗ ${err}`, true);
  }
}

async function runAction(cmdName, label, args = undefined) {
  setBusy(true);
  appendLog(`${label}...`);
  let needsRestartMsg = null;
  try {
    const res = args !== undefined ? await invoke(cmdName, args) : await invoke(cmdName);
    const msg = actionMsg(res);
    appendLog(`${res.ok ? "✓" : "✗"} ${msg}`, !res.ok);
    showToast(`${res.ok ? "✓" : "✗"} ${msg}`, !res.ok);
    if (res.output) appendLog(res.output);
    if (res.ok && res.needs_restart) {
      needsRestartMsg = msg;
    }
  } catch (err) {
    appendLog(`✗ ${err}`, true);
    showToast(`✗ ${err}`, true);
  } finally {
    setBusy(false);
    await refreshStatus();
    if (
      [
        "update_repository",
        "uninstall_repository",
        "update_app",
        "install_or_update_plugin",
        "uninstall_plugin",
        "install_waywallen",
        "update_waywallen",
        "uninstall_waywallen",
      ].includes(cmdName)
    ) {
      await refreshUpdates(true);
    }
    if (needsRestartMsg) {
      showRestartRequired(needsRestartMsg);
    }
  }
}

async function runUpdateAllSafe() {
  const pending = getPendingUpdatesList();
  if (pending.length === 0) return;
  setBusy(true);
  let needsRestartMsg = null;
  try {
    if (pending.includes("repo")) {
      const r1 = await invoke("update_repository");
      appendLog(`${r1.ok ? "✓" : "✗"} ${actionMsg(r1)}`, !r1.ok);
      if (!r1.ok) throw new Error(actionMsg(r1));
    }
    if (pending.includes("plugin")) {
      const r2 = await invoke("install_or_update_plugin");
      appendLog(`${r2.ok ? "✓" : "✗"} ${actionMsg(r2)}`, !r2.ok);
      if (!r2.ok) throw new Error(actionMsg(r2));
    }
    if (pending.includes("waywallen")) {
      const rw = await invoke("update_waywallen");
      appendLog(`${rw.ok ? "✓" : "✗"} ${actionMsg(rw)}`, !rw.ok);
      if (!rw.ok) throw new Error(actionMsg(rw));
    }
    if (pending.includes("app")) {
      const r3 = await invoke("update_app");
      appendLog(`${r3.ok ? "✓" : "✗"} ${actionMsg(r3)}`, !r3.ok);
      if (!r3.ok) throw new Error(actionMsg(r3));
      if (r3.needs_restart) {
        needsRestartMsg = actionMsg(r3);
      }
    }
  } catch (err) {
    appendLog(`✗ ${err}`, true);
  } finally {
    setBusy(false);
    await refreshStatus();
    await refreshUpdates(true);
    if (needsRestartMsg) {
      showRestartRequired(needsRestartMsg);
    }
  }
}

/* Event Bindings */
document.querySelectorAll(".lang-seg-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const next = btn.dataset.lang;
    if (next === "pt" || next === "en" || next === "es") {
      lang = next;
      try { localStorage.setItem("we_kde_lang", lang); } catch (_) {}
      applyLang();
      refreshStatus();
    }
  });
});

document.getElementById("btn-open-repo").addEventListener("click", () => invoke("open_url", { url: REPO_URL }));
document.getElementById("btn-check-updates").addEventListener("click", async () => {
  setBusy(true);
  await refreshStatus();
  await refreshUpdates(false);
  setBusy(false);
});

document.getElementById("btn-home-gm").addEventListener("click", () =>
  runAction("toggle_game_mode", t("home_gm_title"))
);
document.getElementById("btn-restore-gm").addEventListener("click", () =>
  runAction("restore_game_mode", t("btn_restore_gm"))
);
document.getElementById("btn-vk-safe-mode").addEventListener("click", () =>
  runAction("enable_safe_mode", t("btn_vk_safe_mode"))
);
document.getElementById("btn-high-ram-restart").addEventListener("click", () =>
  runAction("clear_cache_and_restart", t("btn_clear_cache"))
);

/* On-demand Current Wallpaper Diagnostics */
function renderWallpaperDiagnostics(res) {
  const details = document.getElementById("maint-diag-details");
  const wpsEl = document.getElementById("diag-active-wps");
  const listEl = document.getElementById("diag-results-list");
  if (!listEl) return;

  const wps = (res.active_wallpapers || []).join(", ") || "—";
  if (wpsEl) {
    wpsEl.textContent = `${t("diag_active_prefix")}: ${wps}`;
    wpsEl.classList.remove("hidden");
  }
  listEl.innerHTML = "";

  const issues = res.issues || [];
  if (issues.length === 0) {
    const okDiv = document.createElement("div");
    okDiv.className = "diag-item ok";
    okDiv.textContent = t("diag_ok_msg");
    listEl.appendChild(okDiv);
  } else {
    issues.forEach((item) => {
      const row = document.createElement("div");
      row.className = `diag-item ${item.severity || "info"}`;
      const left = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = lang === "pt" ? item.title_pt : lang === "es" ? item.title_es : item.title_en;
      const desc = document.createElement("span");
      desc.textContent = lang === "pt" ? item.desc_pt : lang === "es" ? item.desc_es : item.desc_en;
      left.appendChild(title);
      left.appendChild(desc);
      row.appendChild(left);

      if (item.action_id) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className =
          item.action_id === "safe_mode"
            ? "btn btn-danger btn-xs"
            : item.action_id === "restart_plasma"
              ? "btn btn-warn btn-xs"
              : "btn btn-primary btn-xs";
        if (item.action_id === "safe_mode") {
          btn.textContent = t("btn_vk_safe_mode");
          btn.addEventListener("click", () => runAction("enable_safe_mode", t("btn_vk_safe_mode")));
        } else if (item.action_id === "restart_plasma") {
          btn.textContent = t("btn_clear_cache");
          btn.addEventListener("click", () => runAction("clear_cache_and_restart", t("btn_clear_cache")));
        } else if (item.action_id === "apply_lc_numeric") {
          btn.textContent = t("btn_apply_fix");
          btn.addEventListener("click", () => runAction("apply_lc_numeric_fix", t("btn_apply_fix")));
        }
        row.appendChild(btn);
      }
      listEl.appendChild(row);
    });
  }
  if (details) details.open = true;
}

async function runWallpaperDiagnostics() {
  setBusy(true);
  try {
    const res = await invoke("diagnose_current_wallpaper");
    renderWallpaperDiagnostics(res);
    const count = (res.issues || []).length;
    showToast(
      count === 0
        ? t("diag_ok_msg")
        : `🔍 ${count} ${lang === "en" ? "item(s) found" : lang === "es" ? "hallazgo(s)" : "item(ns) encontrado(s)"}`
    );
  } catch (err) {
    appendLog(`✗ ${err}`, true);
    showToast(`✗ ${err}`, true);
  } finally {
    setBusy(false);
  }
}

document.getElementById("btn-diagnose-wp").addEventListener("click", runWallpaperDiagnostics);
document.getElementById("btn-home-goto-diag").addEventListener("click", async () => {
  switchTab("maintenance");
  const details = document.getElementById("maint-diag-details");
  if (details) {
    details.open = true;
    details.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  await runWallpaperDiagnostics();
});

document.getElementById("btn-scope-all").addEventListener("click", () =>
  runAction("set_game_mode_scope", t("act_gm_scope_title"), { scope: "all" })
);
document.getElementById("btn-scope-primary").addEventListener("click", () =>
  runAction("set_game_mode_scope", t("act_gm_scope_title"), { scope: "primary" })
);
document.getElementById("btn-backend-kde").addEventListener("click", () =>
  runAction("set_backend_mode", t("act_backend_title"), { mode: "kde" })
);
document.getElementById("btn-backend-hybrid").addEventListener("click", () =>
  runAction("set_backend_mode", t("act_backend_title"), { mode: "hybrid" })
);
document.getElementById("btn-backend-waywallen").addEventListener("click", () =>
  runAction("set_backend_mode", t("act_backend_title"), { mode: "waywallen" })
);
function openBackendSettings() {
  switchTab("maintenance");
  const row = document.getElementById("row-backend-mode");
  if (row) {
    const details = row.closest("details");
    if (details) details.open = true;
    row.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}
document.getElementById("btn-gamer-goto-backend").addEventListener("click", openBackendSettings);
document.getElementById("btn-home-goto-backend").addEventListener("click", openBackendSettings);
document.getElementById("btn-install-waywallen").addEventListener("click", () => {
  if (lastStatus && lastStatus.has_flatpak === false) {
    invoke("open_url", { url: "https://github.com/waywallen/waywallen/releases" });
  } else {
    runAction("install_waywallen", t("btn_install_waywallen"));
  }
});
document.getElementById("btn-uninstall-waywallen").addEventListener("click", () =>
  runAction("uninstall_waywallen", t("un_waywallen_title"))
);
document.getElementById("btn-open-waywallen").addEventListener("click", () =>
  invoke("open_url", { url: "https://github.com/waywallen/waywallen" })
);
document.getElementById("btn-install-kde-backend").addEventListener("click", () => {
  if (lastStatus && lastStatus.has_pacman === false) {
    invoke("open_url", { url: "https://github.com/CaptSilver/wallpaper-engine-kde-plugin/releases" });
  } else {
    runAction("install_or_update_plugin", t("act_plugin_title"));
  }
});
document.getElementById("btn-open-captsilver").addEventListener("click", () =>
  invoke("open_url", { url: "https://github.com/CaptSilver/wallpaper-engine-kde-plugin" })
);
document.getElementById("btn-ultra-eco").addEventListener("click", () => {
  selectedFps = 15;
  document.getElementById("slider-fps").value = "15";
  document.getElementById("val-fps-slider").textContent = "15 FPS";
  document.getElementById("chk-msaa-off").checked = true;
  runAction("apply_gamer_preset", t("preset_eco_title"), { fps: 15, msaaOff: true });
});
document.getElementById("btn-gamer-balanced").addEventListener("click", () => {
  selectedFps = 30;
  document.getElementById("slider-fps").value = "30";
  document.getElementById("val-fps-slider").textContent = "30 FPS";
  document.getElementById("chk-msaa-off").checked = true;
  runAction("apply_gamer_preset", t("preset_gamer_title"), { fps: 30, msaaOff: true });
});

document.getElementById("btn-update-all").addEventListener("click", runUpdateAllSafe);
document.getElementById("btn-sync-repo").addEventListener("click", () =>
  runAction("update_repository", t("act_repo_title"))
);
function setUpdateProgress(visible, label = "", pct = 0) {
  const box = document.getElementById("update-progress");
  const lbl = document.getElementById("update-step-label");
  const fill = document.getElementById("update-progress-fill");
  if (!box) return;
  box.classList.toggle("hidden", !visible);
  if (visible) {
    lbl.textContent = label;
    fill.style.width = `${pct}%`;
  }
}

async function runAppUpdateWithProgress() {
  const steps =
    lang === "pt"
      ? ["Baixando nova versão e SHA256SUMS.txt…", "Verificando SHA-256 obrigatório…", "Criando backup .bak e instalando…"]
      : lang === "es"
        ? ["Descargando nueva versión y SHA256SUMS.txt…", "Verificando SHA-256 obligatorio…", "Creando respaldo .bak e instalando…"]
        : ["Downloading new release & SHA256SUMS.txt…", "Verifying mandatory SHA-256…", "Creating .bak backup & installing…"];
  setUpdateProgress(true, steps[0], 25);
  const t1 = setTimeout(() => setUpdateProgress(true, steps[1], 62), 1800);
  const t2 = setTimeout(() => setUpdateProgress(true, steps[2], 88), 3800);
  try {
    await runAction("update_app", t("btn_update_app"));
  } finally {
    clearTimeout(t1);
    clearTimeout(t2);
    setUpdateProgress(false);
  }
}

document.getElementById("btn-sync-app").addEventListener("click", () => {
  if (appRestartPending) {
    triggerAppRestart();
  } else {
    runAppUpdateWithProgress();
  }
});
document.getElementById("btn-open-release").addEventListener("click", () => {
  const url = (lastUpdates && lastUpdates.app_release_url) || `${REPO_URL}/releases`;
  invoke("open_url", { url });
});
document.getElementById("btn-banner-restart").addEventListener("click", triggerAppRestart);
document.getElementById("btn-modal-restart").addEventListener("click", triggerAppRestart);
document.getElementById("btn-modal-restart-later").addEventListener("click", () => {
  document.getElementById("restart-dialog").close();
});
document.getElementById("btn-install-plugin").addEventListener("click", () => {
  if (lastStatus && lastStatus.has_pacman === false) {
    invoke("open_url", { url: "https://github.com/CaptSilver/wallpaper-engine-kde-plugin/releases" });
  } else {
    runAction("install_or_update_plugin", t("act_plugin_title"));
  }
});
document.getElementById("btn-sync-waywallen").addEventListener("click", () => {
  if (lastStatus && lastStatus.waywallen_installed) {
    runAction("update_waywallen", t("btn_update_waywallen"));
  } else if (lastStatus && lastStatus.has_flatpak === false) {
    invoke("open_url", { url: "https://github.com/waywallen/waywallen/releases" });
  } else {
    runAction("install_waywallen", t("btn_install_waywallen"));
  }
});

document.getElementById("switch-auto-gm").addEventListener("click", () =>
  runAction("set_auto_game_mode", t("act_auto_gm_title"), {
    enable: !(lastStatus && lastStatus.auto_game_mode_active),
  })
);
document.getElementById("switch-gm").addEventListener("click", () =>
  runAction("toggle_game_mode", t("act_gm_toggle_title"))
);
document.getElementById("switch-battery").addEventListener("click", () =>
  runAction("set_battery_mode", t("act_battery_title"), {
    enable: !(lastStatus && lastStatus.battery_mode_active),
  })
);
document.getElementById("switch-gp").addEventListener("click", () =>
  runAction("set_global_pause", t("act_gp_title"), {
    enable: !(lastStatus && lastStatus.global_pause_active),
  })
);
document.getElementById("switch-tray").addEventListener("click", () =>
  runAction("set_minimize_to_tray", t("act_tray_title"), {
    enable: !(lastStatus && lastStatus.minimize_to_tray),
  })
);
document.getElementById("switch-autocheck").addEventListener("click", () => {
  autoCheckEnabled = !autoCheckEnabled;
  try {
    localStorage.setItem("we_kde_auto_check", autoCheckEnabled ? "1" : "0");
  } catch (_) {}
  applySmartUI();
  if (autoCheckEnabled && !lastUpdates) {
    refreshUpdates(true);
  }
});

document.getElementById("btn-save-autogame").addEventListener("click", () => {
  const delay = Number(document.getElementById("sel-restore-delay").value) || 5;
  const rawExc = document.getElementById("inp-exceptions").value || "";
  const exceptions = rawExc.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean);
  const rawInc = (document.getElementById("inp-include") && document.getElementById("inp-include").value) || "";
  const includeProcesses = rawInc.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean);
  runAction("save_autogame_settings", t("btn_save_autogame"), {
    exceptions,
    includeProcesses,
    restoreDelaySec: delay,
  });
});

document.getElementById("slider-fps").addEventListener("input", (e) => {
  const snapped = snapFpsValue(Number(e.target.value) || 30);
  e.target.value = String(snapped);
  selectedFps = snapped;
  document.getElementById("val-fps-slider").textContent = `${selectedFps} FPS`;
});

let pendingPresetApply = null;

function evaluateHardwareRisk(fps, msaaOff) {
  if (!lastStatus) return null;
  const totalMb = lastStatus.vram_total_mb; // null on Intel/unknown iGPU
  const monitors = lastStatus.monitor_count || 1;
  const vendor = lastStatus.gpu_vendor || "GPU";
  const isHeavySetting = fps > 30 || !msaaOff;
  if (!isHeavySetting) return null;

  // High-VRAM GPUs (>= 12 GB) never get warned
  if (totalMb !== null && totalMb >= 11500) return null;

  const isLowVram = totalMb === null || totalMb <= 6500; // <= 6 GB or iGPU
  const isMidVramHeavy =
    totalMb !== null &&
    totalMb <= 8500 &&
    monitors >= 2 &&
    ((fps > 30 && !msaaOff) || fps >= 45);

  if (!isLowVram && !isMidVramHeavy) return null;

  const vramLabel = totalMb ? `${(totalMb / 1024).toFixed(1)} GB VRAM` : "iGPU / VRAM ≤ 4 GB";
  const monWord = monitors === 1 ? "monitor" : (lang === "en" ? "monitors" : "monitores");
  const summary = `${vendor} • ${vramLabel} • ${monitors} ${monWord}`;
  const settingStr = `${fps} FPS${msaaOff ? "" : " + MSAA ON"}`;

  let body;
  if (lang === "pt") {
    body = `Você escolheu ${settingStr}. No seu hardware (${vramLabel}, ${monitors} ${monWord}), essa configuração pode aumentar bastante o uso de VRAM ou causar travamentos/quedas do Plasma em cenas pesadas. Recomendamos até 30 FPS com MSAA desligado. Deseja aplicar mesmo assim?`;
  } else if (lang === "es") {
    body = `Elegiste ${settingStr}. En tu hardware (${vramLabel}, ${monitors} ${monWord}), esta configuración puede aumentar mucho el uso de VRAM o causar inestabilidad en Plasma con escenas pesadas. Recomendamos hasta 30 FPS con MSAA desactivado. ¿Aplicar de todos modos?`;
  } else {
    body = `You selected ${settingStr}. On your hardware (${vramLabel}, ${monitors} ${monWord}), this can significantly increase VRAM usage or cause Plasma instability on heavy scenes. We recommend up to 30 FPS with MSAA Off. Apply anyway?`;
  }
  return { summary, body };
}

const hwWarnDialog = document.getElementById("hw-warn-dialog");
document.getElementById("btn-hw-cancel").addEventListener("click", () => {
  pendingPresetApply = null;
  hwWarnDialog.close();
});
document.getElementById("btn-hw-confirm").addEventListener("click", () => {
  hwWarnDialog.close();
  if (pendingPresetApply) {
    const { fps, msaaOff } = pendingPresetApply;
    pendingPresetApply = null;
    runAction("apply_gamer_preset", t("btn_apply_preset"), { fps, msaaOff });
  }
});

document.getElementById("btn-apply-preset").addEventListener("click", () => {
  const msaaOff = document.getElementById("chk-msaa-off").checked;
  const risk = evaluateHardwareRisk(selectedFps, msaaOff);
  if (risk) {
    pendingPresetApply = { fps: selectedFps, msaaOff };
    document.getElementById("hw-warn-summary").textContent = risk.summary;
    document.getElementById("hw-warn-body").textContent = risk.body;
    hwWarnDialog.showModal();
    return;
  }
  runAction("apply_gamer_preset", t("btn_apply_preset"), { fps: selectedFps, msaaOff });
});

document.getElementById("btn-apply-recommended").addEventListener("click", () => {
  const rec = getRecommendedProfile(lastStatus);
  if (!rec) return;
  selectedFps = rec.recFps;
  document.getElementById("slider-fps").value = String(rec.recFps);
  document.getElementById("val-fps-slider").textContent = `${rec.recFps} FPS`;
  document.getElementById("chk-msaa-off").checked = true;
  runAction("apply_gamer_preset", t("btn_apply_recommended"), { fps: rec.recFps, msaaOff: true });
});

document.getElementById("btn-risk-details").addEventListener("click", () => {
  const panel = document.getElementById("risk-details-panel");
  const btn = document.getElementById("btn-risk-details");
  const willOpen = panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !willOpen);
  btn.textContent = willOpen ? t("btn_risk_details_hide") : t("btn_risk_details");
});

/* Visual VRAM Benchmark with step progress & Copy Result */
document.getElementById("btn-vram-bench").addEventListener("click", async () => {
  const btn = document.getElementById("btn-vram-bench");
  const prog = document.getElementById("bench-progress");
  const progFill = document.getElementById("bench-progress-fill");
  const stepLbl = document.getElementById("bench-step-label");

  const steps =
    lang === "pt"
      ? ["Medindo com wallpaper…", "Ligando Modo Jogo…", "Medindo VRAM em Modo Jogo…", "Restaurando wallpapers…"]
      : lang === "es"
        ? ["Midiendo con fondo…", "Activando Modo Juego…", "Midiendo en Modo Juego…", "Restaurando fondos…"]
        : ["Measuring with wallpaper…", "Enabling Game Mode…", "Measuring in Game Mode…", "Restoring wallpapers…"];

  setBusy(true);
  btn.textContent = t("btn_vram_bench_running");
  document.getElementById("bench-empty").classList.add("hidden");
  prog.classList.remove("hidden");
  stepLbl.textContent = steps[0];
  progFill.style.width = "18%";

  const t1 = setTimeout(() => { stepLbl.textContent = steps[1]; progFill.style.width = "45%"; }, 600);
  const t2 = setTimeout(() => { stepLbl.textContent = steps[2]; progFill.style.width = "75%"; }, 1400);
  const t3 = setTimeout(() => { stepLbl.textContent = steps[3]; progFill.style.width = "92%"; }, 2300);

  try {
    const res = await invoke("run_vram_benchmark");
    progFill.style.width = "100%";
    appendLog(`${res.ok ? "✓" : "✗"} ${actionMsg(res)}`, !res.ok);
    if (res.ok) {
      saveBenchHistory({
        at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        before_mb: res.before_mb,
        after_mb: res.after_mb,
        saved_mb: res.saved_mb,
      });
      renderBenchVisual(res);
    }
  } catch (err) {
    appendLog(`✗ ${err}`, true);
  } finally {
    clearTimeout(t1);
    clearTimeout(t2);
    clearTimeout(t3);
    prog.classList.add("hidden");
    btn.textContent = t("btn_vram_bench");
    setBusy(false);
    await refreshStatus();
  }
});

document.getElementById("btn-copy-bench").addEventListener("click", async () => {
  if (!lastBench) return;
  const btn = document.getElementById("btn-copy-bench");
  const gpuTxt = lastStatus && lastStatus.gpu_vendor ? lastStatus.gpu_vendor : "GPU";
  const totalGb = lastBench.total_mb ? ` (${(lastBench.total_mb / 1024).toFixed(0)} GB)` : "";
  const pctTxt = lastBench.pct_of_total_gpu !== null ? ` (${lastBench.pct_of_total_gpu}% of total VRAM)` : "";
  const ramLine =
    lastBench.ram_saved_mb && lastBench.ram_saved_mb >= 5
      ? `\n- Shell RAM freed: ${lastBench.ram_saved_mb} MB`
      : "";
  const text =
    `WallOff — VRAM Savings Benchmark (median of 3 readings)\n` +
    `- GPU: ${gpuTxt}${totalGb}\n` +
    `- With Wallpaper Engine: ${lastBench.before_mb} MB\n` +
    `- In Game Mode: ${lastBench.after_mb} MB\n` +
    `- Freed: ${lastBench.saved_mb} MB${pctTxt}${ramLine}`;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = t("btn_bench_copied");
    showToast(`✓ ${t("btn_bench_copied")}`);
    setTimeout(() => { btn.textContent = t("btn_copy_bench"); }, 2000);
  } catch (err) {
    appendLog(`✗ ${err}`, true);
  }
});

/* Maintenance & Uninstall Bindings */
document.getElementById("btn-lc-fix").addEventListener("click", () => runAction("apply_lc_numeric_fix", t("btn_apply_fix")));
document.getElementById("btn-lc-remove").addEventListener("click", () => runAction("remove_lc_numeric_fix", t("un_lc_title")));
document.getElementById("btn-install-gm").addEventListener("click", () => runAction("install_game_mode", t("btn_install_gm")));
document.getElementById("btn-uninstall-gm").addEventListener("click", () => runAction("uninstall_game_mode", t("un_gm_title")));
document.getElementById("btn-uninstall-repo").addEventListener("click", () => runAction("uninstall_repository", t("un_repo_title")));
document.getElementById("btn-uninstall-plugin").addEventListener("click", () => runAction("uninstall_plugin", t("btn_un_plugin")));
document.getElementById("btn-clear-cache").addEventListener("click", () => runAction("clear_cache_and_restart", t("btn_clear_cache")));
document.getElementById("btn-home-clear-cache").addEventListener("click", () => runAction("clear_cache_and_restart", t("btn_clear_cache")));

async function runCleanupAction(cmdName, label, feedbackElId, onSuccess = null) {
  setBusy(true);
  appendLog(`${label}...`);
  try {
    const res = await invoke(cmdName);
    const msg = actionMsg(res);
    appendLog(`${res.ok ? "✓" : "✗"} ${msg}`, !res.ok);
    showToast(`${res.ok ? "✓" : "✗"} ${msg}`, !res.ok);
    if (res.output) appendLog(res.output);
    const fb = document.getElementById(feedbackElId);
    if (fb) {
      fb.textContent = `${res.ok ? "✓" : "✗"} ${msg}`;
      fb.classList.remove("hidden");
    }
    if (res.ok && onSuccess) onSuccess();
  } catch (err) {
    appendLog(`✗ ${err}`, true);
  } finally {
    setBusy(false);
    await refreshStatus();
  }
}

document.getElementById("btn-clean-cache").addEventListener("click", () =>
  runCleanupAction("clear_safe_cache", t("btn_clean_cache"), "cleanup-feedback")
);
document.getElementById("btn-clean-temp").addEventListener("click", () =>
  runCleanupAction("clear_safe_temp", t("btn_clean_temp"), "cleanup-feedback")
);
document.getElementById("btn-clean-both").addEventListener("click", () =>
  runCleanupAction("clear_cache_and_temp", t("btn_clean_both"), "cleanup-feedback")
);
document.getElementById("btn-clear-gamer-cache").addEventListener("click", () =>
  runCleanupAction("clear_gamer_cache", t("btn_clear_gamer_cache"), "gamer-cleanup-feedback", () => {
    try {
      localStorage.removeItem("we_kde_bench_history");
    } catch (_) {}
    lastBench = null;
    document.getElementById("bench-result").classList.add("hidden");
    document.getElementById("btn-copy-bench").classList.add("hidden");
    document.getElementById("bench-history-box").classList.add("hidden");
    document.getElementById("bench-empty").classList.remove("hidden");
  })
);

document.getElementById("btn-auto-logs").addEventListener("click", () => {
  document.getElementById("log-details").open = true;
  runAction("get_autogame_logs", t("btn_auto_logs"));
});

document.getElementById("btn-copy-diag").addEventListener("click", async () => {
  const btn = document.getElementById("btn-copy-diag");
  try {
    const report = await invoke("generate_diagnostics");
    await navigator.clipboard.writeText(report);
    btn.textContent = t("btn_diag_copied");
    showToast(`✓ ${t("btn_diag_copied")}`);
    setTimeout(() => { btn.textContent = t("btn_copy_diag"); }, 2000);
  } catch (err) {
    appendLog(`✗ ${err}`, true);
  }
});

document.getElementById("btn-clear-log").addEventListener("click", () => {
  document.getElementById("log-output").textContent = t("log_ready");
});

/* Shortcut Recorder */
function stopShortcutRecording() {
  isRecordingShortcut = false;
  const btn = document.getElementById("btn-change-shortcut");
  btn.classList.remove("btn-recording");
  btn.textContent = t("btn_change_shortcut");
}

function keyEventToShortcut(e) {
  const ignore = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock"]);
  if (ignore.has(e.key)) return null;
  const parts = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Meta");
  let mainKey = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const isFn = /^F([1-9]|1[0-2])$/i.test(mainKey) || mainKey === "Pause";
  if (parts.length === 0 && !isFn) return null;
  parts.push(mainKey);
  return parts.join("+");
}

document.getElementById("btn-change-shortcut").addEventListener("click", () => {
  if (isRecordingShortcut) { stopShortcutRecording(); return; }
  isRecordingShortcut = true;
  const btn = document.getElementById("btn-change-shortcut");
  btn.classList.add("btn-recording");
  btn.textContent = t("btn_recording_shortcut");
});

window.addEventListener("keydown", (e) => {
  if (!isRecordingShortcut) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") { stopShortcutRecording(); return; }
  const combo = keyEventToShortcut(e);
  if (!combo) return;
  stopShortcutRecording();
  runAction("set_game_mode_shortcut", t("btn_change_shortcut"), { shortcut: combo });
}, true);

document.getElementById("btn-reset-shortcut").addEventListener("click", () => {
  stopShortcutRecording();
  runAction("set_game_mode_shortcut", t("btn_reset_shortcut"), { shortcut: "default" });
});

/* Uninstall All Modal */
const confirmDialog = document.getElementById("confirm-dialog");
document.getElementById("btn-uninstall-all").addEventListener("click", () => confirmDialog.showModal());
document.getElementById("btn-modal-cancel").addEventListener("click", () => confirmDialog.close());
document.getElementById("btn-modal-confirm").addEventListener("click", () => {
  confirmDialog.close();
  runAction("uninstall_all_safe", t("btn_uninstall_all"));
});

/* Init */
async function initApp() {
  try {
    const res = await fetch("i18n.json");
    if (res.ok) {
      I18N = await res.json();
    }
  } catch (err) {
    appendLog(`i18n load error: ${err}`, true);
  }
  applyLang();
  refreshStatus().then(() => {
    if (autoCheckEnabled) refreshUpdates(false);
  });
  setInterval(() => {
    if (!isBusy) refreshStatus();
  }, 4000);
  setInterval(() => {
    if (autoCheckEnabled) refreshUpdates(true);
  }, AUTO_CHECK_MS);
}

initApp();
