const crypto = require("crypto");
const { HttpsProxyAgent } = require("https-proxy-agent");
const { Markup, Telegraf } = require("telegraf");

const { MusicClient } = require("./music-client");
const { escapeHtml, formatDuration, formatQuality, formatQualityTag, truncate } = require("./utils");

class SearchSessionStore {
  constructor() {
    this.ttlMs = 30 * 60 * 1000;
    this.sessions = new Map();
  }

  cleanup() {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (session.expiresAt <= now) {
        this.sessions.delete(id);
      }
    }
  }

  create(chatId, query, tracks) {
    this.cleanup();
    const id = crypto.randomBytes(6).toString("hex");
    this.sessions.set(id, {
      chatId,
      query,
      tracks,
      expiresAt: Date.now() + this.ttlMs,
    });
    return id;
  }

  get(chatId, id) {
    this.cleanup();
    const session = this.sessions.get(id);
    if (!session || session.chatId !== chatId) {
      return null;
    }
    return session;
  }
}

function createBot(config) {
  const searchResultsPerPage = 5;
  const telegramOptions = {};
  if (config.telegramProxyUrl) {
    telegramOptions.agent = new HttpsProxyAgent(config.telegramProxyUrl);
  }

  const bot = new Telegraf(config.botToken, {
    telegram: telegramOptions,
  });
  const musicClient = new MusicClient(config);
  const store = new SearchSessionStore();

  function getActor(ctx) {
    return {
      chatId: ctx.chat?.id ?? "unknown",
      userId: ctx.from?.id ?? "unknown",
      username: ctx.from?.username || "",
    };
  }

  function logEvent(level, message, meta = {}) {
    const payload = {
      time: new Date().toISOString(),
      level,
      message,
      ...meta,
    };
    const line = JSON.stringify(payload);
    if (level === "error") {
      console.error(line);
      return;
    }
    console.log(line);
  }

  function logError(message, error, meta = {}) {
    logEvent("error", message, {
      ...meta,
      error: error?.message || String(error),
    });
  }

  function isAuthorized(ctx) {
    return config.allowedUserIds.has(ctx.from?.id);
  }

  async function ensureAuthorized(ctx) {
    if (isAuthorized(ctx)) {
      return true;
    }

    const actor = getActor(ctx);
    logEvent("warn", "Unauthorized access attempt.", actor);

    if (ctx.answerCbQuery) {
      await ctx.answerCbQuery("Unauthorized.", { show_alert: true });
    } else {
      await ctx.reply("Unauthorized.");
    }
    return false;
  }

  function getSearchPageCount(tracks) {
    return Math.max(1, Math.ceil(tracks.length / searchResultsPerPage));
  }

  function normalizeSearchPage(tracks, page) {
    const pageCount = getSearchPageCount(tracks);
    const normalizedPage = Number.isFinite(page) ? page : 0;
    return Math.min(Math.max(0, normalizedPage), pageCount - 1);
  }

  function buildSearchMessage(query, tracks, page = 0) {
    const currentPage = normalizeSearchPage(tracks, page);
    const startIndex = currentPage * searchResultsPerPage;
    const pageTracks = tracks.slice(startIndex, startIndex + searchResultsPerPage);
    const pageCount = getSearchPageCount(tracks);
    const lines = [
      "<b>Search Results</b>",
      `Keyword: <code>${escapeHtml(query)}</code>`,
      `Page: ${currentPage + 1}/${pageCount}`,
      "",
    ];

    pageTracks.forEach((track, pageIndex) => {
      const index = startIndex + pageIndex;
      const qualityTags = track.qualities.map((quality) => formatQualityTag(quality)).join(" | ");
      lines.push(`${index + 1}. <b>${escapeHtml(track.name)}</b> - ${escapeHtml(track.artist)}`);
      lines.push(`Album: ${escapeHtml(track.albumName)}`);
      lines.push(`Duration: ${formatDuration(track.duration)} | Platform: ${escapeHtml(track.platform)}`);
      lines.push(`音质: ${escapeHtml(qualityTags || "未知")}`);
      lines.push("");
    });

    lines.push("Click a button below to choose a track.");
    return lines.join("\n");
  }

  function buildTrackButtons(sessionId, tracks, page = 0) {
    const currentPage = normalizeSearchPage(tracks, page);
    const startIndex = currentPage * searchResultsPerPage;
    const pageTracks = tracks.slice(startIndex, startIndex + searchResultsPerPage);
    const pageCount = getSearchPageCount(tracks);
    const buttons = pageTracks.map((track, pageIndex) => {
      const index = startIndex + pageIndex;
      const qualityTags = track.qualities.map((quality) => formatQualityTag(quality)).join("/");
      const label = qualityTags
        ? `${index + 1}. [${qualityTags}] ${truncate(`${track.name} - ${track.artist}`, 40)}`
        : `${index + 1}. ${truncate(`${track.name} - ${track.artist}`, 48)}`;
      return [
        Markup.button.callback(
          label,
          `pick:${sessionId}:${index}`,
        ),
      ];
    });

    if (pageCount > 1) {
      const navigationButtons = [];
      if (currentPage > 0) {
        navigationButtons.push(Markup.button.callback("Prev", `page:${sessionId}:${currentPage - 1}`));
      }
      navigationButtons.push(Markup.button.callback(`${currentPage + 1}/${pageCount}`, "noop"));
      if (currentPage < pageCount - 1) {
        navigationButtons.push(Markup.button.callback("Next", `page:${sessionId}:${currentPage + 1}`));
      }
      buttons.push(navigationButtons);
    }

    return Markup.inlineKeyboard(buttons);
  }

  function buildTrackActionButtons(sessionId, trackIndex, track) {
    const buttons = [[Markup.button.callback("Preview", `pv:${sessionId}:${trackIndex}`)]];

    track.qualities.forEach((quality, qualityIndex) => {
      buttons.push([
        Markup.button.callback(
          `Download ${truncate(formatQualityTag(quality), 40)}`,
          `dl:${sessionId}:${trackIndex}:${qualityIndex}`,
        ),
      ]);
    });

    if (track.qualities.length === 0) {
      buttons.push([Markup.button.callback("No quality available", "noop")]);
    }

    return Markup.inlineKeyboard(buttons);
  }

  bot.start(async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const actor = getActor(ctx);
    logEvent("info", "Received /start.", actor);

    await ctx.reply(
      [
        "Send a song name to search.",
        "After selecting a track, you can preview it or choose a quality to download.",
        config.downloadDir
          ? `Local downloads are enabled: ${config.downloadDir}`
          : "Local downloads are disabled. The bot will return the download link only.",
      ].join("\n"),
    );
  });

  bot.help(async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const actor = getActor(ctx);
    logEvent("info", "Received /help.", actor);
    await ctx.reply("Send a song title directly, for example: Adele, Hotel California, Jay Chou Dao Xiang");
  });

  bot.action("noop", async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }
    await ctx.answerCbQuery();
  });

  bot.action(/^page:([0-9a-f]+):(\d+)$/, async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const [, sessionId, pageRaw] = ctx.match;
    const actor = getActor(ctx);
    const session = store.get(ctx.chat.id, sessionId);
    if (!session) {
      logEvent("warn", "Page action on expired session.", { ...actor, sessionId });
      await ctx.answerCbQuery("Search session expired. Please search again.", { show_alert: true });
      return;
    }

    const page = normalizeSearchPage(session.tracks, Number(pageRaw));

    try {
      await ctx.editMessageText(buildSearchMessage(session.query, session.tracks, page), {
        parse_mode: "HTML",
        ...buildTrackButtons(sessionId, session.tracks, page),
      });
      logEvent("info", "Changed search result page.", { ...actor, sessionId, page: page + 1 });
      await ctx.answerCbQuery();
    } catch (error) {
      logError("Failed to change search result page.", error, { ...actor, sessionId, page: page + 1 });
      await ctx.answerCbQuery("Failed to change page. Please try again later.", { show_alert: true });
    }
  });

  bot.action(/^pick:([0-9a-f]+):(\d+)$/, async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const [, sessionId, trackIndexRaw] = ctx.match;
    const actor = getActor(ctx);
    const session = store.get(ctx.chat.id, sessionId);
    if (!session) {
      logEvent("warn", "Track pick on expired session.", { ...actor, sessionId });
      await ctx.answerCbQuery("Search session expired. Please search again.", { show_alert: true });
      return;
    }

    const trackIndex = Number(trackIndexRaw);
    const track = session.tracks[trackIndex];
    if (!track) {
      logEvent("warn", "Track pick referenced missing track.", { ...actor, sessionId, trackIndex });
      await ctx.answerCbQuery("Track not found.", { show_alert: true });
      return;
    }

    logEvent("info", "Selected track.", {
      ...actor,
      sessionId,
      trackIndex,
      trackName: track.name,
      artist: track.artist,
    });

    await ctx.answerCbQuery("Track selected.");
    const qualityTags = track.qualities.map((quality) => formatQualityTag(quality)).join(" | ");
    await ctx.reply(
      [
        `<b>${escapeHtml(track.name)}</b> - ${escapeHtml(track.artist)}`,
        `Album: ${escapeHtml(track.albumName)}`,
        `Duration: ${formatDuration(track.duration)} | Platform: ${escapeHtml(track.platform)}`,
        `音质: ${escapeHtml(qualityTags || "未知")}`,
        "You can preview first, or choose a quality to download.",
      ].join("\n"),
      {
        parse_mode: "HTML",
        ...buildTrackActionButtons(sessionId, trackIndex, track),
      },
    );
  });

  bot.action(/^pv:([0-9a-f]+):(\d+)$/, async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const [, sessionId, trackIndexRaw] = ctx.match;
    const actor = getActor(ctx);
    const session = store.get(ctx.chat.id, sessionId);
    if (!session) {
      logEvent("warn", "Preview on expired session.", { ...actor, sessionId });
      await ctx.answerCbQuery("Search session expired. Please search again.", { show_alert: true });
      return;
    }

    const trackIndex = Number(trackIndexRaw);
    const track = session.tracks[trackIndex];
    if (!track) {
      logEvent("warn", "Preview referenced missing track.", { ...actor, sessionId, trackIndex });
      await ctx.answerCbQuery("Track not found.", { show_alert: true });
      return;
    }

    const previewQuality = musicClient.pickPreviewQuality(track);
    if (!previewQuality) {
      logEvent("warn", "Preview unavailable for track.", {
        ...actor,
        sessionId,
        trackIndex,
        trackName: track.name,
      });
      await ctx.answerCbQuery("No preview audio is available for this track.", { show_alert: true });
      return;
    }

    logEvent("info", "Starting preview fetch.", {
      ...actor,
      sessionId,
      trackIndex,
      trackName: track.name,
      artist: track.artist,
      quality: formatQuality(previewQuality),
    });
    await ctx.answerCbQuery("Fetching preview...");

    try {
      const previewUrl = await musicClient.getDownloadUrl(track, previewQuality);
      await ctx.replyWithAudio(previewUrl, {
        caption: [`${track.name} - ${track.artist}`, `Preview quality: ${formatQuality(previewQuality)}`].join("\n"),
        title: track.name,
        performer: track.artist,
      });
      logEvent("info", "Preview sent.", {
        ...actor,
        sessionId,
        trackIndex,
        trackName: track.name,
        artist: track.artist,
      });
    } catch (error) {
      logError("Preview failed.", error, {
        ...actor,
        sessionId,
        trackIndex,
        trackName: track.name,
        artist: track.artist,
      });
      await ctx.reply(`Preview failed: ${error.message || "Unknown error"}`);
    }
  });

  bot.action(/^dl:([0-9a-f]+):(\d+):(\d+)$/, async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const [, sessionId, trackIndexRaw, qualityIndexRaw] = ctx.match;
    const actor = getActor(ctx);
    const session = store.get(ctx.chat.id, sessionId);
    if (!session) {
      logEvent("warn", "Download on expired session.", { ...actor, sessionId });
      await ctx.answerCbQuery("Search session expired. Please search again.", { show_alert: true });
      return;
    }

    const trackIndex = Number(trackIndexRaw);
    const qualityIndex = Number(qualityIndexRaw);
    const track = session.tracks[trackIndex];
    const quality = track?.qualities?.[qualityIndex];

    if (!track || !quality) {
      logEvent("warn", "Download referenced missing track or quality.", {
        ...actor,
        sessionId,
        trackIndex,
        qualityIndex,
      });
      await ctx.answerCbQuery("Quality not found.", { show_alert: true });
      return;
    }

    const downloadMeta = {
      ...actor,
      sessionId,
      trackIndex,
      qualityIndex,
      trackName: track.name,
      artist: track.artist,
      quality: formatQuality(quality),
    };

    logEvent("info", "Starting download.", downloadMeta);
    await ctx.answerCbQuery("Processing download...");

    try {
      let localDownload = null;
      try {
        if (config.downloadDir) {
          localDownload = await musicClient.downloadTrack(track, quality);
        }
      } catch (error) {
        localDownload = { error };
        logError("Local download failed.", error, downloadMeta);
      }

      const downloadUrl = localDownload?.downloadUrl || (await musicClient.getDownloadUrl(track, quality));
      const lines = [
        `<b>${escapeHtml(track.name)}</b> - ${escapeHtml(track.artist)}`,
        `Quality: ${escapeHtml(formatQuality(quality))}`,
      ];

      if (localDownload?.filePath) {
        await ctx.reply(
          [
            "<b>Download Completed</b>",
            `<b>${escapeHtml(track.name)}</b> - ${escapeHtml(track.artist)}`,
            `Saved to: <code>${escapeHtml(localDownload.filePath)}</code>`,
          ].join("\n"),
          {
            parse_mode: "HTML",
          },
        );
        lines.push(`Saved to: <code>${escapeHtml(localDownload.filePath)}</code>`);
        logEvent("info", "Download completed and saved locally.", {
          ...downloadMeta,
          filePath: localDownload.filePath,
        });
      } else if (localDownload?.error) {
        lines.push(`Local save failed: ${escapeHtml(localDownload.error.message || "Unknown error")}`);
      } else {
        logEvent("info", "Download URL generated without local save.", downloadMeta);
      }

      lines.push("Download URL:");
      lines.push(`<code>${escapeHtml(downloadUrl)}</code>`);

      await ctx.reply(lines.join("\n"), {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([[Markup.button.url("Open Download URL", downloadUrl)]]),
      });
    } catch (error) {
      logError("Download failed.", error, downloadMeta);
      await ctx.reply(`Download failed: ${error.message || "Unknown error"}`);
    }
  });

  bot.on("text", async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const query = (ctx.message.text || "").trim();
    if (!query || query.startsWith("/")) {
      return;
    }

    const actor = getActor(ctx);
    logEvent("info", "Starting search.", { ...actor, query });
    await ctx.reply(`Searching: ${query}`);

    try {
      const tracks = await musicClient.searchSongs(query);
      if (tracks.length === 0) {
        logEvent("info", "Search returned no results.", { ...actor, query });
        await ctx.reply("No results found. Try a different keyword or include the artist name.");
        return;
      }

      const sessionId = store.create(ctx.chat.id, query, tracks);
      logEvent("info", "Search completed.", {
        ...actor,
        query,
        resultCount: tracks.length,
        sessionId,
      });
      await ctx.reply(buildSearchMessage(query, tracks, 0), {
        parse_mode: "HTML",
        ...buildTrackButtons(sessionId, tracks, 0),
      });
    } catch (error) {
      logError("Search failed.", error, { ...actor, query });
      await ctx.reply(`Search failed: ${error.message || "Unknown error"}`);
    }
  });

  return bot;
}

module.exports = {
  createBot,
};
