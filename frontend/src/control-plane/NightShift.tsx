import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { client } from "./client";
import { useAction, useResource } from "./hooks";
import {
  Badge,
  Button,
  Empty,
  JsonDetails,
  Metric,
  Notice,
  Panel,
  ResourceState,
  RouteLink,
  date,
  num,
  statusTone,
} from "./ui";

function riskTone(risk: string) {
  if (/critical/i.test(risk)) return "danger";
  if (/high/i.test(risk)) return "warning";
  if (/low/i.test(risk)) return "success";
  return "info";
}

function gateTone(gate?: string) {
  if (gate === "OK") return "success";
  if (gate === "ERROR") return "danger";
  if (gate === "WARN") return "warning";
  return "neutral";
}

export function NightShiftOverviewCard() {
  const statusRes = useResource(client.nightshiftStatus, 30000);
  const reportRes = useResource(client.nightshiftReport, 30000);
  const data = statusRes.data;
  const report = reportRes.data;
  const sonar = data?.integrations.sonarqube;
  const shiftDeskUrl =
    report?.shift_desk_url ||
    data?.shifts.night_1.shift_desk_url ||
    "shift-desk.html";
  const reportHtmlUrl =
    report?.report_html_url ||
    data?.shifts.night_1.report_html_url ||
    "runs/night-1/report.html";

  return (
    <Panel
      title="Night Shift crew"
      detail="Autonomous Future AGI Omega & Sonar Tirion overnight inspection status"
      action={
        <div className="button-row">
          <a
            className="text-link"
            href={shiftDeskUrl}
            target="_blank"
            rel="noreferrer"
          >
            Shift Desk <ArrowUpRight size={14} />
          </a>
          <a
            className="text-link"
            href={reportHtmlUrl}
            target="_blank"
            rel="noreferrer"
          >
            Night-1 Report <ArrowUpRight size={14} />
          </a>
        </div>
      }
    >
      <ResourceState resource={statusRes} />
      {data ? (
        <>
          <div className="row-between">
            <div className="button-row">
              <Badge tone={statusTone(data.status)}>
                Crew {data.status.toUpperCase()}
              </Badge>
              <Badge tone={gateTone(sonar?.quality_gate)}>
                Sonar gate: {sonar?.quality_gate || "UNKNOWN"}
              </Badge>
              <Badge tone="info">
                Omega: {data.integrations.omega.mode}
              </Badge>
            </div>
            <RouteLink route="incidents">Issue ledger</RouteLink>
          </div>
          <dl className="detail-list">
            <dt>SonarQube project</dt>
            <dd className="mono">{sonar?.project_key || "Not configured"}</dd>
            <dt>Open Sonar issues</dt>
            <dd>
              {sonar?.open_issues == null
                ? sonar?.error || "Unavailable"
                : num(sonar.open_issues)}
            </dd>
            <dt>omega-shift-2</dt>
            <dd>
              {num(data.shifts.omega_shift_2.audits)} audits ·{" "}
              {num(data.shifts.omega_shift_2.holds)} holds ·{" "}
              {data.shifts.omega_shift_2.decision}
            </dd>
            <dt>night-1 cycles</dt>
            <dd>
              {num(data.shifts.night_1.healthy_cycles)}/
              {num(data.shifts.night_1.total_cycles)} healthy ·{" "}
              {num(data.shifts.night_1.omega_completed)} Omega completed
            </dd>
            <dt>Tracked NSI ledger</dt>
            <dd>
              {num(data.issue_ledger_summary.total_unique)} unique findings ·{" "}
              {num(data.issue_ledger_summary.blocked)} blocked
            </dd>
            <dt>Tirion readiness</dt>
            <dd>
              rules {data.integrations.tirion.rules_present ? "present" : "missing"}{" "}
              · cli{" "}
              {data.integrations.tirion.cli_available ? "available" : "standby"}
            </dd>
          </dl>
          {sonar?.quality_gate === "UNKNOWN" && (
            <Notice>
              SonarQube Cloud status could not be confirmed live (
              {sonar.error || "unreachable"}). Quality gate remains UNKNOWN.
            </Notice>
          )}
        </>
      ) : (
        <Empty
          title="Night Shift telemetry unavailable"
          detail="Connect to the backend to inspect Omega, Tirion, and SonarQube status."
        />
      )}
    </Panel>
  );
}

