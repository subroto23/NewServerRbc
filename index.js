const { mongodbConnection, client } = require("./src/Dbconfig/DatabaseConfig");
const app = require("./src/app");
const { PortNumber } = require("./src/secret");

// On Vercel the process is reused between requests: a slow database start must
// not kill it. The driver also connects on first use, so requests can still work.
const serverless = Boolean(process.env.VERCEL);
let server;

async function connect(attempt = 1) {
  try {
    await mongodbConnection();
  } catch (error) {
    console.error(`MongoDB connect failed (attempt ${attempt}):`, error.message);
    if (!serverless && attempt >= 5) return shutdown(1);
    setTimeout(() => connect(attempt + 1), Math.min(30000, 2000 * attempt)).unref();
  }
}

function bootstrap() {
  server = app.listen(PortNumber, () => console.log(`Server running on http://localhost:${PortNumber}`));
  connect();
}

function shutdown(code) {
  const exit = () => client.close().finally(() => process.exit(code));
  if (server) server.close(exit);
  else exit();
  setTimeout(() => process.exit(code), 10000).unref();
}

bootstrap();

process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err);
  if (!serverless) shutdown(1);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  if (!serverless) shutdown(1);
});
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

module.exports = app;
