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
        : "Store availability is rolling out in the San Francisco Bay Area. The other platform will follow shortly.";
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
