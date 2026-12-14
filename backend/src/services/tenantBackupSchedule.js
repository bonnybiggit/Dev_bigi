import { passwordCheck } from "./backupArchive.js";
import { dpapi } from "./backupPlatform.js";
import { dailyDate } from "./backups.js";
import { recoveryKeyInput, recoveryProof } from "./cloudBackupProtocol.js";
import { fail } from "./schoolConfiguration.js";
export class TenantBackupScheduler {
  constructor(service, { protect = dpapi, now = () => new Date() } = {}) {
    Object.assign(this, { service, protect, now });
  }
  get rows() {
    return this.service.db.collection("_tenantBackupSchedules");
  }
  available() {
    return this.service.config.DESKTOP_MODE === true;
  }
  view(row) {
    return {
      available: this.available(),
      enabled: row?.enabled === true,
      time: row?.time || "02:00",
      cloud: row?.cloud === true,
      timezone: "Africa/Lagos",
      lastLocalDate: row?.lastLocalDate || null,
      lastCloudDate: row?.lastCloudDate || null,
      lastBackupId: row?.lastBackupId || null,
      lastError: row?.lastError || null,
      reconfigureRequired: row?.reconfigureRequired === true,
    };
  }
  async status(schoolId, actor) {
    await this.service.ready();
    await this.service.owner(schoolId, actor);
    return this.view(await this.rows.findOne({ _id: String(schoolId) }));
  }
  async configure(
    schoolId,
    actor,
    { enabled, time, passphrase, cloud = false },
    cloudBackups,
  ) {
    if (!this.available())
      fail(403, "Configure scheduled backups on the Main Server desktop.");
    await this.service.ready();
    return this.service.lease("schedule:" + schoolId, async () => {
      await this.service.owner(schoolId, actor);
      let protectedSecret;
      if (enabled) {
        passwordCheck(passphrase);
        if (cloud) {
          recoveryKeyInput.parse(passphrase);
          if (!cloudBackups) fail(409, "Cloud backup is not configured.");
          const peer = await cloudBackups.owner(actor);
          if (
            !(
              await cloudBackups.machine(
                actor,
                "key.check",
                recoveryProof(peer.schoolCode, passphrase),
              )
            ).valid
          )
            fail(
              403,
              "Use the registered school recovery key for cloud schedules.",
            );
        }
        protectedSecret = await this.protect(passphrase);
      }
      await this.rows.updateOne(
        { _id: String(schoolId) },
        {
          $set: {
            schoolId: actor.schoolId,
            actorId: actor._id,
            enabled,
            time,
            cloud: enabled && cloud,
            reconfigureRequired: false,
            lastError: null,
            updatedAt: this.now(),
            ...(enabled ? { protectedSecret } : {}),
          },
          ...{
            $unset: {
              lastLocalDate: "",
              lastCloudDate: "",
              lastBackupId: "",
              retryAfter: "",
              ...(!enabled ? { protectedSecret: "" } : {}),
            },
          },
        },
        { upsert: true },
      );
      await this.service.audit(schoolId, actor, "school_schedule_updated", {
        enabled,
        time,
        cloud: enabled && cloud,
      });
      return this.status(schoolId, actor);
    });
  }
  async tick(cloudBackups) {
    if (!this.available()) return;
    await this.service.ready();
    for (const scheduled of await this.rows.find({ enabled: true }).toArray()) {
      const schoolId = scheduled._id;
      try {
        await this.service.lease("schedule:" + schoolId, async () => {
          const row = await this.rows.findOne({ _id: schoolId, enabled: true });
          if (!row) return;
          const now = dailyDate(this.now());
          if (
            (row.retryAfter && row.retryAfter > this.now()) ||
            (row.lastLocalDate !== now.date && now.time < row.time) ||
            (row.lastLocalDate === now.date &&
              (!row.cloud || row.lastCloudDate === now.date))
          )
            return;
          const actor = await this.service.db
            .collection("users")
            .findOne({ _id: row.actorId });
          if (!actor) fail(403, "Schedule owner is unavailable.");
          await this.service.owner(schoolId, actor);
          const secret = await this.protect(row.protectedSecret, true);
          let archiveId = row.lastBackupId;
          if (row.lastLocalDate !== now.date) {
            const archive = await this.service.create(
              schoolId,
              secret,
              actor,
              "scheduled",
            );
            archiveId = archive.id;
            await this.rows.updateOne(
              { _id: schoolId },
              {
                $set: {
                  lastLocalDate: now.date,
                  lastBackupId: archiveId,
                  lastError: null,
                },
              },
            );
          }
          if (row.cloud) {
            if (!cloudBackups) fail(409, "Cloud backup is unavailable.");
            await cloudBackups.upload(actor, secret, archiveId);
            await this.rows.updateOne(
              { _id: schoolId },
              { $set: { lastCloudDate: now.date, lastError: null } },
            );
          }
          await this.rows.updateOne(
            { _id: schoolId },
            { $unset: { retryAfter: "" } },
          );
        });
      } catch (error) {
        if (
          error.status === 409 &&
          error.message === "A school backup operation is already running."
        )
          continue;
        const revoked = error.status === 403;
        await this.rows.updateOne(
          { _id: schoolId },
          {
            $set: {
              lastError: revoked
                ? "Owner access or cloud key changed. Reconfigure this schedule."
                : "Backup incomplete. Local archives are retained; check storage, pairing and connection. Retrying in five minutes.",
              retryAfter: new Date(+this.now() + 300000),
              ...(revoked ? { enabled: false, reconfigureRequired: true } : {}),
            },
            ...(revoked ? { $unset: { protectedSecret: "" } } : {}),
          },
        );
      }
    }
  }
  start(cloudBackups) {
    if (!this.available()) return () => {};
    const run = () => {
      if (this.running) return;
      this.running = this.tick(cloudBackups)
        .catch(() =>
          console.error(
            "School backup schedule unavailable; review Backup & Recovery.",
          ),
        )
        .finally(() => {
          this.running = null;
        });
    };
    run();
    const timer = setInterval(run, 60000);
    timer.unref();
    return async () => {
      clearInterval(timer);
      await this.running;
    };
  }
}
