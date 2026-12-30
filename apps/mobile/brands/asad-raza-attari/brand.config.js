/**
 * brand.config.js — the ONLY file that differs between family naat repos.
 *
 * Every value here is brand-specific (app identity, Appwrite project, Sentry,
 * EAS project, static export repo). All other source files must be identical
 * across the family and are kept in sync by scripts/sync-family.sh.
 *
 * Everything in this file is consumed by:
 *   - apps/mobile/app.config.js        (app name, slug, package, scheme)
 *   - apps/mobile/config/appwrite.ts   (Appwrite project + static fallback)
 */

module.exports = {
  // ── App identity ──────────────────────────────────────────────────────────
  app: {
    name: "Asad Raza Attari",
    slug: "asad-raza-attari",
    scheme: "asadrazaattari",
    packageId: "com.asadattari", // production package
    packageIdDev: "com.asadattari.dev",
    packageIdPreview: "com.asadattari.preview",
    versionCode: 1,
    adaptiveIconBackgroundColor: "#160B3A",
    adaptiveIconForegroundImage: "./assets/android-launcher-icons/adaptive-foreground.png",
    preserveAndroidLauncherIcons: true,
    // Deep-link host for universal links (used in intent filters + associatedDomains)
    applinksHost: "asadrazaattari.expo.app",
  },

  privacy: {
    policyUrl: "https://sahilhasnain.github.io/naat-collection/privacy/asad-raza-attari/",
    contactEmail: "mdsahil1631@gmail.com",
  },

  // ── Appwrite project ──────────────────────────────────────────────────────
  appwrite: {
    endpoint: "http://localhost/v1",
    projectId: "6b34fb150018a8153080",
    databaseId: "695bba86001b50478ed4",
    naatsCollectionId: "695bc8e70038db72df5b",
    channelsCollectionId: "channels",
    audioCacheCollectionId: "695e43b700281bb0cc99",
    liveRadioCollectionId: "live_radio",
    semanticSearchFunctionUrl: "https://69a8e9000021d2eaafd9.sgp.appwrite.run",
  },

  auth: {
    googleWebClientId: "54913434337-226cbfet04pjn52fbgqulf6s83c2pggt.apps.googleusercontent.com",
  },

  // ── Public brand links (shown on the profile screen) ──────────────────────
  links: {
    youtube: "https://www.youtube.com/channel/UCAIB0Id_09CjJuzm8pwoo6w",
    website: "https://www.youtube.com/channel/UCAIB0Id_09CjJuzm8pwoo6w",
  },

  // ── Static export fallback (raw GitHub / jsDelivr) ────────────────────────
  static: {
    // Used when Appwrite reads are rate-limited or unavailable.
    naatsUrl: "https://raw.githubusercontent.com/sahilhasnain/naat-collection/main/static-exports/asad-raza-attari/naats-export.json",
    channelsUrl: "https://raw.githubusercontent.com/sahilhasnain/naat-collection/main/static-exports/asad-raza-attari/channels-export.json",
    // In-app announcement banner source (served from this repo's static-exports).
    appMessageUrl: "https://raw.githubusercontent.com/sahilhasnain/naat-collection/main/static-exports/asad-raza-attari/app-message.json",
  },

  // ── Sentry ────────────────────────────────────────────────────────────────
  sentry: {
    enabled: false, // Enable after a dedicated Sentry project is provisioned.
    org: "sahil-hasnain",
    project: "ubaid-raza-naats",
    dsn: "",
  },

  features: {
    useSemanticSearch: false,
    disableSearchSuggestions: true,
    showPureFilter: false,
    showTeenageFilter: false,
    showVoiceTransform: false,
    showAudioFilter: true,
    showProfileTab: false,
    showBrandLinks: false,
  },

  // ── EAS ───────────────────────────────────────────────────────────────────
  eas: {
    projectId: "f5025967-41a5-4d6d-b430-c89bada9c40b",
  },
};
