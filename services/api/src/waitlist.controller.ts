import { Body, Controller, Header, HttpCode, Inject, Post } from "@nestjs/common";
import { WAITLIST_PLATFORMS } from "@serendipity/db/waitlist";
import type { WaitlistPlatform, WaitlistRepository } from "@serendipity/db/waitlist";

import { isPlainObject, ownField } from "./body.js";
import { ApiError } from "./errors.js";
import { CLOCK, WAITLIST_REPO } from "./tokens.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_WAITLIST_REGIONS = new Set([
  "US_SV",
  "US_SF",
  "US_NYC",
  "US_SEA",
  "US_BOS",
  "US_LA",
  "CA_TOR",
  "CA_VAN",
  "OTHER",
]);
const SOURCE_RE = /^[a-z0-9_-]{1,40}$/;

@Controller("v1/waitlist")
export class WaitlistController {
  constructor(
    @Inject(WAITLIST_REPO) private readonly waitlist: WaitlistRepository,
    @Inject(CLOCK) private readonly clock: () => Date,
  ) {}

  @Post()
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async join(@Body() body: unknown) {
    if (!isPlainObject(body)) {
      throw new ApiError("invalid_request", "Provide a JSON object with email.");
    }
    const rawEmail = ownField(body, "email");
    const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
    if (email.length < 5 || email.length > 254 || !EMAIL_RE.test(email)) {
      throw new ApiError("invalid_request", "Please enter a valid email address.");
    }

    const rawPlatform = ownField(body, "platform");
    const platformCandidate =
      typeof rawPlatform === "string" ? rawPlatform.trim().toLowerCase() : "ios";
    if (!(WAITLIST_PLATFORMS as readonly string[]).includes(platformCandidate)) {
      throw new ApiError("invalid_request", "platform must be ios, android, or both.");
    }
    const platform = platformCandidate as WaitlistPlatform;

    const rawRegion = ownField(body, "region");
    const regionCandidate =
      typeof rawRegion === "string" ? rawRegion.trim().toUpperCase() : "US_SV";
    const region = VALID_WAITLIST_REGIONS.has(regionCandidate) ? regionCandidate : "OTHER";

    const rawSource = ownField(body, "referral_source") ?? ownField(body, "source");
    const sourceCandidate =
      typeof rawSource === "string" ? rawSource.trim().toLowerCase().slice(0, 40) : "direct";
    const referralSource = SOURCE_RE.test(sourceCandidate) ? sourceCandidate : "direct";

    const res = await this.waitlist.join({
      email,
      platform,
      region,
      referralSource,
      now: this.clock(),
    });

    return {
      ok: true as const,
      status: res.status,
      region,
      platform,
      region_count: res.regionCount,
    };
  }
}
