import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import OwnerMessages from "../components/OwnerMessages";
const money = (minor, currency) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(
    minor / 100,
  );
const when = (value) =>
  value
    ? new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Lagos" }) +
      " WAT"
    : "-";
const watDate = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return ["year", "month", "day"]
    .map((type) => parts.find((part) => part.type === type).value)
    .join("-");
};
const newPlan = {
  id: "standard",
  name: "Standard",
  description: "",
  currency: "NGN",
  priceMinor: 0,
  trialDays: 7,
  enabled: true,
};
function minor(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value))
    throw Error("Enter an amount with at most two decimal places.");
  const [whole, cents = ""] = value.split(".");
  return Number(whole) * 100 + Number(cents.padEnd(2, "0"));
}
function download(token, code) {
  const url = URL.createObjectURL(new Blob([token], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${code}.schoollicense`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function OwnerConsole() {
  const [allowed, setAllowed] = useState(null),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [password, setPassword] = useState("");
  const [source, setSource] = useState("local"),
    [external, setExternal] = useState({
      schoolCode: "",
      name: "",
      city: "",
      installationId: "",
    });
  const [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    [directory, setDirectory] = useState({ schools: [], total: 0 }),
    [selected, setSelected] = useState(null),
    [packages, setPackages] = useState([]),
    [payments, setPayments] = useState([]),
    [report, setReport] = useState(null),
    [revision, setRevision] = useState(0),
    [activation, setActivation] = useState(null);
  const [range, setRange] = useState({
    from: watDate().slice(0, 4) + "-01-01",
    to: watDate(new Date(Date.now() + 86400000)),
  });
  const [payment, setPayment] = useState({
    reference: "",
    method: "bank_transfer",
    currency: "NGN",
    amount: "",
    paidAt: watDate(),
    note: "",
  });
  const [plan, setPlan] = useState(newPlan),
    [price, setPrice] = useState("0.00");
  const [issue, setIssue] = useState({
    installationId: "",
    packageId: "",
    kind: "trial",
    trialPeriod: "days",
    term: "",
    startsAt: "",
    expiresAt: "",
    reason: "",
    paymentId: "",
  });
  const request = useRef(null);
  const loadDirectory = useCallback(
    async (signal) => {
      const { data } = await api.get("/licenses/owner/schools", {
        params: { search, page, limit: 20, source },
        signal,
      });
      setDirectory(data);
      setSelected((previous) =>
        previous
          ? data.schools.find(
              (row) => row.schoolCode === previous.schoolCode,
            ) || previous
          : null,
      );
    },
    [search, page, source],
  );
  useEffect(() => {
    let live = true;
    api
      .get("/licenses/status")
      .then(({ data }) => {
        if (live) setAllowed(data.canIssue === true);
      })
      .catch((e) => {
        if (live) {
          setAllowed(false);
          setError(errorMessage(e));
        }
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        loadDirectory(controller.signal).catch((e) => {
          if (e.code !== "ERR_CANCELED") setError(errorMessage(e));
        }),
      250,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [allowed, loadDirectory, revision]);
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    api
      .get("/licenses/packages", { signal: controller.signal })
      .then(({ data }) => setPackages(data.packages))
      .catch((e) => {
        if (e.code !== "ERR_CANCELED") setError(errorMessage(e));
      });
    return () => controller.abort();
  }, [allowed, revision]);
  useEffect(() => {
    setPayments([]);
    if (!allowed || !selected) return;
    const controller = new AbortController();
    api
      .get(`/licenses/owner/payments/${selected.schoolCode}`, {
        signal: controller.signal,
      })
      .then(({ data }) => setPayments(data.payments))
      .catch((e) => {
        if (e.code !== "ERR_CANCELED") setError(errorMessage(e));
      });
    return () => controller.abort();
  }, [allowed, selected, revision]);
  async function loadReport() {
    const { data } = await api.get("/licenses/owner/report", {
      params: {
        from: new Date(range.from + "T00:00:00+01:00").toISOString(),
        to: new Date(range.to + "T00:00:00+01:00").toISOString(),
      },
    });
    setReport(data);
  }
  async function perform(work) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      setRevision((n) => n + 1);
      setReport(null);
    } catch (e) {
      setError(e.isAxiosError ? errorMessage(e) : e.message);
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  function choose(row) {
    setSelected(row);
    setActivation(null);
    request.current = null;
    setIssue({
      installationId: row.license?.installationId || row.installationId || "",
      packageId:
        row.license?.package.id || packages.find((p) => p.enabled)?.id || "",
      kind: row.license ? "renewal" : "trial",
      trialPeriod: "days",
      term: "",
      startsAt: "",
      expiresAt: "",
      reason: "",
      paymentId: "",
    });
  }
  if (allowed === null)
    return <p role="status">Checking Owner Console access...</p>;
  if (!allowed)
    return (
      <div className="panel">
        <h1>Owner Console</h1>
        <p role="alert">
          {error || "Only the configured platform owner can open this console."}
        </p>
      </div>
    );
  const paid = ["subscription", "renewal"].includes(issue.kind),
    dated = paid || (issue.kind === "trial" && issue.trialPeriod === "term");
  return (
    <div className="backup-workspace" aria-busy={busy}>
      <div className="page-heading">
        <div>
          <h1>Private Owner Console</h1>
          <p>
            Registered schools, manual payment confirmation and signed licenses.
          </p>
        </div>
        <Link className="btn secondary" to="/schools">
          Register / manage schools
        </Link>
      </div>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="alert success" role="status">
          {message}
        </p>
      )}
      <section className="panel profile-panel">
        <h2>Registered schools and expiry</h2>
        <label>
          School register
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setPage(1);
              setSelected(null);
              setActivation(null);
            }}
          >
            <option value="local">Schools hosted on this installation</option>
            <option value="external">
              Registered offline / external schools
            </option>
          </select>
        </label>
        <label>
          Find school or permanent code
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            maxLength={100}
          />
        </label>
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>School / permanent code</th>
                <th>Access</th>
                <th>Expiry / grace ends</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {directory.schools.map((row) => (
                <tr key={row._id}>
                  <td>
                    {row.name}
                    <br />
                    <code>{row.schoolCode}</code>
                  </td>
                  <td>
                    {row.status} / {row.licenseStatus.state}
                    {row.licenseStatus.daysRemaining !== undefined && (
                      <small>
                        {" "}
                        ({row.licenseStatus.daysRemaining} days left)
                      </small>
                    )}
                  </td>
                  <td>
                    {when(row.license?.expiresAt)}
                    <br />
                    {when(row.licenseStatus.graceEndsAt)}
                  </td>
                  <td>
                    <button
                      className="btn secondary"
                      onClick={() => choose(row)}
                    >
                      Open school
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!directory.schools.length && <p>No matching schools.</p>}
        <p>{directory.total} registered schools</p>
        <button disabled={page === 1} onClick={() => setPage((n) => n - 1)}>
          Previous
        </button>{" "}
        <span>Page {page}</span>{" "}
        <button
          disabled={page * 20 >= directory.total}
          onClick={() => setPage((n) => n + 1)}
        >
          Next
        </button>
      </section>
      <section className="panel profile-panel">
        <h2>Confirm owner actions</h2>
        <label>
          Current owner password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
      </section>
      <form
        className="panel profile-panel"
        onSubmit={(e) => {
          e.preventDefault();
          perform(async () => {
            await api.post("/licenses/owner/schools", {
              currentPassword: password,
              school: external,
            });
            setSource("external");
            setPage(1);
            setSearch(external.schoolCode);
            setMessage(
              "Offline school registered with its existing permanent code. Open its record to issue a license.",
            );
          });
        }}
      >
        <h2>Register an existing offline school</h2>
        <p>
          Copy the permanent school code and installation ID from the school's
          license screen. Registration preserves that code and does not copy
          school records.
        </p>
        {[
          ["schoolCode", "Permanent school code"],
          ["name", "School name"],
          ["city", "City"],
          ["installationId", "Installation ID"],
        ].map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              required
              value={external[key]}
              onChange={(e) =>
                setExternal({
                  ...external,
                  [key]:
                    key === "schoolCode"
                      ? e.target.value.trim().toUpperCase()
                      : e.target.value,
                })
              }
            />
          </label>
        ))}
        <button className="btn primary" disabled={busy || !password}>
          Register existing permanent code
        </button>
      </form>
      {selected && (
        <>
          <OwnerMessages
            key={selected.schoolCode}
            schoolCode={selected.schoolCode}
          />
          <section className="panel profile-panel">
            <h2>{selected.name}</h2>
            <p>
              Permanent school code: <code>{selected.schoolCode}</code>
            </p>
            <p>
              Current license: {selected.licenseStatus.state}; expires{" "}
              {when(selected.license?.expiresAt)}.
            </p>
            {selected.license && (
              <>
                <button
                  className="btn secondary"
                  disabled={busy}
                  onClick={() =>
                    perform(async () => {
                      const { data } = await api.get(
                        `/licenses/owner/license/${selected.license.licenseId}`,
                      );
                      download(data.token, selected.schoolCode);
                      setMessage(
                        "Signed license downloaded for offline import.",
                      );
                    })
                  }
                >
                  Download latest signed license
                </button>{" "}
                <button
                  className="btn secondary"
                  disabled={busy || !password}
                  onClick={() =>
                    perform(async () => {
                      const { data } = await api.post(
                        "/licenses/owner/activation-code",
                        {
                          currentPassword: password,
                          licenseId: selected.license.licenseId,
                        },
                      );
                      setActivation(data);
                    })
                  }
                >
                  Create online activation code
                </button>
              </>
            )}
            {activation && (
              <div role="status">
                <p>
                  Share this code privately with the designated school owner. It
                  is bound to installation{" "}
                  <code>{selected.license?.installationId}</code> and expires{" "}
                  {when(activation.expiresAt)}.
                </p>
                <textarea
                  readOnly
                  aria-label="Online activation code"
                  value={activation.activationCode}
                />
              </div>
            )}
          </section>
          <form
            className="panel profile-panel"
            onSubmit={(e) => {
              e.preventDefault();
              perform(async () => {
                await api.post("/licenses/owner/payments", {
                  currentPassword: password,
                  payment: {
                    schoolCode: selected.schoolCode,
                    reference: payment.reference,
                    method: payment.method,
                    currency: payment.currency,
                    amountMinor: minor(payment.amount),
                    paidAt: new Date(
                      payment.paidAt + "T00:00:00+01:00",
                    ).toISOString(),
                    note: payment.note,
                  },
                });
                setMessage(
                  "Manual payment confirmed and recorded. It can now be allocated to one paid license.",
                );
              });
            }}
          >
            <h2>Confirm a manual payment</h2>
            <p>
              Confirm only money already received. Revenue reports use these
              confirmations.
            </p>
            <label>
              Bank / cash reference
              <input
                required
                minLength={3}
                maxLength={120}
                value={payment.reference}
                onChange={(e) =>
                  setPayment({ ...payment, reference: e.target.value })
                }
              />
            </label>
            <label>
              Method
              <select
                value={payment.method}
                onChange={(e) =>
                  setPayment({ ...payment, method: e.target.value })
                }
              >
                {["bank_transfer", "cash", "other"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Currency
              <select
                value={payment.currency}
                onChange={(e) =>
                  setPayment({ ...payment, currency: e.target.value })
                }
              >
                {["NGN", "USD", "GBP", "EUR", "GHS"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Amount received
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                value={payment.amount}
                onChange={(e) =>
                  setPayment({ ...payment, amount: e.target.value })
                }
              />
            </label>
            <label>
              Payment date (WAT)
              <input
                required
                type="date"
                value={payment.paidAt}
                onChange={(e) =>
                  setPayment({ ...payment, paidAt: e.target.value })
                }
              />
            </label>
            <label>
              Confirmation note
              <input
                required
                minLength={3}
                maxLength={500}
                value={payment.note}
                onChange={(e) =>
                  setPayment({ ...payment, note: e.target.value })
                }
              />
            </label>
            <button className="btn primary" disabled={busy || !password}>
              Confirm received payment
            </button>
            <h3>Payment ledger (latest 100)</h3>
            {payments.map((row) => (
              <p key={row._id}>
                {row.reference} / {money(row.amountMinor, row.currency)} /{" "}
                {when(row.paidAt)} / {row.licenseId ? "Allocated" : "Available"}
              </p>
            ))}
          </form>
          <form
            className="panel profile-panel"
            onSubmit={(e) => {
              e.preventDefault();
              perform(async () => {
                const {
                  paymentId,
                  startsAt,
                  expiresAt,
                  trialPeriod,
                  ...values
                } = issue;
                const command = {
                  schoolCode: selected.schoolCode,
                  license: {
                    ...values,
                    ...(values.kind === "trial" ? { trialPeriod } : {}),
                    ...(dated
                      ? {
                          startsAt: new Date(
                            startsAt + ":00+01:00",
                          ).toISOString(),
                          expiresAt: new Date(
                            expiresAt + ":00+01:00",
                          ).toISOString(),
                        }
                      : {}),
                  },
                  ...(paid && paymentId ? { paymentId } : {}),
                };
                const fingerprint = JSON.stringify(command);
                if (request.current?.fingerprint !== fingerprint)
                  request.current = { fingerprint, id: crypto.randomUUID() };
                const { data } = await api.post("/licenses/owner/issue", {
                  currentPassword: password,
                  request: { ...command, requestId: request.current.id },
                });
                download(data.token, selected.schoolCode);
                setActivation(null);
                setMessage(
                  "Signed license issued and downloaded. Open this school again to generate an online activation code.",
                );
              });
            }}
          >
            <h2>Issue, renew, trial or transfer</h2>
            <p>
              The registered school name and permanent code are retained
              automatically.
            </p>
            <label>
              Action
              <select
                value={issue.kind}
                onChange={(e) => setIssue({ ...issue, kind: e.target.value })}
              >
                {["trial", "subscription", "renewal", "transfer"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Target installation ID
              <input
                required
                value={issue.installationId}
                onChange={(e) =>
                  setIssue({ ...issue, installationId: e.target.value })
                }
              />
            </label>
            <label>
              Package
              <select
                required
                value={issue.packageId}
                onChange={(e) =>
                  setIssue({ ...issue, packageId: e.target.value })
                }
              >
                <option value="">Choose package</option>
                {packages
                  .filter((p) => p.enabled)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} / {money(p.priceMinor, p.currency)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Academic term / trial label
              <input
                required
                maxLength={120}
                value={issue.term}
                onChange={(e) => setIssue({ ...issue, term: e.target.value })}
              />
            </label>
            {issue.kind === "trial" && (
              <label>
                Trial period
                <select
                  value={issue.trialPeriod}
                  onChange={(e) =>
                    setIssue({ ...issue, trialPeriod: e.target.value })
                  }
                >
                  <option value="days">Package trial days</option>
                  <option value="term">Owner-approved pilot term</option>
                </select>
              </label>
            )}
            {dated &&
              ["startsAt", "expiresAt"].map((key) => (
                <label key={key}>
                  {key === "startsAt" ? "Starts (WAT)" : "Expires (WAT)"}
                  <input
                    required
                    type="datetime-local"
                    value={issue[key]}
                    onChange={(e) =>
                      setIssue({ ...issue, [key]: e.target.value })
                    }
                  />
                </label>
              ))}
            {paid && (
              <label>
                Confirmed manual payment
                <select
                  value={issue.paymentId}
                  onChange={(e) =>
                    setIssue({ ...issue, paymentId: e.target.value })
                  }
                >
                  <option value="">
                    Choose matching payment (required for a paid package)
                  </option>
                  {payments
                    .filter((p) => !p.licenseId)
                    .map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.reference} / {money(p.amountMinor, p.currency)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              Reason
              <input
                required
                minLength={3}
                maxLength={500}
                value={issue.reason}
                onChange={(e) => setIssue({ ...issue, reason: e.target.value })}
              />
            </label>
            <button className="btn primary" disabled={busy || !password}>
              Issue and download signed license
            </button>
          </form>
        </>
      )}
      <section className="panel profile-panel">
        <h2>Revenue and expiry report</h2>
        <p>
          Amounts are confirmed receipts, separated by currency. Dates use WAT;
          the end date is exclusive. License counts show the current portfolio,
          including trials and expired schools.
        </p>
        <label>
          From
          <input
            type="date"
            value={range.from}
            onChange={(e) => setRange({ ...range, from: e.target.value })}
          />
        </label>
        <label>
          Until (exclusive)
          <input
            type="date"
            value={range.to}
            onChange={(e) => setRange({ ...range, to: e.target.value })}
          />
        </label>
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError("");
            loadReport()
              .catch((e) => setError(errorMessage(e)))
              .finally(() => setBusy(false));
          }}
        >
          Run report
        </button>
        {report && (
          <>
            <p>
              {Object.entries(report.states)
                .map(([state, count]) => `${state}: ${count}`)
                .join(" / ") || "No issued licenses"}
            </p>
            {report.currencies.map((row) => (
              <p key={row.currency}>
                {row.currency}: confirmed{" "}
                {money(row.confirmedMinor, row.currency)}; allocated{" "}
                {money(row.allocatedMinor, row.currency)}; unallocated{" "}
                {money(row.unallocatedMinor, row.currency)} ({row.count}{" "}
                payments)
              </p>
            ))}
            {!report.currencies.length && (
              <p>No confirmed payments in this period.</p>
            )}
            <table>
              <thead>
                <tr>
                  <th>Month (WAT)</th>
                  <th>Currency</th>
                  <th>Confirmed revenue</th>
                </tr>
              </thead>
              <tbody>
                {report.months.map((row) => (
                  <tr key={row.currency + row.month}>
                    <td>{row.month}</td>
                    <td>{row.currency}</td>
                    <td>{money(row.confirmedMinor, row.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
      <form
        className="panel profile-panel"
        onSubmit={(e) => {
          e.preventDefault();
          perform(async () => {
            await api.put("/licenses/packages", {
              currentPassword: password,
              package: { ...plan, priceMinor: minor(price) },
            });
            setMessage(
              "Package saved. Existing signed licenses retain their original prices.",
            );
          });
        }}
      >
        <h2>Packages and term prices</h2>
        <label>
          Edit package
          <select
            value={plan.id}
            onChange={(e) => {
              const value = packages.find((p) => p.id === e.target.value);
              if (value) {
                setPlan(value);
                setPrice((value.priceMinor / 100).toFixed(2));
              }
            }}
          >
            <option value="">Choose package</option>
            {packages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            setPlan({ ...newPlan, id: "", name: "" });
            setPrice("0.00");
          }}
        >
          New package
        </button>
        {[
          ["id", "Package ID"],
          ["name", "Name"],
          ["description", "Description"],
        ].map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              required={key !== "description"}
              value={plan[key]}
              onChange={(e) => setPlan({ ...plan, [key]: e.target.value })}
            />
          </label>
        ))}
        <label>
          Currency
          <select
            value={plan.currency}
            onChange={(e) => setPlan({ ...plan, currency: e.target.value })}
          >
            {["NGN", "USD", "GBP", "EUR", "GHS"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          Price per term
          <input
            required
            type="number"
            min="0"
            step="0.01"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
        <label>
          Trial days (0 disables)
          <input
            type="number"
            min="0"
            max="90"
            value={plan.trialDays}
            onChange={(e) =>
              setPlan({ ...plan, trialDays: Number(e.target.value) })
            }
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={plan.enabled}
            onChange={(e) => setPlan({ ...plan, enabled: e.target.checked })}
          />
          Available for issuance
        </label>
        <button className="btn primary" disabled={busy || !password}>
          Save package
        </button>
      </form>
    </div>
  );
}
