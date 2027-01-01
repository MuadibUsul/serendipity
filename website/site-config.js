/**
 * Deployment-controlled public website configuration.
 * Populate `iosUrl` and `androidUrl` ONLY with verified official HTTPS store URLs
 * (e.g. https://apps.apple.com/... or https://play.google.com/...).
 * Empty values render honest phased-launch store controls with zero fake downloads.
 */
window.SERENDIP_SITE = Object.freeze({
  iosUrl: "",
  androidUrl: "",
  apiUrl: "https://api.meetserendip.com",
  supportEmail: "support@meetserendip.com",
  privacyEmail: "privacy@meetserendip.com",
});
