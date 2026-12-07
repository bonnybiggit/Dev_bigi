// Read-only. Deliberately does not load .env or import application/models.
import mongoose from "mongoose";

if (!process.env.MONGODB_URI)
  throw new Error(
    "Set MONGODB_URI in the operator environment; do not paste it into logs or commands.",
  );
try {
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 15000,
    autoIndex: false,
    autoCreate: false,
  });
  const db = mongoose.connection.db;
  const counts = await db
    .collection("_emailOutbox")
    .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
    .toArray();
  const queue = await db
    .collection("_emailOutbox")
    .find(
      {},
      {
        projection: {
          _id: 0,
          kind: 1,
          status: 1,
          attempts: 1,
          createdAt: 1,
          nextAttemptAt: 1,
          sentAt: 1,
          lastAdapterStatus: 1,
          lastErrorCode: 1,
        },
      },
    )
    .sort({ createdAt: -1 })
    .limit(10)
    .toArray();
  const receipts = await db
    .collection("_resendDeliveryReceipts")
    .find(
      {},
      {
        projection: {
          _id: 0,
          state: 1,
          firstAttemptAt: 1,
          sentAt: 1,
          lastProviderStatus: 1,
          lastProviderCode: 1,
        },
      },
    )
    .sort({ firstAttemptAt: -1 })
    .limit(10)
    .toArray();
  console.log(JSON.stringify({ counts, queue, receipts }, null, 2));
} catch {
  console.error(
    "Read-only email diagnostics could not connect or read the selected database. No database changes were requested.",
  );
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
