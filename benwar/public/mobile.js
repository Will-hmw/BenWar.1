// Confort sur téléphone et tablette : plein écran, écran qui reste allumé pendant un match.
// Ce fichier est indépendant du jeu : il observe seulement la classe « playing » du <body>.
(function () {
  const root = document.documentElement;

  // Les anciens Safari utilisent le préfixe « webkit ». iPhone Safari n'a PAS cette API du tout.
  const requestFull = root.requestFullscreen || root.webkitRequestFullscreen;
  const exitFull = document.exitFullscreen || document.webkitExitFullscreen;
  const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

  // ---------- Bouton plein écran ----------
  const btn = document.getElementById("btnFullscreen");
  if (btn && requestFull && exitFull) {
    btn.hidden = false; // sans l'API, le bouton reste caché : il ne servirait à rien

    const refresh = () => {
      btn.textContent = isFull() ? "Réduire" : "Plein écran";
      // En sortant du plein écran, on libère aussi l'orientation
      if (!isFull() && screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch {}
      }
    };
    document.addEventListener("fullscreenchange", refresh);
    document.addEventListener("webkitfullscreenchange", refresh);

    btn.addEventListener("click", async () => {
      try {
        if (isFull()) {
          await exitFull.call(document);
        } else {
          await requestFull.call(root);
          // Paysage : seulement possible en plein écran, et seulement sur Android (Chrome)
          if (screen.orientation && screen.orientation.lock) {
            await screen.orientation.lock("landscape").catch(() => {});
          }
        }
      } catch {
        // Le navigateur a refusé (iframe, réglage...) : ce n'est pas grave, le jeu marche sans
      }
    });
    refresh();
  }

  // ---------- Écran toujours allumé pendant un match ----------
  // Sans ça, le téléphone s'éteint après 30 s sans toucher l'écran : les doigts sont sur les joysticks,
  // mais l'écran, lui, ne « voit » aucun appui sur ses boutons.
  let sentinel = null;

  async function keepAwake() {
    if (!("wakeLock" in navigator) || sentinel) return;
    try {
      sentinel = await navigator.wakeLock.request("screen");
      sentinel.addEventListener("release", () => { sentinel = null; });
    } catch {
      sentinel = null; // refusé (économie d'énergie...) : on joue sans
    }
  }

  function allowSleep() {
    if (!sentinel) return;
    const s = sentinel;
    sentinel = null;
    s.release().catch(() => {});
  }

  const playing = () => document.body.classList.contains("playing");

  new MutationObserver(() => (playing() ? keepAwake() : allowSleep()))
    .observe(document.body, { attributes: true, attributeFilter: ["class"] });

  // Le navigateur reprend le verrou quand l'onglet passe en arrière-plan : on le redemande au retour
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && playing()) keepAwake();
  });
})();
