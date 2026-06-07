const path = require("path");

function requireEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

function parseNumber(name, fallback) {
  const raw = process.env[name];
  if (!raw || !raw.trim()) {
    return fallback;
  }

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid numeric environment variable: ${name}`);
  }
  return value;
}

function parseList(name, fallback) {
  const raw = process.env[name];
  const source = raw && raw.trim() ? raw : fallback;
  return source
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function loadConfig() {
  const botToken = requireEnv("BOT_TOKEN");
  const allowedUserIds = parseList("ALLOWED_USER_IDS", "")
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);

  if (allowedUserIds.length === 0) {
    throw new Error("ALLOWED_USER_IDS must include at least one valid Telegram user ID.");
  }

  const defaultPlatform = (process.env.DEFAULT_PLATFORM || "kuwo").trim() || "kuwo";
  const searchPlatforms = parseList("SEARCH_PLATFORMS", defaultPlatform);
  const searchResultLimit = parseNumber("SEARCH_RESULT_LIMIT", 6);
  const requestTimeoutMs = parseNumber("REQUEST_TIMEOUT_MS", 30000);
  const telegramProxyUrl = (process.env.TELEGRAM_PROXY_URL || "").trim();
  const downloadDirRaw = (process.env.DOWNLOAD_DIR || "").trim();
  const downloadDir = downloadDirRaw ? path.resolve(downloadDirRaw) : "";

  return {
    botToken,
    allowedUserIds: new Set(allowedUserIds),
    telegramProxyUrl,
    downloadDir,
    defaultPlatform,
    searchPlatforms,
    searchResultLimit,
    requestTimeoutMs,
  };
}

module.exports = {
  loadConfig,
};
