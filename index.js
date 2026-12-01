const { mongodbConnection, client } = require("./src/Dbconfig/DatabaseConfig");
const app = require("./src/app");
const { PortNumber } = require("./src/secret");

let server;

async function bootstrap() {
  await mongodbConnection();
  server = app.listen(PortNumber, () => {
    console.log(`Server running on http://localhost:${PortNumber}`);
  });
}

const shutdown = (code) => {
  const exit = () => client.close().finally(() => process.exit(code));
  if (server) server.close(exit);
  else exit();
  setTimeout(() => process.exit(code), 10000).unref();
};

bootstrap().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});

process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err);
  shutdown(1);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  shutdown(1);
});
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

module.exports = app;
