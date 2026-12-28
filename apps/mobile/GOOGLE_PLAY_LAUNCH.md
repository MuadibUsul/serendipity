# Serendip — Google Play Store Production Launch Runbook (North America US & Canada)

This runbook covers the turnkey `.aab` Android App Bundle build, Google Play Console upload, Data Safety questionnaire answers, 18+ Dating policy compliance, and App Access reviewer instructions for **Serendip** (`app.serendip.android`).

---

## 1. Three-Command `.aab` Build & Google Play Upload

Run from `apps/mobile` (or from the repository root with `--workspace @serendipity/mobile`):

```bash
# 1. Authenticate with your Expo / EAS account (once per workstation)
npx eas-cli login

# 2. Build the signed production Android App Bundle (.aab) for Google Play
#    (auto-increments versionCode via remote EAS appVersionSource; points at https://api.meetserendip.com)
npm run android:play

# 3. Upload the signed .aab directly to Google Play Console (Internal Testing track)
npm run android:submit
```

> **Note — First-Time Play Console Upload**: Google Play requires the **very first** `.aab` for a brand-new `app.serendip.android` listing to be uploaded manually once in **Google Play Console -> Testing -> Internal testing -> Create new release** so Play App Signing initializes your upload certificate. All subsequent releases can run `npm run android:submit` (using a Google Cloud Service Account JSON key with _Release to testing tracks_ permission).
>
> For direct sideloading on physical Android QA phones without Play Store, build an `.apk` via:
>
> ```bash
> npm run android:apk
> ```

---

## 2. Android Manifest & Policy-Trap Hardening (Pre-Configured in `app.json`)

