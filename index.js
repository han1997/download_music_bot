require("dotenv").config();

const { createBot } = require("./src/bot");
const { loadConfig } = require("./src/config");

async function main() {
  const config = loadConfig();
  const bot = createBot(config);

  await bot.launch();
  console.log("Telegram bot started.");

  const stop = async (signal) => {
    console.log(`Stopping bot on ${signal}...`);
    await bot.stop(signal);
    process.exit(0);
  };

  process.once("SIGINT", () => {
    void stop("SIGINT");
  });
  process.once("SIGTERM", () => {
    void stop("SIGTERM");
  });
}

main().catch((error) => {
  console.error("Failed to start bot:", error);
  process.exit(1);
});

