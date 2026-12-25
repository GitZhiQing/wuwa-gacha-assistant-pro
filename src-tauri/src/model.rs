//! Shared domain models used by the database, attribution and rule engine.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub player_id: String,
    pub server_id: String,
    pub region: String,
    pub timezone: String,
    pub label: String,
    pub created_at: String,
    pub last_full_sync_at: Option<String>,
}

impl Account {
    pub fn region_label(&self) -> &'static str {
        if self.region == "cn" {
            "国服"
        } else {
            "国际服"
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PullRecord {
    pub id: i64,
    pub account_id: String,
    pub pool_type_id: u32,
    pub resource_id: i64,
    pub quality: u32,
    pub resource_kind: String,
    pub units: u32,
    pub pulled_at_raw: String,
    pub pulled_at_utc: Option<String>,
    pub snapshot_index: i64,
    pub occurrence: u32,
    pub fingerprint: String,
    pub api_name: String,
    pub raw_json: String,
    pub first_seen_at: String,
    pub source: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AssignmentStatus {
    Exact,
    Derived,
    Ambiguous,
    Unassigned,
}

impl AssignmentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            AssignmentStatus::Exact => "exact",
            AssignmentStatus::Derived => "derived",
            AssignmentStatus::Ambiguous => "ambiguous",
            AssignmentStatus::Unassigned => "unassigned",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "exact" => AssignmentStatus::Exact,
            "derived" => AssignmentStatus::Derived,
            "ambiguous" => AssignmentStatus::Ambiguous,
            _ => AssignmentStatus::Unassigned,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BannerAssignment {
    pub pull_record_id: i64,
    pub banner_id: Option<String>,
    pub status: AssignmentStatus,
    pub catalog_sequence: u64,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SyncRun {
    pub id: i64,
    pub account_id: String,
    pub provider: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub result: String,
    pub pool_results_json: String,
    pub error_class: Option<String>,
    pub error_detail_redacted: Option<String>,
    pub catalog_sequence: u64,
    pub app_version: String,
}
