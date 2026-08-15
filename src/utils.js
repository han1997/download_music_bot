function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDuration(seconds) {
  const total = Number(seconds) || 0;
  const minutes = Math.floor(total / 60);
  const remain = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
}

function truncate(value, maxLength) {
  const text = String(value);
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
}

function formatQuality(quality) {
  const bitrate = quality.bitrate ? `${quality.bitrate}kbps` : "unknown";
  const size = quality.size || "unknown";
  return `${quality.format.toUpperCase()} ${bitrate} ${size}`;
}

// 把单条音质转成用于搜索结果列表的短标签，便于一眼分辨音质高低。
// 规则：
//   - 无损格式 (flac/ape/wav)：按 size 判断母带级，否则标 "无损"。
//   - mp3 320kbps：标 "HQ 320"（高品质）。
//   - mp3 128kbps：标 "SQ 128"（标准）。
//   - 其它按 format/bitrate 生成可读短标签。
function formatQualityTag(quality) {
  const format = String(quality.format || "").toLowerCase();
  const bitrate = Number(quality.bitrate) || 0;

  if (["flac", "ape", "wav"].includes(format)) {
    const sizeRaw = String(quality.size || "").toUpperCase();
    const sizeMb = parseFloat(sizeRaw) || 0;
    if (sizeRaw.includes("MB") && sizeMb >= 30) {
      return `${format.toUpperCase()} 无损母带`;
    }
    return `${format.toUpperCase()} 无损`;
  }

  if (format === "mp3") {
    if (bitrate === 320) {
      return `HQ 320`;
    }
    if (bitrate === 128) {
      return `SQ 128`;
    }
    return `MP3 ${bitrate || "?"}`;
  }

  return quality.bitrate ? `${format.toUpperCase()} ${bitrate}` : (format.toUpperCase() || "未知");
}

function sanitizeFilename(value) {
  return String(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
}

module.exports = {
  escapeHtml,
  formatDuration,
  truncate,
  formatQuality,
  formatQualityTag,
  sanitizeFilename,
};
