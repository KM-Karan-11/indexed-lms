import { useMemo, useState } from "react";
import { Card, Button, Avatar, StatusTag, EmptyState } from "../components/ui";
import { LeaveDetail } from "../components/requests";
import {
  holidaysFor,
  requestDays,
  halfDayLabel,
  formatRange,
  formatDate,
  leavePosition,
  noticeShortfall,
  isStale,
  workingDaysSince,
  drawsOnAllowance,
  LEAVE_META,
  STATUSES,
  STATUS_LABEL,
} from "../lib/leave";

const FILTERS = ["pending", ...STATUSES.filter(s => s !== "pending"), "all"];

export default function Approvals({ me, users, requests, settings, actions, busy }) {
  const [filter, setFilter] = useState("pending");
  const [open, setOpen] = useState(null);

  // Holidays are resolved per requester: a Nigerian colleague's leave is not
  // reduced by Diwali, and an Indian colleague's is not reduced by a Lagos holiday.
  const holidaysOf = useMemo(() => user => holidaysFor(user, settings), [settings]);
  const isAdmin = me.role === "admin";

  // Admins see the whole queue; managers see only their own reports.
  const scope = useMemo(
    () => requests.filter(r => (isAdmin ? true : r.managerId === me.id)),
    [requests, isAdmin, me.id]
  );

  const visible = useMemo(
    () =>
      scope
        .filter(r => filter === "all" || r.status === filter)
        .sort((a, b) => {
          if (a.status === "pending" && b.status !== "pending") return -1;
          if (b.status === "pending" && a.status !== "pending") return 1;
          return (b.createdAt || "").localeCompare(a.createdAt || "");
        }),
    [scope, filter]
  );

  const pendingCount = scope.filter(r => r.status === "pending").length;

  return (
    <>
      {open && (
        <LeaveDetail
          request={open}
          users={users}
          settings={settings}
          me={me}
          busy={busy}
          onClose={() => setOpen(null)}
          onDecide={async (r, d) => { await actions.decide(r, d); setOpen(null); }}
          onCancel={async r => { await actions.cancel(r); setOpen(null); }}
        />
      )}

      <div className="page-head">
        <div>
          <div className="eyebrow">Approvals</div>
          <h1>{pendingCount ? `${pendingCount} waiting on you` : "You're all caught up"}</h1>
          <p className="lede">
            {isAdmin
              ? "Every request across the team. You can action any of them."
              : "Requests from the people who report to you."}
          </p>
        </div>
      </div>

      <div className="seg">
        {FILTERS.map(f => (
          <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : STATUS_LABEL[f]}
            {f === "pending" && pendingCount > 0 ? ` (${pendingCount})` : ""}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <Card>
          <EmptyState title={filter === "pending" ? "Nothing to approve" : `No ${filter === "all" ? "" : STATUS_LABEL[filter].toLowerCase()} requests`}>
            <p className="small">
              {filter === "pending" ? "New requests will land here as soon as they're submitted." : "Try another filter."}
            </p>
          </EmptyState>
        </Card>
      ) : (
        <div className="stack">
          {visible.map(request => {
            const employee = users.find(u => u.id === request.userId);
            const holidays = holidaysOf(employee);
            const days = requestDays(request, holidays);
            const pos = employee ? leavePosition(employee, requests, settings) : null;
            const deducts = drawsOnAllowance(request.type);
            const short = request.status === "pending"
              ? noticeShortfall(request.startDate, days, holidays, request.createdAt?.slice(0, 10))
              : null;
            const decidable = request.status === "pending" && (isAdmin || request.managerId === me.id);

            return (
              <Card key={request.id} className="pad-sm">
                <div className="row-between" style={{ alignItems: "flex-start", gap: 16 }}>
                  <div className="row" style={{ gap: 12, flex: "1 1 260px", alignItems: "flex-start" }}>
                    <Avatar user={employee || { name: request.userName }} size={38} />
                    <div style={{ minWidth: 0 }}>
                      <div className="strong" style={{ fontSize: 16 }}>
                        {employee?.name || request.userName}
                      </div>
                      <div className="small muted">
                        {LEAVE_META[request.type]?.icon} {request.type} · {formatRange(request.startDate, request.endDate)}{halfDayLabel(request) ? ` · ${halfDayLabel(request)}` : ""}
                      </div>
                      <div className="small" style={{ marginTop: 4 }}>
                        {days === 0.5 ? <b>Half a day</b> : <><b>{days}</b> working day{days === 1 ? "" : "s"}</>}
                        {pos?.accrues === false ? (
                          <span className="muted">{" · "}not on the accrual policy</span>
                        ) : pos && deducts ? (
                          <span className={pos.balance - days < 0 ? "amber" : "muted"}>
                            {" · "}balance {pos.balance}, would be {Number((pos.balance - days).toFixed(2))} after
                          </span>
                        ) : (
                          <span className="muted">{" · "}not deducted from allowance</span>
                        )}
                      </div>
                      {isStale(request, holidays) && (
                        <div className="small amber" style={{ marginTop: 3 }}>
                          Waiting {workingDaysSince(request.createdAt, holidays)} working days — the
                          handbook asks for an answer within 2.
                        </div>
                      )}
                      {short && (
                        <div className="small amber" style={{ marginTop: 3 }}>
                          Short notice — {short.required.label} expected, {short.given} given.
                        </div>
                      )}
                      {request.reason && <p className="small req-note">“{request.reason}”</p>}
                      <div className="tiny faint" style={{ marginTop: 6 }}>
                        Submitted {formatDate(request.createdAt?.slice(0, 10))}
                        {request.decidedAt && ` · decided ${formatDate(request.decidedAt.slice(0, 10))}`}
                      </div>
                    </div>
                  </div>

                  <div className="stack" style={{ gap: 8, alignItems: "flex-end" }}>
                    <StatusTag status={request.status} />
                    <div className="row" style={{ gap: 8 }}>
                      {decidable ? (
                        <>
                          <Button size="sm" variant="primary" disabled={busy} onClick={() => actions.decide(request, "approved")}>
                            Approve
                          </Button>
                          <Button size="sm" variant="danger" disabled={busy} onClick={() => actions.decide(request, "rejected")}>
                            Reject
                          </Button>
                        </>
                      ) : null}
                      <Button size="sm" onClick={() => setOpen(request)}>Details</Button>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
