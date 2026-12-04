import "dotenv/config";
import mongoose from "mongoose";
import { connectDB } from "./db.js";
import { readEmailAdapterConfig } from "./services/resendAdapter.js";
import { createEmailAdapterApp } from "./emailAdapterApp.js";

try {
  const config = readEmailAdapterConfig();
  await connectDB(config.MONGODB_URI);
  // Dedicated entry point: no school initialization, issuer keys or JWT needed.
  const app = createEmailAdapterApp(config, {
    healthy: () => mongoose.connection.readyState === 1,
  });
  const server = app.listen(config.PORT, "0.0.0.0", () =>
    console.log("Email adapter is listening."),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      server.close(async () => {
        await mongoose.disconnect();
        process.exit(0);
      });
    });
} catch {
  console.error(
    "Email adapter startup failed. Check adapter configuration and database availability.",
  );
  await mongoose.disconnect();
  process.exitCode = 1;
}
