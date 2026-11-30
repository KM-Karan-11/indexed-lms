import { Avatar, StatusTag, Button, Modal, EmptyState } from "./ui";
import {
  LEAVE_META,
  formatDate,
  formatRange,
  requestDays,
  daysText,
  halfDayLabel,
  calendarDays,
  holidaysFor,
  todayISO,
} from "../lib/leave";

/** One leave request as a clickable row. */
export function RequestRow({ request, user, holidays, onOpen, showWho = false }) {
  const days = requestDays(request, holidays);
  const meta = LEAVE_META[request.type] || {};

  return (
    <button className="req" onClick={() => onOpen(request)}>
      <span className="req-icon" aria-hidden="true">{meta.icon || "📋"}</span>
      <span>
        <span className="req-title">
          {showWho ? `${user?.name || request.userName || "Someone"} · ${request.type}` : request.type}
        </span>
        <span className="req-meta">
          {formatRange(request.startDate, request.endDate)} · {halfDayLabel(request) ? `${halfDayLabel(request)} (half a day)` : `${days} working day${days === 1 ? "" : "s"}`}
        </span>
        {request.reason && <span className="req-note">{request.reason}</span>}
      </span>
      <span className="req-side">
        <StatusTag status={request.status} />
        <span className="tiny faint">{formatDate(request.createdAt?.slice(0, 10))}</span>
      </span>
    </button>
  );
}

export function RequestList({ requests, users, holidays, onOpen, showWho = false, empty }) {
  if (!requests.length) {
    return <EmptyState title={empty?.title || "Nothing here yet"}>{empty?.body}</EmptyState>;
  }
  return (
    <div>
      {requests.map(request => (
        <RequestRow
          key={request.id}
          request={request}
          user={users.find(u => u.id === request.userId)}
          holidays={holidays}
          onOpen={onOpen}
          showWho={showWho}
        />
      ))}
    </div>
  );
}

/** Full detail, with whatever actions the viewer is allowed to take. */
export function LeaveDetail({ request, users, settings, me, onClose, onDecide, onCancel, busy }) {
  if (!request) return null;

  const employee = users.find(u => u.id === request.userId);
  const holidays = holidaysFor(employee, settings);
  const manager = users.find(u => u.id === request.managerId);
  const working = requestDays(request, holidays);
  const calendar = calendarDays(request.startDate, request.endDate);
  const meta = LEAVE_META[request.type] || {};

  const isAdmin = me.role === "admin";
  const isManager = request.managerId === me.id;
  const isOwner = request.userId === me.id;

  const canDecide = request.status === "pending" && (isAdmin || isManager);
  const canCancel =
    (isOwner || isAdmin) &&
    ["pending", "approved"].includes(request.status) &&
    request.endDate >= todayISO();

  const rows = [
    ["Employee", employee?.name || request.userName || "—"],
    ["Manager", manager?.name || "Unassigned"],
    ["From", formatDate(request.startDate)],
    ["To", formatDate(request.endDate)],
    ["Working days", halfDayLabel(request) ? `0.5 (${halfDayLabel(request).toLowerCase()})` : `${working} (${calendar} calendar day${calendar === 1 ? "" : "s"})`],
    ["Reason", request.reason || null],
    ["Submitted", request.createdAt ? formatDate(request.createdAt.slice(0, 10)) : null],
    ["Decided", request.decidedAt ? formatDate(request.decidedAt.slice(0, 10)) : null],
  ].filter(([, v]) => v !== null && v !== undefined);

  return (
    <Modal onClose={onClose} labelledBy="leave-detail-title">
      <div className="modal-head">
        <span className="req-icon" aria-hidden="true">{meta.icon || "📋"}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 id="leave-detail-title" style={{ fontSize: 19 }}>{request.type}</h2>
          <div className="small muted">{formatRange(request.startDate, request.endDate)}</div>
        </div>
        <StatusTag status={request.status} />
      </div>

      <div className="inner-card">
        <table className="data" style={{ fontSize: 14 }}>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <td className="muted" style={{ width: "42%" }}>{label}</td>
                <td className="strong">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {working === 0 && (
        <p className="small amber" style={{ marginTop: 12 }}>
          These dates fall entirely on weekends or company holidays, so nothing is deducted.
        </p>
      )}

      <div className="modal-actions">
        {canDecide && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => onDecide(request, "approved")}>
              Approve
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => onDecide(request, "rejected")}>
              Reject
            </Button>
          </>
        )}
        {canCancel && (
          <Button disabled={busy} onClick={() => onCancel(request)}>
            Cancel leave
          </Button>
        )}
        <Button onClick={onClose} disabled={busy}>Close</Button>
      </div>
    </Modal>
  );
}

/** Compact "who's off" list. */
export function AwayList({ requests, users, emptyText = "Everyone's in today." }) {
  if (!requests.length) return <p className="muted small">{emptyText}</p>;
  return (
    <div>
      {requests.map(request => {
        const user = users.find(u => u.id === request.userId);
        return (
          <div className="out-row" key={request.id}>
            <Avatar user={user || { name: request.userName }} size={30} />
            <span className="who">
              <b>{user?.name || request.userName}</b>
              <small>
                {LEAVE_META[request.type]?.icon} {request.type} · back {formatDate(request.endDate)}
              </small>
            </span>
          </div>
        );
      })}
    </div>
  );
}
