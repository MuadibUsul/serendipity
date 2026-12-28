(() => {
  "use strict";

  const menuButton = document.querySelector(".menu-toggle");
  const navigation = document.querySelector("#main-nav");
  if (menuButton && navigation) {
    const closeMenu = () => {
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.setAttribute("aria-label", "Open navigation");
      navigation.classList.remove("is-open");
    };
    menuButton.addEventListener("click", () => {
      const willOpen = menuButton.getAttribute("aria-expanded") !== "true";
      menuButton.setAttribute("aria-expanded", String(willOpen));
      menuButton.setAttribute("aria-label", willOpen ? "Close navigation" : "Open navigation");
      navigation.classList.toggle("is-open", willOpen);
    });
    navigation.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", closeMenu);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeMenu();
    });
    document.addEventListener("click", (event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !navigation.contains(target) &&
        !menuButton.contains(target)
      ) {
        closeMenu();
      }
    });
  }

  // One-click copy for the 1-line personal AI onboarding command
  const copyBtn = document.getElementById("copy-skill-btn");
  const cmdEl = document.getElementById("agent-skill-cmd");
  if (copyBtn && cmdEl) {
    copyBtn.addEventListener("click", () => {
      const text = (cmdEl.textContent || "").trim();
      if (!text || !navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        return;
      }
      navigator.clipboard
        .writeText(text)
        .then(() => {
          copyBtn.textContent = "Copied";
          window.setTimeout(() => {
            copyBtn.textContent = "Copy line";
          }, 2200);
        })
        .catch(() => undefined);
    });
  }

  // Interactive 3-Stage One Living Card tabs (CSP-clean class switching, zero inline styles)
  const stageTabs = [...document.querySelectorAll("[data-stage-target]")];
  const stagePanels = [...document.querySelectorAll("[data-stage-panel]")];
  if (stageTabs.length > 0 && stagePanels.length > 0) {
    const activateStage = (stageId) => {
      for (const tab of stageTabs) {
        const active = tab.getAttribute("data-stage-target") === stageId;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
      }
      for (const panel of stagePanels) {
        const active = panel.getAttribute("data-stage-panel") === stageId;
        panel.classList.toggle("is-active", active);
      }
    };
    for (const tab of stageTabs) {
      tab.addEventListener("click", () => {
        const target = tab.getAttribute("data-stage-target");
        if (target) activateStage(target);
      });
    }
  }

  // Interactive 8 Personal Aura preview selector (CSP-clean class switching, zero inline styles)
  const AURA_CLASS_IDS = [
    "coastal_mist",
    "alpine_sage",
    "warm_linen",
    "dusk_iris",
    "fjord_teal",
    "terracotta_clay",
    "rose_quartz",
    "moonlit_graphite",
  ];
  const auraButtons = [...document.querySelectorAll("[data-aura-select]")];
  const phoneScreen = document.getElementById("preview-phone-screen");
  const auraLabel = document.getElementById("preview-aura-label");
  if (auraButtons.length > 0 && phoneScreen) {
    for (const btn of auraButtons) {
      btn.addEventListener("click", () => {
        const auraId = btn.getAttribute("data-aura-select");
        const title = btn.getAttribute("data-aura-title");
        if (!auraId || !AURA_CLASS_IDS.includes(auraId)) return;
        for (const item of auraButtons) {
          item.classList.toggle("is-selected", item === btn);
        }
        for (const id of AURA_CLASS_IDS) {
          phoneScreen.classList.toggle(`aura--${id}`, id === auraId);
        }
        if (auraLabel && title) {
          auraLabel.textContent = title;
        }
      });
    }
  }

  const ALLOWED_STORE_HOSTS = new Set([
    "apps.apple.com",
    "testflight.apple.com",
    "play.google.com",
  ]);

  const safeStoreUrl = (url) => {
    if (typeof url !== "string" || !url.trim()) return null;
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== "https:") return null;
      if (parsed.username !== "" || parsed.password !== "") return null;
      if (!ALLOWED_STORE_HOSTS.has(parsed.hostname.toLowerCase())) return null;
      return parsed.href;
    } catch {
      return null;
    }
  };

  const config = window.SERENDIP_SITE || {};
  const stores = [
    {
      elementId: "ios-link",
      statusId: "ios-status",
      url: config.iosUrl,
      liveLabel: "DOWNLOAD ON THE",
    },
    {
      elementId: "android-link",
      statusId: "android-status",
      url: config.androidUrl,
      liveLabel: "GET IT ON",
    },
  ];

  let activeStores = 0;
  for (const store of stores) {
    const link = document.getElementById(store.elementId);
    const status = document.getElementById(store.statusId);
    const url = safeStoreUrl(store.url);
    if (!link) continue;
    if (url) {
      link.setAttribute("href", url);
      link.removeAttribute("aria-disabled");
      link.removeAttribute("tabindex");
      link.classList.remove("is-unavailable");
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
      if (status) status.textContent = store.liveLabel;
      activeStores++;
    } else {
      link.addEventListener("click", (event) => {
        event.preventDefault();
      });
      link.setAttribute("aria-disabled", "true");
      link.setAttribute("tabindex", "-1");
      link.classList.add("is-unavailable");
    }
  }

  const storeNote = document.getElementById("store-note");
  if (storeNote && activeStores > 0) {
    storeNote.textContent =
      activeStores === 2
        ? "Official store links. Availability depends on your region and 18+ eligibility."
        : "Store availability is rolling out across Silicon Valley and San Francisco. The other platform will follow shortly.";
  }

  const year = document.getElementById("copyright-year");
  if (year) year.textContent = String(new Date().getFullYear());

  const items = [...document.querySelectorAll(".reveal")];
  if (
    "IntersectionObserver" in window &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { rootMargin: "0px 0px -30px 0px", threshold: 0.08 },
    );
    items.forEach((element) => {
      observer.observe(element);
    });
  } else {
    items.forEach((element) => {
      element.classList.add("is-visible");
    });
  }
})();
