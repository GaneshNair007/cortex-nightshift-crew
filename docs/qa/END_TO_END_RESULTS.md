# END_TO_END_RESULTS

**Run Command:** `python scripts/e2e_cycle.py` (duration: **`1,474 ms`**)  
**Label:** `controlled-fixture (not live Tirion/Sonar)` — isolated temporary git repository.

```json
{
  "status": "PASS",
  "cycle_1_statuses": [
    "draft_pr_opened",
    "draft_pr_opened",
    "deferred_needs_approval",
    "blocked_critical_risk"
  ],
  "cycle_2_statuses": [
    "skipped_already_handled",
    "skipped_already_handled",
    "skipped_already_handled",
    "skipped_already_handled"
  ],
  "tirion_calls_cycle_1": 3,
  "tirion_calls_cycle_2": 0,
  "self_healing_retry_verified": true,
  "ledger_summary": { "verified": 2, "blocked": 1, "deferred": 1, "escalated": 0, "total_unique": 4 }
}
```
