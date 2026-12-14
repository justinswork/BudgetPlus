import {
  Fragment,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ApiError, apiSend } from "../api/client";
import type { Asset, AssetKind } from "../api/types";
import { useAuth } from "../auth/useAuth";
import { formatDate, today } from "../dates";
import { centsToInput, formatCents, parseDollars } from "../money";
import "./AssetsCard.css";

const KIND_NAMES: Record<AssetKind, string> = { OWN: "Owned", OWE: "Owed" };
const KIND_OPTIONS: { kind: AssetKind; label: string }[] = [
  { kind: "OWN", label: "Owned (home, car)" },
  { kind: "OWE", label: "Owed (mortgage, loan)" },
];

type Form = { name: string; kind: AssetKind; value: string; date: string };
const emptyForm = (): Form => ({
  name: "",
  kind: "OWN",
  value: "",
  date: today(),
});

const GROUP_NAMES: Record<AssetKind, string> = {
  OWN: "Assets (what you own)",
  OWE: "Loans (what you owe)",
};

const latest = (asset: Asset) => asset.values[asset.values.length - 1];
const sumOf = (list: Asset[]) =>
  list.reduce((sum, a) => sum + latest(a).valueCents, 0);

// What's owned shows in green; what's owed in red, with a minus sign
const signed = (kind: AssetKind, cents: number) =>
  kind === "OWE" && cents !== 0 ? `−${formatCents(cents)}` : formatCents(cents);
const amountClass = (kind: AssetKind) =>
  `amount ${kind === "OWN" ? "asset-owned" : "asset-owed"}`;

// Reads a value typed in, or returns the problem to show
function readValue(text: string): number | string {
  const cents = parseDollars(text);
  return cents === null || cents < 0
    ? "Enter the value like 250000 or 250,000."
    : cents;
}

