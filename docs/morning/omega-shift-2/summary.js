globalThis.summarizeShift = function summarize(rows) {
  if (!Array.isArray(rows) || rows[0]?.kind !== 'start') {
    throw new Error('Expected shift rows starting with kind:"start".');
  }
  const start = rows[0];
  let audits = 0;
  const agentRuns = new Set();
  const workflowRuns = new Set();
  let checkpoints = 0;
  let holds = 0;
  let errors = 0;
  let recoveries = 0;
  let repeats = 0;
  const versions = new Set();
  const seenFindings = new Set();
  const verifiedSessions = new Set();
  const scriptLocations = new Map();
  const missingScripts = new Set();
  let latestDecision = 'none';

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (row.kind === 'audit') {
      audits += 1;
      if (row.workflowRunId) workflowRuns.add(row.workflowRunId);
      if (Number.isSafeInteger(row.checkpoints) && row.checkpoints >= 0) checkpoints += row.checkpoints;
      if (row.fingerprint) versions.add(String(row.fingerprint));
      if (Array.isArray(row.agents)) {
        for (const agent of row.agents) {
          if (agent?.status === 'succeeded' && agent.run) agentRuns.add(agent.run);
        }
      }
      const unknown = Array.isArray(row.unknown) ? row.unknown.map(String) : [];
      for (const name of unknown) missingScripts.add(name);
      if (row.fingerprint && unknown.length) {
        const findingKey = `${row.fingerprint}:${[...new Set(unknown)].sort((a, b) => a.localeCompare(b)).join(',')}`;
        if (seenFindings.has(findingKey)) repeats += 1;
        else seenFindings.add(findingKey);
      }
      if (Array.isArray(row.locations)) {
        for (const loc of row.locations) {
          if (loc?.name && Number.isInteger(loc.line)) {
            scriptLocations.set(`${loc.name}:${loc.line}`, { name: String(loc.name), line: loc.line });
          }
        }
      }
      if (typeof row.decision === 'string' && row.decision.trim()) {
        latestDecision = row.decision.trim();
        if (latestDecision.toUpperCase() === 'HOLD') holds += 1;
      }
      if (row.proposal === 'verified' && typeof row.session === 'string' && /^sess_[a-f0-9]+$/i.test(row.session)) {
        verifiedSessions.add(row.session);
      }
    } else if (row.kind === 'error') {
      errors += 1;
    } else if (row.kind === 'recovery') {
      recoveries += 1;
    }
  }

  const lastAudit = rows.filter(row => row?.kind === 'audit').at(-1);
  const end = rows.findLast(row => row?.kind === 'end');
  return {
    start: start.at ?? null, end: end?.at ?? null, complete: Boolean(end),
    durationMs: end && Number.isFinite(Date.parse(start.at)) && Number.isFinite(Date.parse(end.at)) ? Date.parse(end.at)-Date.parse(start.at) : null,
    model: start.model ?? 'unknown', tirion: start.tirion ?? null,
    audits, successfulAgents: agentRuns.size, workflows: workflowRuns.size,
    workflowRunIds: [...workflowRuns], checkpoints, versions: versions.size,
    issues: missingScripts.size, findings: seenFindings.size, repeats,
    verifiedProposals: verifiedSessions.size, holds, errors, recoveries, latestDecision,
    missingScripts: [...missingScripts].sort((a, b) => a.localeCompare(b)), locations: [...scriptLocations.values()],
    documented: lastAudit?.documented ?? null, scripts: lastAudit?.scripts ?? null,
  };
};
globalThis.cortexArchivedSummary = {"start":"2026-12-20T17:09:35.402Z","end":"2026-12-20T23:39:36.166Z","complete":true,"durationMs":23400764,"model":"ollama:llama3.1:latest","tirion":false,"audits":79,"successfulAgents":158,"workflows":79,"workflowRunIds":["workflow_run_ae6d6a72-9938-4071-b880-a505949e001d","workflow_run_f1a26771-b00e-4db7-b4f7-dd41233b136e","workflow_run_57fc9b25-a4e4-40aa-b2ed-ddc392e586a1","workflow_run_84a9f9a6-2705-46c5-8278-5d3c4877bd7d","workflow_run_f7ad5066-fc00-4f58-b101-3caf92bdc76a","workflow_run_37da2498-1233-4746-994f-9daa208867bf","workflow_run_ad3bc395-32a7-424c-a7e6-227cc5e33a5e","workflow_run_50b6d69e-b06c-4bb1-95f8-bf562efa7043","workflow_run_baefec49-88ec-4ef0-b880-14cdcaefcb6a","workflow_run_46cd8e82-48fc-4b0a-8f29-310d06bd63af","workflow_run_1a88f1b7-77ea-4324-9d55-f3c26ae46461","workflow_run_163aad1b-ee99-43e0-a7d6-cbace4424d2e","workflow_run_a28c64ca-6d45-48f3-8d69-a13a38a9e523","workflow_run_de897ddb-4b62-4bee-93a4-132f7a7fcfe1","workflow_run_d4d43376-a98d-42cc-ab33-2ca536275bdc","workflow_run_98847056-71c1-40ec-9238-868815cd8b9c","workflow_run_389fdcd0-47d6-4eb7-abc4-a564482e1f0a","workflow_run_1c9d359c-5a76-490c-8c43-1d76af3bb9a5","workflow_run_e039eaa0-198f-4634-ad59-6248c74f2e1e","workflow_run_13940d03-067a-4672-851f-6b281c362b24","workflow_run_8a0b2edc-fe79-4af2-8a90-aeb32fc8fdb5","workflow_run_eca1526f-46eb-43e7-8364-174aacf36015","workflow_run_2d08d563-e84e-4878-a72c-87d590a378c0","workflow_run_eaa13816-cae5-4523-924a-6c3afefa2c02","workflow_run_10cfd073-7fc8-423c-be09-8d38269d3d18","workflow_run_dae95a07-3fc1-45a1-8ad3-9a8ddd74c4d6","workflow_run_cd0e3c6d-f57f-454e-93e6-ea5c1e51a8e7","workflow_run_c0c667f4-b8be-430c-aea8-5275fbc86c1e","workflow_run_07ef736e-b7c7-4e1c-88c6-8f49fabf1e4e","workflow_run_ae523db0-adcb-4660-ab10-b1ba6a34ef93","workflow_run_1b409ea5-5ca3-4889-999a-9e2bbf92245f","workflow_run_2fa5a7c8-9fd0-40d7-a61e-64f8e4154b9d","workflow_run_2077e10b-9e19-4677-bd74-b863105238f4","workflow_run_a734a374-409a-4983-af89-202253c6293b","workflow_run_5bcb42b4-37ec-4d73-a860-8dd8ee442e39","workflow_run_0a0c5bbb-9b7d-4a4a-bba1-50ca120daeb5","workflow_run_f88342e6-f7e7-4afe-a68d-df8cca930d9c","workflow_run_6b481688-5871-433b-a781-70db5c3665c7","workflow_run_da328f7b-2bd9-4371-8431-8e30d7b6fd3c","workflow_run_8324add9-20da-460a-9694-d158c619d7df","workflow_run_45198a9f-e1cf-49b3-9a84-8219f712e3c2","workflow_run_acf70a66-4045-421d-8014-22887c037c7f","workflow_run_5580ecbc-1867-4f91-ac47-5537c35fde40","workflow_run_ea82ccd5-fdbe-4319-86b3-67af811a47e1","workflow_run_05b93b14-44bb-4613-9b39-c3d65d17b6e6","workflow_run_e363c128-873e-4604-8030-9947b7bff471","workflow_run_159450ff-cc61-444a-8ac5-d655a9616c37","workflow_run_4f24f328-0ace-48ec-956c-689c0f53e635","workflow_run_f490a7e0-9312-46d1-a7cd-872ab7d73725","workflow_run_39c2ae27-da32-430f-b450-a9a7a69d626c","workflow_run_052a3a91-8376-4395-b0cf-71de9031f9e1","workflow_run_5344ec4e-9911-4ca2-b4b0-775b300500eb","workflow_run_234360c4-59c9-43b8-8ed7-89558f32716d","workflow_run_ad0b11b3-e1c4-498b-bed2-eb6b5dc2db52","workflow_run_ccfcff81-4471-464d-9f10-de694375695e","workflow_run_0bf44499-1cb0-442b-8155-fc650bb6d24b","workflow_run_fc484580-c648-44ce-a41e-efdff2fab7b5","workflow_run_b7177d51-0f0d-4c60-931c-4d88d4c54089","workflow_run_dab59f4b-1a27-47ba-8475-92dbb933c4a7","workflow_run_6666853a-0ae1-4660-8aa1-a39525775772","workflow_run_855bde1a-1fe1-4dd3-bddb-6959155601cb","workflow_run_436d80c1-f2be-48db-8300-f8f2ad43033d","workflow_run_14c3f4ab-452e-4575-9d98-0686a6d8e1d3","workflow_run_ff16c035-3797-454f-8701-8c990ce7c27c","workflow_run_6d1f0228-c0cf-493c-aceb-6fb98d6fd48d","workflow_run_20a26616-531d-4813-9ec9-0b8b5a0aa26c","workflow_run_9831fc5e-3ae3-4958-a3ed-bf3fb7786c3f","workflow_run_ae985550-c269-440f-a6d5-618682015cce","workflow_run_efd0c99b-4fa8-460d-a76b-f6bbb9ce2375","workflow_run_a6b99833-35f5-43f8-9255-7c984c6a9353","workflow_run_6bbca1ca-f1ff-4d6f-8c64-5de4f7a394d9","workflow_run_2224d7c3-fefe-4cfd-8849-5afc61dc2500","workflow_run_73e576c7-3da7-4972-babb-07410b91e888","workflow_run_f217e9da-b1ab-42cd-b5b2-501a0200128d","workflow_run_896b08bc-4fda-4da2-b729-e762a057f78e","workflow_run_fa3b9960-2728-4257-94f3-1a19279e4792","workflow_run_636e39d9-a337-4fbc-8945-87b35aea36f4","workflow_run_3c7c81ae-859a-4e1e-838d-21dc31f8b90e","workflow_run_0737e5cd-2a5e-445c-b48a-d8554636e611"],"checkpoints":711,"versions":1,"issues":1,"findings":1,"repeats":78,"verifiedProposals":0,"holds":0,"errors":0,"recoveries":0,"latestDecision":"REVIEW lint","missingScripts":["lint:console"],"locations":[{"name":"lint:console","line":54}],"documented":["build","build:static","dev","lint","lint:console","test:e2e"],"scripts":["build","build:static","clean","dev","lint","preview","start","test","test:e2e"],"sourceRevision":"d70676439dc622d7745b3987e42d49c3ac5d957d2d22d289d7d9ca4064e92841","renderedAt":"2026-12-23T23:12:51.715Z","source":"../../../runs/omega-shift-2/shift.jsonl"};
