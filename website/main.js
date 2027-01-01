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

  // Interactive 8 Personal Aura tint selector on the floating hero phone (CSP-clean class switching)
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

  // Cold-start Founding Saturday & iOS Waitlist submission (with ?ref= channel attribution)
  const waitlistForm = document.getElementById("waitlist-form");
  if (waitlistForm instanceof HTMLFormElement) {
    const emailInput = document.getElementById("waitlist-email");
    const platformSelect = document.getElementById("waitlist-platform");
    const regionSelect = document.getElementById("waitlist-region");
    const submitBtn = document.getElementById("waitlist-submit");
    const statusEl = document.getElementById("waitlist-status");
    const rawRef = new URLSearchParams(window.location.search).get("ref") || "direct";
    const safeRef = /^[a-z0-9_-]{1,40}$/i.test(rawRef.trim())
      ? rawRef.trim().toLowerCase()
      : "direct";
    const apiBase =
      typeof config.apiUrl === "string" && config.apiUrl.startsWith("https://")
        ? config.apiUrl.replace(/\/+$/, "")
        : "https://api.meetserendip.com";

    const setStatus = (msg, isError) => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      statusEl.classList.toggle("is-error", Boolean(isError));
    };

    waitlistForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!(emailInput instanceof HTMLInputElement)) return;
      const email = emailInput.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        setStatus("Please enter a valid email address.", true);
        emailInput.focus();
        return;
      }
      const platform =
        platformSelect instanceof HTMLSelectElement ? platformSelect.value : "ios";
      const region =
        regionSelect instanceof HTMLSelectElement ? regionSelect.value : "US_SV";

      if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = true;
      setStatus("Saving your spot…", false);
      try {
        const res = await fetch(`${apiBase}/v1/waitlist`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            platform,
            region,
            referral_source: safeRef,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setStatus(
            typeof data.detail === "string"
              ? data.detail
              : "Could not save right now. Please try again in a moment.",
            true,
          );
          return;
        }
        emailInput.value = "";
        setStatus(
          data.status === "updated"
            ? "You're already on the list—preferences updated. See you at Founding Saturday!"
            : "You're in! We'll email your invite as soon as your city's Founding Saturday opens.",
          false,
        );
      } catch {
        setStatus("Network error—please check your connection and try again.", true);
      } finally {
        if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = false;
      }
    });
  }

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