// Things owned or owed outside of accounts (a home, a car, a mortgage), with their values typed in
// now and then. Each change keeps its date, so net worth shows what they were worth over time.
export function AssetsCard({
  assets,
  onChanged,
}: {
  assets: Asset[];
  onChanged: () => Promise<void>;
}) {
  const { getToken } = useAuth();
  const [form, setForm] = useState<Form>(emptyForm);
  const [editing, setEditing] = useState<({ id: string } & Form) | null>(null);
  const [history, setHistory] = useState<string | null>(null); // the asset whose past values are shown
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sends each change in turn, then reloads
  const send = async (
    requests: [
      method: "POST" | "PUT" | "PATCH" | "DELETE",
      path: string,
      body?: unknown,
    ][],
  ) => {
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      for (const [method, path, body] of requests)
        await apiSend(method, path, token, body);
      await onChanged();
      return true;
    } catch (sendError) {
      setError(
        sendError instanceof ApiError
          ? sendError.message
          : "Saving failed. Please try again.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) return setError("Give it a name, like Home.");
    const value = readValue(form.value);
    if (typeof value === "string") return setError(value);
    if (
      await send([
        [
          "POST",
          "/plan/assets",
          {
            name: form.name.trim(),
            kind: form.kind,
            valueCents: value,
            date: form.date,
          },
        ],
      ])
    )
      setForm(emptyForm());
  };

  const startEditing = (asset: Asset) => {
    setError(null);
    setEditing({
      id: asset.id,
      name: asset.name,
      kind: asset.kind,
      value: centsToInput(latest(asset).valueCents),
      date: today(),
    });
  };

  // Renames it or changes its kind, and adds the new value (only when the value changed)
  const saveEdit = async () => {
    if (!editing) return;
    const asset = assets.find((a) => a.id === editing.id)!;
    if (!editing.name.trim()) return setError("Give it a name, like Home.");
    const value = readValue(editing.value);
    if (typeof value === "string") return setError(value);
    const requests: Parameters<typeof send>[0] = [];
    if (editing.name.trim() !== asset.name || editing.kind !== asset.kind) {
      requests.push([
        "PATCH",
        `/plan/assets/${asset.id}`,
        { name: editing.name.trim(), kind: editing.kind },
      ]);
    }
    if (value !== latest(asset).valueCents)
      requests.push([
        "PUT",
        `/plan/assets/${asset.id}/values`,
        { date: editing.date, valueCents: value },
      ]);
    if (requests.length === 0 || (await send(requests))) setEditing(null);
  };

  const editKeys = (event: KeyboardEvent) => {
    if (event.key === "Enter") saveEdit();
    if (event.key === "Escape") setEditing(null);
  };

  const remove = (asset: Asset) => {
    if (window.confirm(`Remove ${asset.name} and all its values?`))
      send([["DELETE", `/plan/assets/${asset.id}`]]);
  };

  // Closing something still worth something (a sold car, a paid-off loan) drops it to zero today
  const close = (asset: Asset) => {
    const requests: Parameters<typeof send>[0] = [
      ["PATCH", `/plan/assets/${asset.id}`, { closed: true }],
    ];
    if (latest(asset).valueCents !== 0) {
      if (
        !window.confirm(
          `Close ${asset.name}? Its value will be set to $0 as of today.`,
        )
      )
        return;
      requests.push([
        "PUT",
        `/plan/assets/${asset.id}/values`,
        { date: today(), valueCents: 0 },
      ]);
    }
    send(requests);
  };

  const open = assets.filter((a) => !a.closed);
  const closed = assets.filter((a) => a.closed);
  const total =
    sumOf(open.filter((a) => a.kind === "OWN")) -
    sumOf(open.filter((a) => a.kind === "OWE"));

  const historyButton = (asset: Asset) => (
    <button
      type="button"
      className="link-button"
      aria-label={`${history === asset.id ? "Hide" : "Show"} history for ${asset.name}`}
      aria-expanded={history === asset.id}
      onClick={() => setHistory(history === asset.id ? null : asset.id)}
    >
      History
    </button>
  );
  const removeButton = (asset: Asset) => (
    <button
      type="button"
      className="link-button"
      aria-label={`Remove ${asset.name}`}
      onClick={() => remove(asset)}
    >
      Remove
    </button>
  );
  // The past values under an asset's row, newest first, each removable (except the only one)
  const historyRows = (asset: Asset) =>
    history === asset.id &&
    [...asset.values].reverse().map((v) => (
      <tr key={v.date} className="asset-history">
        <td />
        <td className={amountClass(asset.kind)}>
          {signed(asset.kind, v.valueCents)}
        </td>
        <td data-label="As of">{formatDate(v.date)}</td>
        <td className="row-actions">
          {asset.values.length > 1 && (
            <button
              type="button"
              className="link-button"
              aria-label={`Remove the ${formatDate(v.date)} value of ${asset.name}`}
              onClick={() =>
                send([["DELETE", `/plan/assets/${asset.id}/values/${v.date}`]])
              }
            >
              Remove
            </button>
          )}
        </td>
      </tr>
    ));
  const head = (
    <thead>
      <tr>
        <th scope="col">Name</th>
        <th scope="col" className="amount">
          Value
        </th>
        <th scope="col">As of</th>
        <th scope="col">
          <span className="visually-hidden">Actions</span>
        </th>
      </tr>
    </thead>
  );
  // Assets first, then loans, each under its own heading (and, for open ones with more than one,
  // its own total)
  const groups = (
    list: Asset[],
    row: (asset: Asset) => ReactNode,
    withTotals: boolean,
  ) =>
    (["OWN", "OWE"] as const).map((kind) => {
      const items = list.filter((a) => a.kind === kind);
      if (items.length === 0) return null;
      return (
        <tbody
          key={kind}
          className={`asset-group asset-group-${kind.toLowerCase()}`}
        >
          <tr className="asset-group-heading">
            <th scope="colgroup" colSpan={4}>
              {GROUP_NAMES[kind]}
            </th>
          </tr>
          {items.map(row)}
          {withTotals && items.length > 1 && (
            <tr className="asset-subtotal">
              <th scope="row">
                {kind === "OWN" ? "Total owned" : "Total owed"}
              </th>
              <td className={amountClass(kind)}>
                {signed(kind, sumOf(items))}
              </td>
              <td colSpan={2} />
            </tr>
          )}
        </tbody>
      );
    });

  const openRow = (asset: Asset) => {
    const now = latest(asset);
    if (editing?.id === asset.id) {
      return (
        <tr key={asset.id} className="editing-row" onKeyDown={editKeys}>
          <td>
            <div className="asset-edit-name">
              <input
                className="cell-input cell-input-grow"
                aria-label="Name"
                maxLength={100}
                value={editing.name}
                onChange={(e) =>
                  setEditing({ ...editing, name: e.target.value })
                }
              />
              <select
                className="cell-input"
                aria-label="Type"
                value={editing.kind}
                onChange={(e) =>
                  setEditing({ ...editing, kind: e.target.value as AssetKind })
                }
              >
                {KIND_OPTIONS.map((o) => (
                  <option key={o.kind} value={o.kind}>
                    {KIND_NAMES[o.kind]}
                  </option>
                ))}
              </select>
            </div>
          </td>
          <td className="amount">
            <input
              className="cell-input input-amount"
              aria-label="Value"
              inputMode="decimal"
              value={editing.value}
              onChange={(e) =>
                setEditing({ ...editing, value: e.target.value })
              }
            />
          </td>
          <td>
            <input
              className="cell-input"
              type="date"
              aria-label="As of"
              value={editing.date}
              onChange={(e) => setEditing({ ...editing, date: e.target.value })}
            />
          </td>
          <td className="row-actions">
            <button
              type="button"
              className="link-button"
              onClick={saveEdit}
              disabled={saving}
            >
              Save
            </button>
            <button
              type="button"
              className="link-button"
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          </td>
        </tr>
      );
    }
    return (
      <Fragment key={asset.id}>
        <tr>
          <td className="asset-name">{asset.name}</td>
          <td className={amountClass(asset.kind)}>
            {signed(asset.kind, now.valueCents)}
          </td>
          <td data-label="As of">{formatDate(now.date)}</td>
          <td className="row-actions">
            <button
              type="button"
              className="link-button"
              aria-label={`Update ${asset.name}`}
              onClick={() => startEditing(asset)}
            >
              Update
            </button>
            {historyButton(asset)}
            <button
              type="button"
              className="link-button"
              aria-label={`Close ${asset.name}`}
              onClick={() => close(asset)}
            >
              Close
            </button>
            {removeButton(asset)}
          </td>
        </tr>
        {historyRows(asset)}
      </Fragment>
    );
  };

  const closedRow = (asset: Asset) => (
    <Fragment key={asset.id}>
      <tr>
        <td className="asset-name">{asset.name}</td>
        <td className={amountClass(asset.kind)}>
          {signed(asset.kind, latest(asset).valueCents)}
        </td>
        <td data-label="As of">{formatDate(latest(asset).date)}</td>
        <td className="row-actions">
          {historyButton(asset)}
          <button
            type="button"
            className="link-button"
            aria-label={`Reopen ${asset.name}`}
            onClick={() =>
              send([["PATCH", `/plan/assets/${asset.id}`, { closed: false }]])
            }
          >
            Reopen
          </button>
          {removeButton(asset)}
        </td>
      </tr>
      {historyRows(asset)}
    </Fragment>
  );

  return (
    <>
      <section className="card" aria-labelledby="assets-heading">
        <h2 id="assets-heading">Assets and loans</h2>
        <form
          className="form-row"
          onSubmit={add}
          aria-label="Add an asset or loan"
        >
          <div className="field field-grow">
            <label htmlFor="new-asset-name">Name</label>
            <input
              id="new-asset-name"
              placeholder="e.g. Home"
              maxLength={100}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="new-asset-kind">Type</label>
            <select
              id="new-asset-kind"
              value={form.kind}
              onChange={(e) =>
                setForm({ ...form, kind: e.target.value as AssetKind })
              }
            >
              {KIND_OPTIONS.map((o) => (
                <option key={o.kind} value={o.kind}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="new-asset-value">
              {form.kind === "OWN" ? "Worth" : "Balance owed"}
            </label>
            <input
              id="new-asset-value"
              className="input-amount"
              inputMode="decimal"
              placeholder="0.00"
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="new-asset-date">As of</label>
            <input
              id="new-asset-date"
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </div>
          <button
            type="submit"
            className="button button-primary"
            disabled={saving}
          >
            Add
          </button>
        </form>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {open.length > 0 && (
          <div className="table-scroll">
            <table className="table table-navy table-stack assets-table">
              {head}
              {groups(open, openRow, true)}
              <tfoot>
                <tr className="assets-total">
                  <th scope="row">Owned less owed</th>
                  <td className="amount">
                    {total < 0 ? `−${formatCents(-total)}` : formatCents(total)}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {closed.length > 0 && (
        <section className="card" aria-labelledby="closed-assets-heading">
          <h2 id="closed-assets-heading">Closed assets and loans</h2>
          <p className="muted small">
            Their past values still count toward net worth.
          </p>
          <div className="table-scroll">
            <table className="table table-navy table-stack assets-table">
              {head}
              {groups(closed, closedRow, false)}
            </table>
          </div>
        </section>
      )}
    </>
  );
}
