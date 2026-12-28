// @vitest-environment jsdom
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const WEBSITE_DIR = resolve(import.meta.dirname, "../../../website");
const HTML_PAGES = [
  "index.html",
  "privacy.html",
  "terms.html",
  "support.html",
  "delete-account.html",
] as const;

describe("website/ production readiness & CSP/SEO/RFC standards compliance", () => {
  it("contains all required public pages, sitemap, webmanifest, security.txt, and robots.txt without stray zip archives", () => {
    for (const page of HTML_PAGES) {
      expect(existsSync(resolve(WEBSITE_DIR, page))).toBe(true);
    }
    expect(existsSync(resolve(WEBSITE_DIR, "styles.css"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "main.js"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "site-config.js"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "robots.txt"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "sitemap.xml"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "manifest.webmanifest"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, ".well-known/security.txt"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "assets/favicon.svg"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "assets/og-serendip.png"))).toBe(true);
    expect(existsSync(resolve(WEBSITE_DIR, "serendip-landing-deploy.zip"))).toBe(false);

    const robots = readFileSync(resolve(WEBSITE_DIR, "robots.txt"), "utf8");
    expect(robots).toContain("Sitemap: https://meetserendip.com/sitemap.xml");

    const sitemap = readFileSync(resolve(WEBSITE_DIR, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("https://meetserendip.com/");
    expect(sitemap).toContain("https://meetserendip.com/privacy.html");
    expect(sitemap).toContain("https://meetserendip.com/terms.html");
    expect(sitemap).toContain("https://meetserendip.com/support.html");
    expect(sitemap).toContain("https://meetserendip.com/delete-account.html");

    const manifestRaw = readFileSync(resolve(WEBSITE_DIR, "manifest.webmanifest"), "utf8");
    const manifest = JSON.parse(manifestRaw) as Record<string, unknown>;
    expect(manifest["name"]).toBeTruthy();
    expect(manifest["short_name"]).toBe("Serendip");
    expect(manifest["theme_color"]).toBe("#faf8f5");
    expect(manifest["background_color"]).toBe("#faf8f5");

    const securityTxt = readFileSync(resolve(WEBSITE_DIR, ".well-known/security.txt"), "utf8");
    expect(securityTxt).toContain("Contact: mailto:security@meetserendip.com");
    expect(securityTxt).toContain("Expires:");
    expect(securityTxt).toContain("Canonical: https://meetserendip.com/.well-known/security.txt");

    const css = readFileSync(resolve(WEBSITE_DIR, "styles.css"), "utf8");
    expect(css).toContain("@media print");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css.toLowerCase()).not.toContain("#fff7f8");
    expect(css.toLowerCase()).not.toContain("voice-orb");

    const indexHtml = readFileSync(resolve(WEBSITE_DIR, "index.html"), "utf8");
    expect(indexHtml).toContain("Let your AI introduce you.");
    expect(indexHtml).toContain("It already knows you.");
    expect(indexHtml).toContain("One Living Card");
    expect(indexHtml).toContain("10:00–21:30");
    expect(indexHtml).toContain("3-round");
    expect(indexHtml).toContain("Books Inc. Palo Alto");
    expect(indexHtml).toContain("Do androids dream of electric sheep?");
    expect(indexHtml).toContain("Only on rainy nights in Palo Alto.");
    for (const aura of [
      "Coastal Mist",
      "Alpine Sage",
      "Warm Linen",
      "Dusk Iris",
      "Fjord Teal",
      "Terracotta Clay",
      "Rose Quartz",
      "Moonlit Graphite",
    ]) {
      expect(indexHtml).toContain(aura);
    }
    expect(indexHtml).toContain("./delete-account.html");
    expect(indexHtml.toLowerCase()).not.toContain("voice-orb");

    const privacyHtml = readFileSync(resolve(WEBSITE_DIR, "privacy.html"), "utf8");
    expect(privacyHtml).toContain("ChatGPT / Claude");
    expect(privacyHtml).toContain("Sovereignty");
    expect(privacyHtml).toContain("RECORD_AUDIO");
    expect(privacyHtml).toContain("agent_memories");
    expect(privacyHtml).toContain("preference_posteriors");
    expect(privacyHtml).toContain("./delete-account.html");

    const supportHtml = readFileSync(resolve(WEBSITE_DIR, "support.html"), "utf8");
    expect(supportHtml).toContain("./delete-account.html");

    const deleteAccountHtml = readFileSync(resolve(WEBSITE_DIR, "delete-account.html"), "utf8");
    expect(deleteAccountHtml).toContain("Option A");
    expect(deleteAccountHtml).toContain("Option B");
    expect(deleteAccountHtml).toContain("privacy@meetserendip.com");
    expect(deleteAccountHtml).toContain("app.users");
    expect(deleteAccountHtml).toContain("profile_versions");
    expect(deleteAccountHtml).toContain("agent_memories");
    expect(deleteAccountHtml).toContain("preference_posteriors");
    expect(deleteAccountHtml).toContain("sa_agent_");
  });

  it.each(HTML_PAGES)(
    "%s has complete SEO/OpenGraph/manifest/JSON-LD tags, zero inline styles or executable inline scripts, and safe links",
    (pageName) => {
      const html = readFileSync(resolve(WEBSITE_DIR, pageName), "utf8");
      const doc = new DOMParser().parseFromString(html, "text/html");

      expect(doc.querySelector("title")?.textContent.trim()).toBeTruthy();
      expect(doc.querySelector('meta[name="theme-color"]')?.getAttribute("content")).toBe(
        "#faf8f5",
      );
      expect(html.toLowerCase()).not.toContain("#fff7f8");
      expect(doc.querySelector('meta[name="description"]')?.getAttribute("content")).toBeTruthy();
      expect(doc.querySelector('meta[property="og:title"]')?.getAttribute("content")).toBeTruthy();
      expect(
        doc.querySelector('meta[property="og:description"]')?.getAttribute("content"),
      ).toBeTruthy();
      expect(doc.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe(
        "/assets/og-serendip.png",
      );
      expect(doc.querySelector('meta[name="twitter:card"]')?.getAttribute("content")).toBe(
        "summary_large_image",
      );
      expect(doc.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe(
        "/assets/favicon.svg",
      );
      expect(doc.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
        "/manifest.webmanifest",
      );
      expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toMatch(
        /^https:\/\/meetserendip\.com\//,
      );

      // Strict CSP hygiene: zero inline <style> blocks, zero inline style="", zero executable inline <script>
      expect(doc.querySelectorAll("style")).toHaveLength(0);
      expect(doc.querySelectorAll("[style]")).toHaveLength(0);
      let jsonLdCount = 0;
      doc.querySelectorAll("script").forEach((script) => {
        const scriptType = script.getAttribute("type");
        if (scriptType === "application/ld+json") {
          jsonLdCount += 1;
          const parsed = JSON.parse(script.textContent) as Record<string, unknown>;
          expect(parsed["@context"]).toBe("https://schema.org");
        } else {
          expect(script.getAttribute("src")).toBeTruthy();
          expect(script.textContent.trim()).toBe("");
        }
      });
      expect(jsonLdCount).toBeGreaterThanOrEqual(1);

      // Accessibility: skip link, single <h1>, and <main id="main">
      expect(doc.querySelector('a.skip-link[href="#main"]')).not.toBeNull();
      expect(doc.querySelector("main#main")).not.toBeNull();
      expect(doc.querySelectorAll("h1")).toHaveLength(1);

      // Security & link integrity
      doc.querySelectorAll("a[href]").forEach((anchor) => {
        const href = anchor.getAttribute("href") ?? "";
        expect(href).not.toMatch(/127\.0\.0\.1|localhost|example\.com/i);
        if (anchor.getAttribute("target") === "_blank") {
          const rel = anchor.getAttribute("rel") ?? "";
          expect(rel).toContain("noopener");
          expect(rel).toContain("noreferrer");
        }
        if (href.startsWith("./")) {
          const targetFile = href.slice(2).split("#")[0] ?? "";
          if (targetFile !== "") {
            expect(existsSync(resolve(WEBSITE_DIR, targetFile))).toBe(true);
          }
        }
      });
    },
  );

  it("enforces 100% pure English strings across apps/admin and public website HTML pages", () => {
    const cjkPattern = /[\u4e00-\u9fff]/u;
    for (const page of HTML_PAGES) {
      const html = readFileSync(resolve(WEBSITE_DIR, page), "utf8");
      expect(cjkPattern.test(html)).toBe(false);
    }
    const adminIndex = readFileSync(resolve(import.meta.dirname, "../index.html"), "utf8");
    expect(cjkPattern.test(adminIndex)).toBe(false);
    for (const entry of readdirSync(import.meta.dirname)) {
      const content = readFileSync(resolve(import.meta.dirname, entry), "utf8");
      expect(cjkPattern.test(content)).toBe(false);
    }
  });
});
