const label = (value) =>
  value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
export const backupSize = (bytes) =>
  Number.isFinite(bytes)
    ? `${(bytes / 1024 / 1024).toFixed(2)} MiB (${bytes.toLocaleString()} bytes)`
    : "Not available";
export default function BackupInspection({ manifest }) {
  if (!manifest) return null;
  return (
    <section
      className="panel backup-inspection"
      aria-label="Verified archive inspection"
    >
      <h2>Verified archive</h2>
      <p>
        Read-only inspection of the encrypted snapshot. Live school records are
        unchanged.
      </p>
      <dl className="backup-details">
        {Object.entries({
          School: manifest.school?.name || manifest.schoolCode,
          "School code": manifest.schoolCode,
          Address: [
            manifest.school?.address,
            manifest.school?.city,
            manifest.school?.country,
          ]
            .filter(Boolean)
            .join(", "),
          "Archive date": new Date(manifest.createdAt).toLocaleString("en-NG", {
            timeZone: "Africa/Lagos",
          }),
          Size: backupSize(manifest.bytes),
          Records: manifest.totalRecords,
          "Integrity SHA-256": manifest.sha256,
        }).map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value || "Not available"}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>Record counts by collection</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Collection</th>
                <th>Records</th>
              </tr>
            </thead>
            <tbody>
              {manifest.collections.map((c) => (
                <tr key={c.name}>
                  <td>{c.name}</td>
                  <td>{c.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {manifest.previews && (
        <>
          <h3>Authorized record previews</h3>
          <p>
            Up to five records per supported collection. Account secrets,
            medical records and attachments are excluded. Money fields ending in
            Minor use the currency's smallest unit.
          </p>
          {Object.entries(manifest.previews).map(
            ([collection, rows]) =>
              rows.length > 0 && (
                <details key={collection}>
                  <summary>
                    {collection} ({rows.length} sample records)
                  </summary>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          {Object.keys(rows[0]).map((key) => (
                            <th key={key}>{label(key)}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row, index) => (
                          <tr key={index}>
                            {Object.keys(rows[0]).map((key) => (
                              <td key={key}>{String(row[key] ?? "")}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ),
          )}
        </>
      )}
    </section>
  );
}