- **Package ID**: `app.serendip.android`
- **Adaptive Icon**: `./assets/adaptive-icon.png` (`1024×1024` 32-bit transparent foreground emblem centered inside Android's 66% circular safe zone) over neutral Gallery Ivory `#faf8f5` background.
- **Minimal Runtime Permissions**:
  - `android.permission.ACCESS_COARSE_LOCATION` — approximate neighborhood venue matching and venue check-in verification (foreground only).
- **Blocked Google Play Policy-Trap Permissions** (`android.blockedPermissions` in `app.json`):
  - `android.permission.RECORD_AUDIO` — **Blocked** (zero microphone or audio capture permissions; users connect their own AI via 1-line command or zero-PII JSON copy-paste).
  - `com.google.android.gms.permission.AD_ID` — **Blocked** (zero advertising SDKs, zero cross-app tracking; select _"No, my app does not use Advertising ID"_ in Play Console).
  - `android.permission.READ_MEDIA_IMAGES`, `android.permission.READ_MEDIA_VIDEO`, `android.permission.READ_MEDIA_AUDIO` — **Blocked** (prevents Google Play Photo & Video Permissions Policy rejection).
  - `android.permission.ACCESS_FINE_LOCATION` & `ACCESS_BACKGROUND_LOCATION` — **Blocked** (coarse foreground-only location).
  - `android.permission.READ_CONTACTS`, `WRITE_CONTACTS`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW` — **Blocked**.

---

## 3. Google Play Console — Data Safety Questionnaire Cheat Sheet

Use these exact answers in **Google Play Console -> Policy -> App content -> Data safety**:

### Step 1: Overview

- **Does your app collect or share any of the required user data types?** -> **Yes**
- **Is all of the user data collected by your app encrypted in transit?** -> **Yes** (HTTPS / TLS 1.3 enforced in production; cleartext HTTP rejected by `normalizeApiBaseUrl`).
- **Do you provide a way for users to request that their data be deleted?** -> **Yes**
  - **Delete account URL (Mandatory Web Account Deletion URL)**:
    `https://meetserendip.com/delete-account.html`
  - **In-app deletion path**: `Serendip -> ••• (Account) -> Privacy & data -> Delete account permanently` (immediately revokes all sessions and `sa_agent_*` tokens and queues full erasure).

### Step 2: Data Types Collected & Purpose

| Google Play Category    | Data Type                                                                                           | Collected? | Shared with 3rd Parties? | Optional / Required?                                                                | Purpose                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------- | ---------- | ------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Personal info**       | **Phone number**                                                                                    | **No**     | **No**                   | N/A _(100% passwordless AI connect, JSON paste & claim code; phone login disabled)_ | N/A                                                         |
| **Personal info**       | **Other info** _(anonymous dating preferences & 18+ verification status)_                           | **Yes**    | **No**                   | Required for matching                                                               | App functionality                                           |
| **Location**            | **Approximate location**                                                                            | **Yes**    | **No**                   | Optional _(city region can be selected or synced via AI)_                           | App functionality (neighborhood venue selection & check-in) |
| **Location**            | **Precise location**                                                                                | **No**     | **No**                   | N/A _(blocked in manifest)_                                                         | N/A                                                         |
| **Audio files**         | **Voice or sound recordings**                                                                       | **No**     | **No**                   | N/A _(`RECORD_AUDIO` blocked in manifest)_                                          | N/A                                                         |
| **Messages**            | **Other in-app messages** _(post-date mutual notes & contact cards)_                                | **Yes**    | **No**                   | Optional _(unlocked only after an in-person mutual yes)_                            | App functionality                                           |
| **Financial info**      | **Purchase history** _(Stripe Checkout order/refund status; card numbers handled solely by Stripe)_ | **Yes**    | **No**                   | Optional _(required only when reserving a paid venue spot)_                         | App functionality, Fraud prevention                         |
| **App activity**        | **App interactions** _(date invitation responses & 5-second post-date reflections)_                 | **Yes**    | **No**                   | Required for matching                                                               | App functionality & personalization                         |
| **Device or other IDs** | **Device or other IDs** _(push notification token)_                                                 | **Yes**    | **No**                   | Optional                                                                            | App functionality (date & refund alerts)                    |

> **Advertising ID declaration (`App content -> Advertising ID`)**: Select **No** (`com.google.android.gms.permission.AD_ID` is explicitly stripped from the merged AndroidManifest).

---

## 4. Target Audience, Dating Policy & IARC Content Rating

1. **Target Audience and Content (`App content -> Target audience and content`)**:
   - **Target age group**: Check **`18 and over` ONLY** (NEVER select `13-15` or `16-17` — Google Play strictly forbids dating apps from targeting minors).
   - **Could your store listing unintentionally appeal to children?** -> **No**.
2. **Content Rating (IARC Questionnaire)**:
   - **Category**: _Social Networking, Forums, Blogs, Info Sharing, or Dating Service_.
   - **Does the app allow users to interact or exchange information with other users?** -> **Yes** (only after an in-person venue check-in and mutual opt-in; zero public user directory, zero unsolicited DMs, zero user-uploaded image sharing).
   - **Does the app share the user's current physical location with other users?** -> **No** (both parties meet at vetted public bookshops/cafes during daytime/early-evening hours `10:00–21:30`).
   - **In-app reporting & blocking**: Built into `••• Account -> Report an issue` and `Connections -> Block or report`.

---

## 5. App Access — Google Play Reviewer Test Instructions

Paste the following into **Google Play Console -> App content -> App access -> All or some functionality is restricted**:

- **Instruction Name**: `Reviewer Demo Access (Passwordless AI JSON Paste or Claim Code)`
- **Option A — Instant Zero-PII JSON Paste (Works Immediately, Zero Account Needed)**:
  1. Launch **Serendip** and tap **`Other ways to connect`**.
  2. Tap **`Paste from ChatGPT or Claude`**.
  3. Paste the sample JSON: `{"city":"US_SV","gender":"woman","seeking":["man"],"birth_year":1996,"goal":"long_term","availability":[{"day":"sat","from":"14:00","to":"18:00"}]}` and tap **`Connect & continue`**.
- **Option B — Instant 6-Character Claim Code**:
  1. Launch **Serendip** and tap **`Other ways to connect`**.
  2. Tap **`Enter claim code`**.
  3. Enter reviewer claim code: `<PROVISIONED_6_CHAR_CLAIM_CODE>` (minted via `POST https://api.meetserendip.com/v1/agent/register`) and tap **`Claim & continue`**.
