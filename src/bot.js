const crypto = require("crypto");
const { HttpsProxyAgent } = require("https-proxy-agent");
const { Markup, Telegraf } = require("telegraf");

const { MusicClient } = require("./music-client");
const { escapeHtml, formatDuration, formatQuality, truncate } = require("./utils");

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
  const telegramOptions = {};
  if (config.telegramProxyUrl) {
    telegramOptions.agent = new HttpsProxyAgent(config.telegramProxyUrl);
  }

  const bot = new Telegraf(config.botToken, {
    telegram: telegramOptions,
  });
  const musicClient = new MusicClient(config);
  const store = new SearchSessionStore();

  function isAuthorized(ctx) {
    return config.allowedUserIds.has(ctx.from?.id);
  }

  async function ensureAuthorized(ctx) {
    if (isAuthorized(ctx)) {
      return true;
    }

    if (ctx.answerCbQuery) {
      await ctx.answerCbQuery("未授权使用此机器人。", { show_alert: true });
    } else {
      await ctx.reply("未授权使用此机器人。");
    }
    return false;
  }

  function buildSearchMessage(query, tracks) {
    const lines = ["<b>搜索结果</b>", `关键词：<code>${escapeHtml(query)}</code>`, ""];

    tracks.forEach((track, index) => {
      const qualityText = track.qualities.map((quality) => formatQuality(quality)).join(" / ");
      lines.push(`${index + 1}. <b>${escapeHtml(track.name)}</b> - ${escapeHtml(track.artist)}`);
      lines.push(`专辑：${escapeHtml(track.albumName)}`);
      lines.push(`时长：${formatDuration(track.duration)} | 平台：${escapeHtml(track.platform)}`);
      lines.push(`音质：${escapeHtml(qualityText || "Unknown")}`);
      lines.push("");
    });

    lines.push("点击下方按钮选择歌曲。");
    return lines.join("\n");
  }

  function buildTrackButtons(sessionId, tracks) {
    return Markup.inlineKeyboard(
      tracks.map((track, index) => [
        Markup.button.callback(
          `${index + 1}. ${truncate(`${track.name} - ${track.artist}`, 48)}`,
          `pick:${sessionId}:${index}`,
        ),
      ]),
    );
  }

  function buildTrackActionButtons(sessionId, trackIndex, track) {
    const buttons = [[Markup.button.callback("试听", `pv:${sessionId}:${trackIndex}`)]];

    track.qualities.forEach((quality, qualityIndex) => {
      buttons.push([
        Markup.button.callback(
          `下载 ${truncate(formatQuality(quality), 40)}`,
          `dl:${sessionId}:${trackIndex}:${qualityIndex}`,
        ),
      ]);
    });

    if (track.qualities.length === 0) {
      buttons.push([Markup.button.callback("无可用音质", "noop")]);
    }

    return Markup.inlineKeyboard(buttons);
  }

  bot.start(async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    await ctx.reply(
      [
        "发送歌名即可搜索。",
        "选中歌曲后可以先试听，再选择音质下载。",
        config.downloadDir
          ? `当前会自动保存到本地目录：${config.downloadDir}`
          : "当前未配置本地下载目录，只返回下载链接。",
      ].join("\n"),
    );
  });

  bot.help(async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    await ctx.reply("直接发送歌曲名，例如：Adele、Hotel California、周杰伦 稻香");
  });

  bot.action("noop", async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }
    await ctx.answerCbQuery();
  });

  bot.action(/^pick:([0-9a-f]+):(\d+)$/, async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const [, sessionId, trackIndexRaw] = ctx.match;
    const session = store.get(ctx.chat.id, sessionId);
    if (!session) {
      await ctx.answerCbQuery("搜索结果已过期，请重新搜索。", { show_alert: true });
      return;
    }

    const trackIndex = Number(trackIndexRaw);
    const track = session.tracks[trackIndex];
    if (!track) {
      await ctx.answerCbQuery("歌曲不存在。", { show_alert: true });
      return;
    }

    await ctx.answerCbQuery("可以试听或下载");
    await ctx.reply(
      [
        `<b>${escapeHtml(track.name)}</b> - ${escapeHtml(track.artist)}`,
        `专辑：${escapeHtml(track.albumName)}`,
        `时长：${formatDuration(track.duration)} | 平台：${escapeHtml(track.platform)}`,
        "先试听，或直接选择要下载的音质：",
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
    const session = store.get(ctx.chat.id, sessionId);
    if (!session) {
      await ctx.answerCbQuery("搜索结果已过期，请重新搜索。", { show_alert: true });
      return;
    }

    const trackIndex = Number(trackIndexRaw);
    const track = session.tracks[trackIndex];
    if (!track) {
      await ctx.answerCbQuery("歌曲不存在。", { show_alert: true });
      return;
    }

    const previewQuality = musicClient.pickPreviewQuality(track);
    if (!previewQuality) {
      await ctx.answerCbQuery("当前歌曲没有可试听的音频。", { show_alert: true });
      return;
    }

    await ctx.answerCbQuery("正在获取试听音频...");

    try {
      const previewUrl = await musicClient.getDownloadUrl(track, previewQuality);
      await ctx.replyWithAudio(previewUrl, {
        caption: [`${track.name} - ${track.artist}`, `试听音质：${formatQuality(previewQuality)}`].join("\n"),
        title: track.name,
        performer: track.artist,
      });
    } catch (error) {
      await ctx.reply(`试听失败：${error.message || "Unknown error"}`);
    }
  });

  bot.action(/^dl:([0-9a-f]+):(\d+):(\d+)$/, async (ctx) => {
    if (!(await ensureAuthorized(ctx))) {
      return;
    }

    const [, sessionId, trackIndexRaw, qualityIndexRaw] = ctx.match;
    const session = store.get(ctx.chat.id, sessionId);
    if (!session) {
      await ctx.answerCbQuery("搜索结果已过期，请重新搜索。", { show_alert: true });
      return;
    }

    const trackIndex = Number(trackIndexRaw);
    const qualityIndex = Number(qualityIndexRaw);
    const track = session.tracks[trackIndex];
    const quality = track?.qualities?.[qualityIndex];

    if (!track || !quality) {
      await ctx.answerCbQuery("音质不存在。", { show_alert: true });
      return;
    }

    await ctx.answerCbQuery("正在处理下载...");

    try {
      let localDownload = null;
      try {
        if (config.downloadDir) {
          localDownload = await musicClient.downloadTrack(track, quality);
        }
      } catch (error) {
        localDownload = { error };
      }

      const downloadUrl = localDownload?.downloadUrl || (await musicClient.getDownloadUrl(track, quality));
      const lines = [
        `<b>${escapeHtml(track.name)}</b> - ${escapeHtml(track.artist)}`,
        `音质：${escapeHtml(formatQuality(quality))}`,
      ];

      if (localDownload?.filePath) {
        lines.push(`已保存到：<code>${escapeHtml(localDownload.filePath)}</code>`);
      } else if (localDownload?.error) {
        lines.push(`本地保存失败：${escapeHtml(localDownload.error.message || "Unknown error")}`);
      }

      lines.push("下载链接：");
      lines.push(`<code>${escapeHtml(downloadUrl)}</code>`);

      await ctx.reply(lines.join("\n"), {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([[Markup.button.url("打开下载链接", downloadUrl)]]),
      });
    } catch (error) {
      await ctx.reply(`下载失败：${error.message || "Unknown error"}`);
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

    await ctx.reply(`正在搜索：${query}`);

    try {
      const tracks = await musicClient.searchSongs(query);
      if (tracks.length === 0) {
        await ctx.reply("没有搜索到结果。可以换个关键词，或加上歌手名再试一次。");
        return;
      }

      const sessionId = store.create(ctx.chat.id, query, tracks);
      await ctx.reply(buildSearchMessage(query, tracks), {
        parse_mode: "HTML",
        ...buildTrackButtons(sessionId, tracks),
      });
    } catch (error) {
      await ctx.reply(`搜索失败：${error.message || "Unknown error"}`);
    }
  });

  return bot;
}

module.exports = {
  createBot,
};