export function NightShiftIssuesPanel() {
  const resource = useResource(client.nightshiftIssues, 20000);
  const action = useAction();
  const [rule, setRule] = useState("typescript:S1854");
  const [component, setComponent] = useState(
    "cortex-nightshift-crew:README.md",
  );
  const [message, setMessage] = useState(
    "README.md line 54 references missing script lint:console",
  );
  const [triageNotice, setTriageNotice] = useState("");
  const issues = resource.data?.issues || [];

  return (
    <>
      <Panel
        title="Night Shift issue ledger & triage"
        detail="Deterministic SHA-256 NSI-* fingerprinting and risk-tiered autonomy classification."
        action={
          <a
            className="text-link"
            href="shift-desk.html"
            target="_blank"
            rel="noreferrer"
          >
            Shift Desk <ArrowUpRight size={14} />
          </a>
        }
      >
        <ResourceState resource={resource} />
        <form
          className="toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            if (!rule.trim() || !component.trim() || action.pending) return;
            void action.run(async () => {
              setTriageNotice("");
              const res = await client.nightshiftTriage({
                rule: rule.trim(),
                component: component.trim(),
                message: message.trim() || "Manual triage probe",
              });
              setTriageNotice(
                `${res.issue.id} (${res.status}) · risk ${res.issue.risk} · policy ${res.issue.policy_action}`,
              );
              resource.refresh();
            });
          }}
        >
          <input
            aria-label="Finding rule"
            placeholder="Rule (e.g. typescript:S1854)"
            value={rule}
            onChange={(e) => setRule(e.target.value)}
          />
          <input
            aria-label="Finding component"
            placeholder="Component path"
            value={component}
            onChange={(e) => setComponent(e.target.value)}
          />
          <input
            aria-label="Finding message"
            placeholder="Finding description"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <Button
            type="submit"
            disabled={action.pending || !rule.trim() || !component.trim()}
          >
            {action.pending ? "Triaging…" : "Triage finding"}
          </Button>
        </form>
        {triageNotice && <Notice>{triageNotice}</Notice>}
        {action.error && <Notice danger>{action.error}</Notice>}
        {issues.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Issue ID</th>
                  <th>Component / rule</th>
                  <th>Risk</th>
                  <th>Policy action</th>
                  <th>Status</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{item.id}</td>
                    <td>
                      {item.message}
                      <small>
                        {item.component} · {item.rule}
                      </small>
                    </td>
                    <td>
                      <Badge tone={riskTone(item.risk)}>{item.risk}</Badge>
                    </td>
                    <td className="mono">{item.policy_action}</td>
                    <td>
                      <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                    </td>
                    <td className="mono">{date(item.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="No Night Shift issues tracked"
            detail="Submit a finding above or wait for the next Night Shift cycle."
          />
        )}
      </Panel>
    </>
  );
}

export function NightShiftReportPanel() {
  const resource = useResource(client.nightshiftReport, 30000);
  const report = resource.data;

  return (
    <Panel
      title="Night Shift morning report & evidence"
      detail="Overnight cycle counts, remediation outcomes, and archived Shift Desk artifacts."
      action={
        <div className="button-row">
          <a
            className="text-link"
            href={report?.shift_desk_url || "shift-desk.html"}
            target="_blank"
            rel="noreferrer"
          >
            Shift Desk <ArrowUpRight size={14} />
          </a>
          <a
            className="text-link"
            href={report?.report_html_url || "runs/night-1/report.html"}
            target="_blank"
            rel="noreferrer"
          >
            Night-1 Report <ArrowUpRight size={14} />
          </a>
        </div>
      }
    >
      <ResourceState resource={resource} />
      {report ? (
        <>
          <div className="metrics-grid">
            <Metric
              label="Total cycles"
              value={num(report.total_cycles)}
              detail={`${num(report.healthy_cycles)} healthy · ${num(report.degraded_cycles)} degraded`}
            />
            <Metric
              label="Omega runs"
              value={num(report.omega_completed)}
              detail={`${num(report.omega_dispatched)} dispatched`}
            />
            <Metric
              label="Draft PRs proposed"
              value={num(report.remediation_draft_prs)}
              detail={`${num(report.remediation_blocked)} blocked/deferred`}
            />
            <Metric
              label="Sonar verified fixes"
              value={num(report.sonar_verified_fixes)}
              detail="Exact-revision verified"
            />
          </div>
          {report.findings.length > 0 && (
            <div className="record-list">
              {report.findings.map((f) => (
                <div key={f.id}>
                  <span className="record-icon">!</span>
                  <div>
                    <strong>{f.message}</strong>
                    <small>
                      {f.id} · {f.component} · {f.policy_action}
                    </small>
                  </div>
                  <Badge tone={riskTone(f.risk)}>{f.risk}</Badge>
                </div>
              ))}
            </div>
          )}
          <JsonDetails
            data={{
              generated_at: report.generated_at,
              window_start: report.window_start,
              window_end: report.window_end,
              markdown: report.markdown,
            }}
            title="Inspect Morning Report payload"
          />
        </>
      ) : (
        <Empty
          title="Morning report unavailable"
          detail="Connect to the backend to inspect archived Night Shift cycles."
        />
      )}
    </Panel>
  );
}
