import { createHash, randomBytes } from "node:crypto";
import { cloudJson } from "./cloudProtocol.js";
import { z } from "zod";
import { DAY, licenseStatus, schoolCodeInput } from "./licenseProtocol.js";
import { fail } from "./schoolConfiguration.js";

const hash = (value) => createHash("sha256").update(value).digest("hex");
export const paymentInput = z
  .object({
    schoolCode: schoolCodeInput,
    reference: z.string().trim().min(3).max(120),
    method: z.enum(["bank_transfer", "cash", "other"]),
    currency: z.enum(["NGN", "USD", "GBP", "EUR", "GHS"]),
    amountMinor: z.number().int().min(1).max(100000000000),
    paidAt: z.iso
      .datetime()
      .transform((value) => new Date(value).toISOString()),
    note: z.string().trim().min(3).max(500),
  })
  .strict();
export const reportInput = z
  .object({
    from: z.iso.datetime().transform((value) => new Date(value).toISOString()),
    to: z.iso.datetime().transform((value) => new Date(value).toISOString()),
  })
  .strict()
  .refine(
    (value) =>
      +new Date(value.to) > +new Date(value.from) &&
      +new Date(value.to) - +new Date(value.from) <= 366 * DAY,
    "Choose a report interval of at most 366 days.",
  );
