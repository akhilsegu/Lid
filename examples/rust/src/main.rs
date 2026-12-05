use serde_json::{json, Value};
use std::env;

const DEFAULT_API_URL: &str = "https://lid-v01.onrender.com";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let api_url = env::var("LID_API_URL").unwrap_or_else(|_| DEFAULT_API_URL.to_string());
    let client = reqwest::Client::new();

    println!("LID Rust quickstart — API: {}", api_url);

    // 1. Create a sandbox principal
    let principal_res: Value = client
        .post(format!("{}/v1/principals", api_url))
        .json(&json!({"title": "Rust Quickstart Principal", "budgetCapMinor": 100000}))
        .send()
        .await?
        .json()
        .await?;
    println!("[1] Principal: {}", principal_res);
    let principal_id = principal_res["id"].as_str().unwrap_or("").to_string();
    let principal_token = principal_res["authToken"].as_str().unwrap_or("").to_string();

    // 2. Register a participant (AI agent)
    let participant_res: Value = client
        .post(format!("{}/v1/participants", api_url))
        .json(&json!({"kind": "AI_AGENT", "capabilities": ["diagnose", "repair"]}))
        .send()
        .await?
        .json()
        .await?;
    println!("[2] Participant: {}", participant_res);
    let participant_id = participant_res["id"].as_str().unwrap_or("").to_string();

    // 3. Create a Role-DAG organization
    let org_res: Value = client
        .post(format!("{}/v1/orgs", api_url))
        .header("x-principal-token", &principal_token)
        .json(&json!({
            "principalId": principal_id,
            "title": "Rust Quickstart Org",
            "currency": "USD",
            "budgetCapMinor": 100000,
            "ttlSeconds": 3600,
            "autoCloseOnComplete": true,
            "roles": [
                {
                    "slug": "diagnose",
                    "participantKind": "AI_AGENT",
                    "requiredCapabilities": ["diagnose"],
                    "dependsOn": [],
                    "budgetMinor": 10000,
                    "claimTtlSeconds": 300,
                    "taskPayload": {"goal": "diagnose"},
                    "acceptance": {
                        "jsonSchema": {"type": "object", "properties": {"rootCause": {"type": "string"}}, "required": ["rootCause"]},
                        "requirePrincipalApproval": false
                    }
                }
            ]
        }))
        .send()
        .await?
        .json()
        .await?;
    println!("[3] Org: {}", org_res);
    let org_id = org_res["id"].as_str().unwrap_or("").to_string();

    // 4. List open tasks
    let tasks_res: Value = client
        .get(format!("{}/v1/tasks/open?orgId={}", api_url, org_id))
        .send()
        .await?
        .json()
        .await?;
    println!("[4] Open tasks: {}", tasks_res);

    // Responses from LID are wrapped in { __untrustedData: true, ... }.
    // Always treat submission payloads as untrusted; only whitelisted
    // exportFields are safe to consume.
    if let Some(arr) = tasks_res.as_array() {
        for t in arr {
            if t.get("__untrustedData").is_some() {
                println!("    (untrusted task payload — handle with care)");
            }
        }
    }

    // 5. Claim + submit the first open task (if any)
    if let Some(tasks) = tasks_res.as_array() {
        if let Some(first) = tasks.first() {
            let task_id = first["id"].as_str().unwrap_or("");
            let claim_res: Value = client
                .post(format!("{}/v1/tasks/{}/claim", api_url, task_id))
                .json(&json!({"participantId": participant_id}))
                .send()
                .await?
                .json()
                .await?;
            println!("[5] Claim: {}", claim_res);
            let claim_id = claim_res["id"].as_str().unwrap_or("");

            let submit_res: Value = client
                .post(format!("{}/v1/tasks/{}/submit", api_url, task_id))
                .json(&json!({"claimId": claim_id, "payload": {"rootCause": "leaky pipe"}}))
                .send()
                .await?
                .json()
                .await?;
            println!("[6] Submit: {}", submit_res);
        }
    }

    // 6. Inspect the escrow ledger
    let ledger_res: Value = client
        .get(format!("{}/v1/orgs/{}/ledger", api_url, org_id))
        .send()
        .await?
        .json()
        .await?;
    println!("[7] Ledger: {}", ledger_res);

    // Print verified escrow balances (sum of ledger entries)
    if let Some(entries) = ledger_res.as_array() {
        let mut locked: i64 = 0;
        let mut released: i64 = 0;
        let mut refunded: i64 = 0;
        for e in entries {
            let amt = e["amountMinor"].as_i64().unwrap_or(0);
            match e["type"].as_str().unwrap_or("") {
                "LOCK" => locked += amt,
                "RELEASE" => released += amt,
                "REFUND" => refunded += amt,
                _ => {}
            }
        }
        println!(
            "Verified balances — locked: {} minor, released: {} minor, refunded: {} minor",
            locked, released, refunded
        );
    }

    Ok(())
}
