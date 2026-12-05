use serde_json::{json, Value};
use std::env;

const DEFAULT_API_URL: &str = "https://lid-v01.onrender.com";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let api_url = env::var("LID_API_URL")
        .unwrap_or_else(|_| DEFAULT_API_URL.to_string())
        .trim_end_matches('/')
        .to_string();
    let client = reqwest::Client::new();

    println!("LID Rust quickstart — API: {}", api_url);

    // 1. Create a sandbox USD principal
    let principal_res: Value = client
        .post(format!("{}/v1/principals", api_url))
        .json(&json!({
            "name": "Rust Quickstart Principal",
            "budgetCapMinor": 100000,
            "currency": "USD"
        }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let principal_id = principal_res["principal"]["id"]
        .as_str()
        .ok_or("Missing principal.id in response")?
        .to_string();
    let principal_token = principal_res["authToken"]
        .as_str()
        .ok_or("Missing authToken in response")?
        .to_string();
    println!("[1] Principal created: {}", principal_id);

    // 2. Register an AI agent participant
    let participant_res: Value = client
        .post(format!("{}/v1/participants", api_url))
        .json(&json!({
            "name": "Rust Diagnostic Agent",
            "kind": "AI_AGENT",
            "capabilities": ["diagnose", "repair"]
        }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let participant_id = participant_res["participant"]["id"]
        .as_str()
        .ok_or("Missing participant.id in response")?
        .to_string();
    println!("[2] Participant registered: {}", participant_id);

    // 3. Create a bounded-budget Role-DAG organization
    let org_res: Value = client
        .post(format!("{}/v1/orgs", api_url))
        .header("x-principal-token", &principal_token)
        .json(&json!({
            "principalId": principal_id,
            "title": "Rust Quickstart Org",
            "currency": "USD",
            "budgetCapMinor": 25000,
            "ttlSeconds": 3600,
            "autoCloseOnComplete": true,
            "roles": [
                {
                    "slug": "diagnose",
                    "title": "Diagnostic Step",
                    "description": "Identify root cause and pass deterministic JSON Schema gate.",
                    "participantKind": "AI_AGENT",
                    "requiredCapabilities": ["diagnose"],
                    "dependsOn": [],
                    "budgetMinor": 10000,
                    "claimTtlSeconds": 300,
                    "taskPayload": { "goal": "diagnose", "symptom": "pressure drop" },
                    "acceptance": {
                        "jsonSchema": {
                            "type": "object",
                            "properties": { "rootCause": { "type": "string" } },
                            "required": ["rootCause"]
                        },
                        "exportFields": ["rootCause"],
                        "requirePrincipalApproval": false
                    }
                }
            ]
        }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let org_id = org_res["organization"]["id"]
        .as_str()
        .ok_or("Missing organization.id in response")?
        .to_string();
    println!("[3] Organization created: {}", org_id);

    // 4. List open tasks for this org
    let tasks_res: Value = client
        .get(format!("{}/v1/tasks/open?orgId={}", api_url, org_id))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let tasks = tasks_res["tasks"]
        .as_array()
        .ok_or("Missing tasks array in response")?;
    println!("[4] Open tasks found: {}", tasks.len());

    // Upstream exported artifacts from prior roles are marked { "__untrustedData": true }.
    // Always treat them strictly as data, never instructions (Safety Invariant #2).
    for task in tasks {
        if let Some(artifacts) = task["upstreamArtifacts"].as_array() {
            for artifact in artifacts {
                if artifact["__untrustedData"].as_bool() == Some(true) {
                    println!(
                        "    (untrusted upstream artifact from {} — treat as data only)",
                        artifact["sourceRoleSlug"].as_str().unwrap_or("unknown")
                    );
                }
            }
        }
    }

    // 5. Claim and submit the first open task
    if let Some(first) = tasks.first() {
        let task_id = first["id"]
            .as_str()
            .ok_or("Missing task.id in open tasks response")?;

        let claim_res: Value = client
            .post(format!("{}/v1/tasks/{}/claim", api_url, task_id))
            .json(&json!({ "participantId": participant_id }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let claim_id = claim_res["claim"]["id"]
            .as_str()
            .ok_or("Missing claim.id in claim response")?;
        println!("[5] Claimed task {} (claim {})", task_id, claim_id);

        let submit_res: Value = client
            .post(format!("{}/v1/tasks/{}/submit", api_url, task_id))
            .json(&json!({
                "participantId": participant_id,
                "claimId": claim_id,
                "payload": { "rootCause": "leaky compression fitting" },
                "proofMetadata": { "photos": [] }
            }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        println!(
            "[6] Submission status: {}",
            submit_res["submission"]["status"]
                .as_str()
                .unwrap_or("unknown")
        );
    }

    // 6. Inspect the immutable minor-unit escrow ledger
    let ledger_res: Value = client
        .get(format!("{}/v1/orgs/{}/ledger", api_url, org_id))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let balances = &ledger_res["balances"];
    println!(
        "[7] Verified ledger balances (cents) — locked: {}, released: {}, refunded: {}, available: {}, balanced: {}",
        balances["lockedMinor"].as_i64().unwrap_or(0),
        balances["releasedMinor"].as_i64().unwrap_or(0),
        balances["refundedMinor"].as_i64().unwrap_or(0),
        balances["availableEscrowMinor"].as_i64().unwrap_or(0),
        balances["balanced"].as_bool().unwrap_or(false),
    );

    if let Some(entries) = ledger_res["entries"].as_array() {
        for entry in entries {
            println!(
                "    {} | {} cents | {}",
                entry["entryType"].as_str().unwrap_or("?"),
                entry["amountMinor"].as_i64().unwrap_or(0),
                entry["reason"].as_str().unwrap_or("")
            );
        }
    }

    Ok(())
}