export function revenueReport(payments, licenses, range, now = new Date()) {
  const selected = payments.filter(
    (row) =>
      +new Date(row.paidAt) >= +new Date(range.from) &&
      +new Date(row.paidAt) < +new Date(range.to),
  );
  const currencies = {},
    months = {};
  for (const row of selected) {
    const entry = (currencies[row.currency] ||= {
      currency: row.currency,
      confirmedMinor: 0,
      allocatedMinor: 0,
      unallocatedMinor: 0,
      count: 0,
    });
    entry.confirmedMinor += row.amountMinor;
    entry[row.licenseId ? "allocatedMinor" : "unallocatedMinor"] +=
      row.amountMinor;
    entry.count++;
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      year: "numeric",
      month: "2-digit",
    }).formatToParts(new Date(row.paidAt));
    const month =
      parts.find((p) => p.type === "year").value +
      "-" +
      parts.find((p) => p.type === "month").value;
    const key = `${row.currency}:${month}`;
    const bucket = (months[key] ||= {
      currency: row.currency,
      month,
      confirmedMinor: 0,
      count: 0,
    });
    bucket.confirmedMinor += row.amountMinor;
    bucket.count++;
  }
  const states = {};
  for (const row of licenses) {
    const state = licenseStatus(row.payload, now).state;
    states[state] = (states[state] || 0) + 1;
  }
  return {
    from: range.from,
    to: range.to,
    observedAt: now.toISOString(),
    currencies: Object.values(currencies),
    months: Object.values(months).sort((a, b) =>
      a.month.localeCompare(b.month),
    ),
    states,
    licenses: licenses.length,
  };
}
export class OwnerConsoleService {
  constructor(licenses) {
    this.licenses = licenses;
  }
  get db() {
    return this.licenses.db;
  }
  table(name) {
    return this.licenses.table(name);
  }
  now() {
    return this.licenses.now();
  }
  async transaction(work) {
    const session = this.db.client.startSession();
    try {
      return await session.withTransaction(() => work(session));
    } finally {
      await session.endSession();
    }
  }
  async school(code, session) {
    const school =
      (await this.db
        .collection("schools")
        .findOne({ schoolCode: code }, { session })) ||
      (await this.table("Schools").findOne({ _id: code }, { session }));
    if (!school) fail(404, "Registered school not found.");
    return school;
  }
  async registerExternal(input, actor) {
    this.licenses.owner(actor);
    const value = z
      .object({
        schoolCode: schoolCodeInput,
        name: z.string().trim().min(2).max(160),
        city: z.string().trim().min(2).max(80),
        installationId: z.uuid(),
      })
      .strict()
      .parse(input);
    return this.transaction(async (session) => {
      if (
        await this.db
          .collection("schools")
          .findOne({ schoolCode: value.schoolCode }, { session })
      )
        fail(
          409,
          "This school is already registered locally. Open its existing record.",
        );
      const existing = await this.table("Schools").findOne(
        {
          _id: value.schoolCode,
        },
        { session },
      );
      if (existing) {
        if (existing.fingerprint !== hash(JSON.stringify(value)))
          fail(
            409,
            "This permanent school code is already registered with different details.",
          );
        return existing;
      }
      const row = {
        _id: value.schoolCode,
        ...value,
        status: "active",
        source: "external",
        createdAt: this.now(),
        fingerprint: hash(JSON.stringify(value)),
      };
      await this.table("Schools").insertOne(row, { session });
      await this.licenses.audit(
        actor,
        "external_school_registered",
        {
          schoolCode: value.schoolCode,
          installationId: value.installationId,
        },
        session,
      );
      return row;
    });
  }
  async schools(input, actor) {
    this.licenses.owner(actor);
    const { search, page, limit, source } = z
      .object({
        source: z.enum(["local", "external"]).default("local"),
        search: z.string().trim().max(100).default(""),
        page: z.coerce.number().int().min(1).max(100000).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      })
      .strict()
      .parse(input);
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = search
      ? {
          $or: ["name", "schoolCode", "city"].map((key) => ({
            [key]: { $regex: escaped, $options: "i" },
          })),
        }
      : {};
    const directory =
      source === "external"
        ? this.table("Schools")
        : this.db.collection("schools");
    const [rows, total] = await Promise.all([
      directory
        .find(filter, {
          projection: {
            name: 1,
            schoolCode: 1,
            city: 1,
            status: 1,
            createdAt: 1,
            installationId: 1,
            source: 1,
          },
        })
        .sort({ createdAt: -1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      directory.countDocuments(filter),
    ]);
    const ledgers = await this.table("Issuer")
      .find({ _id: { $in: rows.map((row) => row.schoolCode) } })
      .toArray();
    return {
      schools: rows.map((row) => {
        const payload = ledgers.find(
          (ledger) => ledger._id === row.schoolCode,
        )?.payload;
        return {
          ...row,
          license: payload || null,
          licenseStatus: payload
            ? licenseStatus(payload, this.now())
            : { state: "unlicensed", readOnly: true },
        };
      }),
      total,
      page,
      limit,
    };
  }
  async confirmPayment(input, actor) {
    this.licenses.owner(actor);
    const value = paymentInput.parse(input);
    if (+new Date(value.paidAt) > +this.now() + 300000)
      fail(400, "Payment date cannot be in the future.");
    const id = hash(`${value.method}:${value.reference.toUpperCase()}`);
    return this.transaction(async (session) => {
      await this.school(value.schoolCode, session);
      const existing = await this.table("Payments").findOne(
        { _id: id },
        { session },
      );
      if (existing) {
        if (existing.fingerprint !== hash(JSON.stringify(value)))
          fail(
            409,
            "This payment reference is already confirmed with different details.",
          );
        return existing;
      }
      const row = {
        _id: id,
        ...value,
        fingerprint: hash(JSON.stringify(value)),
        confirmedBy: String(actor._id),
        confirmedAt: this.now(),
        licenseId: null,
      };
      await this.table("Payments").insertOne(row, { session });
      await this.licenses.audit(
        actor,
        "payment_confirmed",
        {
          paymentId: id,
          schoolCode: value.schoolCode,
          amountMinor: value.amountMinor,
          currency: value.currency,
          reference: value.reference,
        },
        session,
      );
      return row;
    });
  }
  async payments(code, actor) {
    this.licenses.owner(actor);
    schoolCodeInput.parse(code);
    return this.table("Payments")
      .find({ schoolCode: code })
      .sort({ confirmedAt: -1 })
      .limit(100)
      .toArray();
  }
  async issue(input, actor) {
    this.licenses.owner(actor);
    const value = z
      .object({
        requestId: z.uuid(),
        schoolCode: schoolCodeInput,
        license: z.record(z.string(), z.unknown()),
        paymentId: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      })
      .strict()
      .parse(input);
    const fingerprint = hash(JSON.stringify(value));
    return this.transaction(async (session) => {
      const previous = await this.table("Commands").findOne(
        { _id: value.requestId },
        { session },
      );
      if (previous) {
        if (previous.fingerprint !== fingerprint)
          fail(
            409,
            "This issuance request was already used with different details.",
          );
        return previous.result;
      }
      const school = await this.school(value.schoolCode, session);
      if (school.status !== "active")
        fail(409, "Activate the registered school before issuing a license.");
      const plan = await this.table("Packages").findOne(
        { id: value.license.packageId, enabled: true },
        { session },
      );
      if (!plan) fail(400, "Choose an enabled package.");
      const paid = ["subscription", "renewal"].includes(value.license.kind);
      if (!paid && value.paymentId)
        fail(400, "Trials and transfers do not allocate payments.");
      let payment;
      if (value.paymentId) {
        payment = await this.table("Payments").findOne(
          {
            _id: value.paymentId,
            schoolCode: school.schoolCode,
            licenseId: null,
          },
          { session },
        );
        if (
          !payment ||
          payment.currency !== plan.currency ||
          payment.amountMinor !== plan.priceMinor
        )
          fail(
            409,
            "Choose an unused confirmed payment matching this school, package price and currency.",
          );
      }
      if (paid && plan.priceMinor > 0 && !payment)
        fail(409, "Confirm the manual payment before issuing a paid license.");
      const result = await this.licenses.issue(
        {
          ...value.license,
          schoolCode: school.schoolCode,
          schoolName: school.name,
        },
        actor,
        { session },
      );
      if (payment) {
        const used = await this.table("Payments").updateOne(
          { _id: payment._id, licenseId: null },
          {
            $set: {
              licenseId: result.payload.licenseId,
              allocatedAt: this.now(),
            },
          },
          { session },
        );
        if (used.modifiedCount !== 1)
          fail(409, "This payment has already been allocated.");
      }
      await this.table("Commands").insertOne(
        { _id: value.requestId, fingerprint, result, createdAt: this.now() },
        { session },
      );
      return result;
    });
  }
  async report(input, actor) {
    this.licenses.owner(actor);
    const range = reportInput.parse(input);
    const [payments, licenses] = await Promise.all([
      this.table("Payments")
        .find({ paidAt: { $gte: range.from, $lt: range.to } })
        .toArray(),
      this.table("Issuer").find({}).toArray(),
    ]);
    return revenueReport(payments, licenses, range, this.now());
  }
  async activationCode(licenseId, actor) {
    this.licenses.owner(actor);
    z.uuid().parse(licenseId);
    const row = await this.table("Issued").findOne({ _id: licenseId });
    if (!row) fail(404, "License not found.");
    const current = await this.table("Issuer").findOne({
      _id: row.payload.schoolCode,
      "payload.licenseId": licenseId,
    });
    if (!current) fail(409, "Only the latest issued license can be activated.");
    const code = randomBytes(32).toString("base64url"),
      expiresAt = new Date(+this.now() + 7 * DAY);
    await this.table("Activation").createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0 },
    );
    await this.table("Activation").updateOne(
      { _id: hash(code) },
      {
        $setOnInsert: {
          schoolCode: row.payload.schoolCode,
          installationId: row.payload.installationId,
          licenseId,
          expiresAt,
        },
      },
      { upsert: true },
    );
    await this.licenses.audit(actor, "activation_code_created", {
      schoolCode: row.payload.schoolCode,
      licenseId,
    });
    return { activationCode: code, expiresAt };
  }
  async activate(school, actor, activationCode, { send = cloudJson } = {}) {
    if (
      actor.role !== "school_admin" ||
      String(school.backupOwnerId) !== String(actor._id)
    )
      fail(403, "Only the designated school owner may activate its license.");
    z.string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .parse(activationCode);
    const config = this.licenses.config;
    const packet = {
      schoolCode: school.schoolCode,
      installationId: config.LICENSE_INSTALLATION_ID,
      activationCode,
    };
    let response;
    if (config.LICENSE_MODE === "issuer")
      response = await this.exchange(packet);
    else {
      if (!config.LICENSE_ACTIVATION_URL)
        fail(
          409,
          "Online activation is not configured. Import a signed license file.",
        );
      try {
        response = await send(
          config.LICENSE_ACTIVATION_URL,
          "/api/licenses/activation/exchange",
          packet,
          { maxResponse: 16000 },
        );
      } catch (error) {
        if ([400, 403, 404, 409].includes(error.status))
          fail(
            403,
            "Activation code was not accepted. Ask the owner for the latest code.",
          );
        fail(
          503,
          "Online activation is unavailable. Retry or import the signed license file.",
        );
      }
    }
    return this.licenses.install(response?.token, school.schoolCode, actor);
  }
  async exchange(input) {
    if (this.licenses.config.LICENSE_MODE !== "issuer")
      fail(403, "Online activation is unavailable.");
    const value = z
      .object({
        schoolCode: schoolCodeInput,
        installationId: z.uuid(),
        activationCode: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      })
      .strict()
      .parse(input);
    const code = await this.table("Activation").findOne({
      _id: hash(value.activationCode),
      schoolCode: value.schoolCode,
      installationId: value.installationId,
      expiresAt: { $gt: this.now() },
    });
    if (!code) fail(403, "Activation code is invalid or expired.");
    const ledger = await this.table("Issuer").findOne({
      _id: value.schoolCode,
      "payload.licenseId": code.licenseId,
    });
    if (!ledger)
      fail(
        409,
        "A newer license has been issued. Request its activation code.",
      );
    const issued = await this.table("Issued").findOne({ _id: code.licenseId });
    if (!issued) fail(404, "License not found.");
    return { token: issued.token };
  }
}
